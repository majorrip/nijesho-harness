//! Talks to other programs through the Model Context Protocol, the open standard that Claude's plugins use too: to a
//! service on the internet or in the office over HTTP, with its own sign-in (OAuth 2.1), or to a program on this computer.
use std::collections::BTreeMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Mutex;

use crate::endpoint::is_near;
use crate::store::now;
use crate::web::random;

const VERSION: &str = "2025-06-18";
const MOST: usize = 20_000_000;
const WAIT: Duration = Duration::from_secs(180);

pub enum Fault {
    /// The service wants the user to sign in. Holds what it said about where.
    SignIn(String),
    Say(String),
}

impl From<String> for Fault {
    fn from(s: String) -> Self {
        Fault::Say(s)
    }
}

impl From<&str> for Fault {
    fn from(s: &str) -> Self {
        Fault::Say(s.into())
    }
}

struct Pipe {
    child: Child,
    to: ChildStdin,
    from: BufReader<ChildStdout>,
    last: std::sync::Arc<std::sync::Mutex<String>>, // what the program complained about
}

enum Wire {
    Http { client: reqwest::Client, url: String, headers: BTreeMap<String, String>, session: std::sync::Mutex<String> },
    Pipe(Box<Mutex<Pipe>>),
}

pub struct Conn {
    wire: Wire,
    next: AtomicU64,
}

/// Only encrypted addresses, except inside the own network.
pub fn fine(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|u| u.host_str().is_some() && u.username().is_empty() && (u.scheme() == "https" || u.scheme() == "http" && is_near(url)))
}

fn client() -> Result<reqwest::Client, String> {
    // A service must not send the key on to another place, so it may not redirect.
    reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).timeout(WAIT).redirect(reqwest::redirect::Policy::none()).build().map_err(|e| e.to_string())
}

impl Conn {
    pub async fn http(url: &str, headers: BTreeMap<String, String>) -> Result<Self, Fault> {
        if !fine(url) {
            return Err("This address is not safe. It has to start with https://.".into());
        }
        let c = Conn { wire: Wire::Http { client: client()?, url: url.into(), headers, session: Default::default() }, next: AtomicU64::new(1) };
        c.greet().await?;
        Ok(c)
    }

    pub async fn program(command: &str, args: &[String], env: &BTreeMap<String, String>, folder: &std::path::Path) -> Result<Self, Fault> {
        let mut cmd = start(command, args);
        cmd.envs(env).current_dir(folder.to_string_lossy().trim_start_matches(r"\\?\")).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        let mut child = cmd.spawn().map_err(|_| format!("The program {command} is not on this PC, or it could not be started."))?;
        let last = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        if let Some(err) = child.stderr.take() {
            let last = last.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(err).split(b'\n');
                while let Ok(Some(l)) = lines.next_segment().await {
                    let l = String::from_utf8_lossy(&l).trim().chars().take(300).collect::<String>();
                    if !l.is_empty() {
                        *last.lock().unwrap() = l;
                    }
                }
            });
        }
        let (to, from) = (child.stdin.take().unwrap(), BufReader::new(child.stdout.take().unwrap()));
        let c = Conn { wire: Wire::Pipe(Box::new(Mutex::new(Pipe { child, to, from, last }))), next: AtomicU64::new(1) };
        c.greet().await?;
        Ok(c)
    }

    async fn greet(&self) -> Result<(), Fault> {
        let ask = json!({"protocolVersion": VERSION, "capabilities": {}, "clientInfo": {"name": "nijesho-harness", "title": "Nijesho Harness", "version": env!("CARGO_PKG_VERSION")}});
        self.ask("initialize", ask).await?;
        self.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}), None).await.map(|_| ())
    }

    pub async fn ask(&self, method: &str, params: Value) -> Result<Value, Fault> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut answer = self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}), Some(id)).await?;
        if answer["error"].is_object() {
            return Err(answer["error"]["message"].as_str().unwrap_or("The plugin reported a problem.").chars().take(500).collect::<String>().into());
        }
        Ok(answer["result"].take())
    }

    async fn send(&self, message: Value, id: Option<u64>) -> Result<Value, Fault> {
        match &self.wire {
            Wire::Http { client, url, headers, session } => {
                let mut r = client.post(url).header("accept", "application/json, text/event-stream").json(&message);
                if message["method"] != "initialize" {
                    r = r.header("mcp-protocol-version", VERSION);
                }
                for (k, v) in headers {
                    r = r.header(k, v);
                }
                let known = session.lock().unwrap().clone();
                if !known.is_empty() {
                    r = r.header("mcp-session-id", known);
                }
                let mut r = r.send().await.map_err(|e| if e.is_timeout() { "The service took too long to answer." } else { "The service could not be reached. Check the internet and try again." })?;
                let head = |k: &str| r.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                let (status, kind) = (r.status().as_u16(), head("content-type"));
                if status == 401 || status == 403 && head("www-authenticate").contains("Bearer") {
                    return Err(Fault::SignIn(head("www-authenticate")));
                }
                if message["method"] == "initialize" {
                    *session.lock().unwrap() = head("mcp-session-id");
                }
                if !(200..300).contains(&status) {
                    let text = r.text().await.unwrap_or_default();
                    let said = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["error"]["message"].as_str().or(v["message"].as_str()).map(Into::into)).unwrap_or(String::new());
                    return Err(if status == 404 && message["method"] != "initialize" { "The connection has ended. Try again.".into() } else { format!("The service answered with problem {status}. {}", said.chars().take(300).collect::<String>()).trim().to_string().into() });
                }
                let Some(id) = id else { return Ok(Value::Null) };
                let (stream, mut text) = (kind.starts_with("text/event-stream"), Vec::new());
                loop {
                    let part = r.chunk().await.map_err(|_| "The connection to the service broke off.")?;
                    let ended = part.is_none();
                    text.extend_from_slice(&part.unwrap_or_default());
                    if text.len() > MOST {
                        return Err("The answer of the service is too large.".into());
                    }
                    if stream {
                        while let Some((at, long)) = gap(&text).or(ended.then_some((text.len(), 0)).filter(|e| e.0 > 0)) {
                            let block: Vec<u8> = text.drain(..at + long).collect();
                            if let Some(v) = event(&String::from_utf8_lossy(&block)).filter(|v| v["id"] == json!(id) && v["method"].is_null()) {
                                return Ok(v);
                            }
                        }
                    }
                    if ended {
                        return serde_json::from_slice::<Value>(&text).ok().filter(Value::is_object).ok_or_else(|| "This address does not answer like a plugin. Check it with the maker.".into());
                    }
                }
            }
            Wire::Pipe(pipe) => {
                let mut p = pipe.lock().await;
                let work = async {
                    p.to.write_all(format!("{message}\n").as_bytes()).await.ok()?;
                    p.to.flush().await.ok()?;
                    let Some(id) = id else { return Some(Value::Null) };
                    loop {
                        let mut line = Vec::new();
                        let n = (&mut p.from).take(MOST as u64).read_until(b'\n', &mut line).await.ok()?;
                        if n == 0 {
                            return None;
                        }
                        let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue }; // some programs print other things too
                        if v["method"].is_string() {
                            if !v["id"].is_null() {
                                let back = if v["method"] == "ping" { json!({"jsonrpc": "2.0", "id": v["id"], "result": {}}) } else { json!({"jsonrpc": "2.0", "id": v["id"], "error": {"code": -32601, "message": "Not supported"}}) };
                                p.to.write_all(format!("{back}\n").as_bytes()).await.ok()?;
                            }
                        } else if v["id"] == json!(id) {
                            return Some(v);
                        }
                    }
                };
                match tokio::time::timeout(WAIT, work).await {
                    Ok(Some(v)) => Ok(v),
                    Ok(None) => {
                        tokio::time::sleep(Duration::from_millis(100)).await; // its last words may still be on the way
                        let last = p.last.lock().unwrap().clone();
                        let _ = p.child.start_kill();
                        Err(format!("The program of this plugin stopped. {last}").trim().to_string().into())
                    }
                    Err(_) => {
                        let _ = p.child.start_kill();
                        Err("The program of this plugin took too long to answer.".into())
                    }
                }
            }
        }
    }

    /// Everything it can do.
    pub async fn tools(&self) -> Result<Vec<Value>, Fault> {
        let (mut all, mut cursor) = (Vec::new(), Value::Null);
        for _ in 0..20 {
            let mut r = self.ask("tools/list", if cursor.is_null() { json!({}) } else { json!({"cursor": cursor}) }).await?;
            if let Some(t) = r["tools"].as_array_mut() {
                all.append(t);
            }
            cursor = r["nextCursor"].take();
            if cursor.is_null() || all.len() > 500 {
                break;
            }
        }
        Ok(all)
    }
}

/// The end of the first event: an empty line.
fn gap(text: &[u8]) -> Option<(usize, usize)> {
    let find = |w: &[u8]| text.windows(w.len()).position(|x| x == w).map(|at| (at, w.len()));
    [find(b"\n\n"), find(b"\r\n\r\n")].into_iter().flatten().min()
}

fn event(block: &str) -> Option<Value> {
    let data: Vec<&str> = block.lines().filter_map(|l| l.strip_prefix("data:")).map(|d| d.strip_prefix(' ').unwrap_or(d)).collect();
    serde_json::from_str(&data.join("\n")).ok()
}

/// Programs such as npx are scripts on Windows, and only its command prompt can start those.
#[cfg(windows)]
fn start(command: &str, args: &[String]) -> Command {
    let quote = |s: &str| if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_./\\:@=+,".contains(c)) { s.to_string() } else { format!("\"{}\"", s.replace('"', "\"\"")) };
    let mut c = Command::new("cmd");
    c.raw_arg(format!("/D /S /C \"{}\"", std::iter::once(command).chain(args.iter().map(String::as_str)).map(quote).collect::<Vec<_>>().join(" "))).creation_flags(0x0800_0000);
    c
}

#[cfg(not(windows))]
fn start(command: &str, args: &[String]) -> Command {
    let mut c = Command::new(command);
    c.args(args);
    c
}

/// The text of an answer. Pictures and sounds are only named.
pub fn words(result: &Value) -> Result<String, String> {
    let mut out: Vec<String> = result["content"].as_array().into_iter().flatten().map(|c| match c["type"].as_str() {
        Some("text") => c["text"].as_str().unwrap_or("").into(),
        Some("resource") => c["resource"]["text"].as_str().map_or_else(|| format!("(a file: {})", c["resource"]["uri"].as_str().unwrap_or("")), Into::into),
        Some("resource_link") => format!("{}: {}", c["name"].as_str().unwrap_or("Link"), c["uri"].as_str().unwrap_or("")),
        Some(k) => format!("(a part of the kind {k}, which can't be shown here)"),
        None => String::new(),
    }).collect();
    if out.iter().all(|t| t.trim().is_empty()) && !result["structuredContent"].is_null() {
        out = vec![result["structuredContent"].to_string()];
    }
    let text = out.join("\n").trim().to_string();
    if result["isError"] == json!(true) { Err(if text.is_empty() { "The plugin could not do this.".into() } else { text }) } else { Ok(if text.is_empty() { "(done, without any text)".into() } else { text }) }
}

// ---------- signing in ----------

/// Everything needed to finish a sign-in, and later to renew it.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Login {
    pub token: String, // address
    pub client: String,
    pub secret: String,
    pub resource: String,
    pub back: String,
    pub verifier: String,
    pub issuer: String,
    pub access: String,
    pub refresh: String,
    pub until: i64,
}

async fn look(c: &reqwest::Client, url: &str) -> Option<Value> {
    if !fine(url) {
        return None;
    }
    let r = c.get(url).header("accept", "application/json").header("mcp-protocol-version", VERSION).timeout(Duration::from_secs(20)).send().await.ok()?;
    if !r.status().is_success() || r.content_length().is_some_and(|n| n > 1_000_000) {
        return None;
    }
    r.json().await.ok().filter(Value::is_object)
}

/// Well-known addresses stand between the host and the path, or after the path.
fn known(url: &str, name: &str) -> Vec<String> {
    let Ok(u) = reqwest::Url::parse(url) else { return vec![] };
    let (root, path) = (u.origin().ascii_serialization(), u.path().trim_end_matches('/').to_string());
    let mut out = vec![format!("{root}/.well-known/{name}{path}")];
    if !path.is_empty() {
        out.extend([format!("{root}{path}/.well-known/{name}"), format!("{root}/.well-known/{name}")]);
    }
    out
}

/// Start a sign-in. Gives the page to open in the user's browser, and what to keep until the user comes back.
pub async fn sign_in(url: &str, said: &str, scopes: &str, back: &str, state: &str) -> Result<(String, Login), String> {
    let c = client()?;
    // A service on the internet may not point to an address in the own network.
    let open = !url.starts_with("https://");
    let right = |u: &str| fine(u) && (open || u.starts_with("https://"));
    let hint = said.split("resource_metadata=").nth(1).map(|r| r.trim_start_matches('"').split(['"', ',', ' ']).next().unwrap_or("").to_string());
    let mut about = Value::Null;
    for u in hint.into_iter().chain(known(url, "oauth-protected-resource")).filter(|u| right(u)) {
        if let Some(v) = look(&c, &u).await.filter(|v| v["authorization_servers"][0].is_string()) {
            about = v;
            break;
        }
    }
    let root = reqwest::Url::parse(url).map_err(|_| "This address is not right.")?.origin().ascii_serialization();
    let issuer = about["authorization_servers"][0].as_str().unwrap_or(&root).trim_end_matches('/').to_string();
    let mut server = Value::Null;
    for u in known(&issuer, "oauth-authorization-server").into_iter().chain(known(&issuer, "openid-configuration")).filter(|u| right(u)) {
        if let Some(v) = look(&c, &u).await.filter(|v| v["authorization_endpoint"].is_string() && v["token_endpoint"].is_string()) {
            server = v;
            break;
        }
    }
    let at = |k: &str| server[k].as_str().filter(|u| right(u)).map(String::from);
    let (Some(page), Some(token)) = (at("authorization_endpoint"), at("token_endpoint")) else { return Err("NO_SIGN_IN".into()) };
    if server["code_challenge_methods_supported"].as_array().is_some_and(|m| !m.contains(&json!("S256"))) {
        return Err("NO_SIGN_IN".into());
    }
    let Some(register) = at("registration_endpoint") else { return Err("NO_SIGN_IN".into()) };
    let list = |v: &Value| v.as_array().map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(" ")).filter(|s| !s.is_empty());
    let named = said.split("scope=\"").nth(1).and_then(|s| s.split('"').next()).map(String::from);
    let scope = Some(scopes.to_string()).filter(|s| !s.is_empty()).or(named).or(list(&about["scopes_supported"])).unwrap_or_default();
    let mut ask = json!({"client_name": "Nijesho Harness", "redirect_uris": [back], "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"], "token_endpoint_auth_method": "none", "application_type": "native"});
    if !scope.is_empty() {
        ask["scope"] = json!(scope);
    }
    let r = c.post(register).json(&ask).timeout(Duration::from_secs(30)).send().await.map_err(|_| "The service could not be reached.")?;
    let made: Value = if r.status().is_success() { r.json().await.unwrap_or_default() } else { Value::Null };
    let Some(id) = made["client_id"].as_str() else { return Err("NO_SIGN_IN".into()) };
    let verifier = random(32);
    let resource = about["resource"].as_str().unwrap_or(url).to_string();
    let mut address = reqwest::Url::parse(&page).map_err(|_| "NO_SIGN_IN")?;
    {
        let mut q = address.query_pairs_mut();
        q.append_pair("response_type", "code").append_pair("client_id", id).append_pair("redirect_uri", back).append_pair("state", state)
            .append_pair("code_challenge", &URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))).append_pair("code_challenge_method", "S256").append_pair("resource", &resource);
        if !scope.is_empty() {
            q.append_pair("scope", &scope);
        }
    }
    let login = Login { token, client: id.into(), secret: made["client_secret"].as_str().unwrap_or("").into(), resource, back: back.into(), verifier, issuer: server["issuer"].as_str().unwrap_or("").into(), ..Default::default() };
    Ok((address.into(), login))
}

impl Login {
    async fn trade(&mut self, form: &[(&str, &str)]) -> Result<(), String> {
        let mut all = form.to_vec();
        all.extend([("client_id", self.client.as_str()), ("resource", self.resource.as_str())]);
        if !self.secret.is_empty() {
            all.push(("client_secret", self.secret.as_str()));
        }
        let body = all.iter().map(|(k, v)| format!("{k}={}", percent_encoding::utf8_percent_encode(v, percent_encoding::NON_ALPHANUMERIC))).collect::<Vec<_>>().join("&");
        let r = client()?.post(&self.token).header("content-type", "application/x-www-form-urlencoded").header("accept", "application/json").body(body).timeout(Duration::from_secs(30)).send().await.map_err(|_| "The service could not be reached.")?;
        let ok = r.status().is_success();
        let v: Value = r.json().await.unwrap_or_default();
        let Some(access) = v["access_token"].as_str().filter(|_| ok) else {
            return Err(v["error_description"].as_str().unwrap_or("The service did not finish the sign-in.").chars().take(200).collect());
        };
        self.access = access.into();
        if let Some(r) = v["refresh_token"].as_str() {
            self.refresh = r.into();
        }
        self.until = v["expires_in"].as_i64().map_or(0, |s| now() + s * 1000);
        Ok(())
    }

    pub async fn finish(&mut self, code: &str) -> Result<(), String> {
        let (back, verifier) = (self.back.clone(), std::mem::take(&mut self.verifier));
        self.trade(&[("grant_type", "authorization_code"), ("code", code), ("redirect_uri", &back), ("code_verifier", &verifier)]).await
    }

    pub async fn renew(&mut self) -> Result<(), String> {
        let refresh = self.refresh.clone();
        self.trade(&[("grant_type", "refresh_token"), ("refresh_token", &refresh)]).await
    }

    pub fn old(&self) -> bool {
        self.until > 0 && now() > self.until - 60_000
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_and_addresses() {
        assert_eq!(gap(b"data: 1\r\n\r\nx"), Some((7, 4)));
        assert_eq!(event("event: message\ndata: {\"id\":\ndata: 1}").unwrap()["id"], 1);
        assert_eq!(known("https://a.com/x/mcp", "p")[0], "https://a.com/.well-known/p/x/mcp");
        assert_eq!(known("https://a.com/", "p"), ["https://a.com/.well-known/p"]);
        assert!(fine("http://stock.local:8000/mcp") && fine("https://mcp.notion.com/mcp") && !fine("http://mcp.notion.com/mcp") && !fine("file:///c:/x") && !fine("https://a@b.com/"));
        assert_eq!(words(&json!({"content": [{"type": "text", "text": "a"}]})).unwrap(), "a");
        assert_eq!(words(&json!({"content": [{"type": "text", "text": "no"}], "isError": true})).unwrap_err(), "no");
    }
}
