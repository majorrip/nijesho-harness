//! The connection to one language model: any address that speaks the OpenAI chat format, or Claude's own (see claude.rs).
//!
//! The key is sent to that address and nowhere else, and never to the page.
use std::net::IpAddr;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::store::Message;

pub const CONTEXT: u64 = 16384;
pub const KNOWN: [(&str, &str); 4] = [
    ("Ollama", "http://localhost:11434/v1"),
    ("LM Studio", "http://localhost:1234/v1"),
    ("llama.cpp", "http://localhost:8080/v1"),
    ("vLLM", "http://localhost:8000/v1"),
];
// A system proxy must never see requests to a model in the office. Redirects are not followed, so the key stays with its address.
static NEAR: LazyLock<Client> = LazyLock::new(|| client(5).no_proxy().build().expect("no network support"));
static FAR: LazyLock<Client> = LazyLock::new(|| client(15).build().expect("no network support"));

fn client(connect: u64) -> reqwest::ClientBuilder {
    Client::builder().connect_timeout(Duration::from_secs(connect)).read_timeout(Duration::from_secs(600)).redirect(reqwest::redirect::Policy::none())
}

/// What the model wants to happen, as it writes.
pub enum Event {
    Thinking,
    Text(String),
    Preparing(String, usize),
}

#[derive(Clone, Default, Debug, Serialize, Deserialize, PartialEq)]
pub struct Call {
    pub id: String,
    pub name: String,
    pub arguments: String,
    /// What the service added to the call and wants back unchanged, such as Gemini's thought signature.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub extra: Value,
}

#[derive(Default)]
pub struct Answer {
    pub content: String,
    pub calls: Vec<Call>,
    pub cut: bool,
    pub refused: bool,
    pub raw: Value,
    pub read: u64, // tokens, as counted by the server. 0: it did not say
    pub wrote: u64,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
pub struct Model {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub context: u64,
    #[serde(default)]
    pub most: u64, // the longest answer it can write
    #[serde(default)]
    pub effort: Vec<String>,
    #[serde(default)]
    pub free: bool,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Endpoint {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub key: String,
    #[serde(default = "default_context")]
    pub context: u64,
    #[serde(default)]
    pub api: String, // "claude", or empty for the OpenAI format
    #[serde(skip)]
    pub effort: String,
    #[serde(skip)]
    pub most: u64,
    #[serde(skip)]
    pub refused: Arc<AtomicU8>, // settings this server refused before, one bit each
}

fn default_context() -> u64 {
    CONTEXT
}

const MAX_TOKENS: u8 = 1;
const COMPLETION_TOKENS: u8 = 2;
const TEMPERATURE: u8 = 4;
const EFFORT: u8 = 8;
const USAGE: u8 = 16;
pub const FALLBACK: u8 = 32;

pub fn clean_url(text: &str) -> Result<String, String> {
    let mut text = text.trim().to_string();
    if !text.contains("://") {
        let near = text.starts_with("localhost") || text.starts_with('[') || text.starts_with(|c: char| c.is_ascii_digit());
        text = format!("{}{text}", if near { "http://" } else { "https://" });
    }
    let mut url = Url::parse(&text).map_err(|_| "That is not a usable address.")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty) || !url.username().is_empty() || url.password().is_some() {
        return Err("The address must start with http:// or https://.".into());
    }
    let mut path = url.path().trim_end_matches('/').to_string();
    for end in ["/chat/completions", "/completions", "/models"] {
        if let Some(rest) = path.strip_suffix(end) {
            path = rest.into();
            break;
        }
    }
    url.set_path(if path.is_empty() { "/v1" } else { &path });
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.as_str().trim_end_matches('/').to_string())
}

pub fn host(url: &str) -> String {
    Url::parse(url).ok().and_then(|u| u.host_str().map(|h| h.trim_matches(['[', ']']).to_string())).unwrap_or_default()
}

fn origin(url: &str) -> Option<String> {
    Url::parse(url).ok().map(|u| u.origin().ascii_serialization())
}

pub fn is_here(url: &str) -> bool {
    let h = host(url);
    h == "localhost" || h.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// On this computer or in the same private network.
pub fn is_near(url: &str) -> bool {
    let h = host(url);
    match h.parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => ip.is_private() || ip.is_loopback() || ip.is_link_local(),
        Ok(IpAddr::V6(ip)) => ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local(),
        Err(_) => !h.contains('.') || [".local", ".lan", ".internal"].iter().any(|e| h.ends_with(e)),
    }
}

impl Endpoint {
    /// A new connection from the page. Without a key it keeps the saved one, but only for the server it was saved for.
    pub fn changed(&self, url: &str, model: &str, key: Option<&str>, context: u64) -> Result<Self, String> {
        let url = clean_url(url)?;
        let key = match key {
            Some(k) => k.trim().to_string(),
            None if origin(&url) == origin(&self.url) => self.key.clone(),
            None => String::new(),
        };
        Ok(Endpoint { url, model: model.trim().into(), key, context: context.clamp(4096, 2_000_000), api: self.api.clone(), ..Default::default() })
    }

    /// The longest answer to ask for, with any thinking.
    pub fn answer_size(&self) -> u64 {
        let most = if self.context >= 100_000 { 32_000 } else { (self.context / 4).clamp(1024, 6000) };
        if self.most > 0 { most.min(self.most) } else { most }
    }

    pub fn request(&self, method: reqwest::Method, path: &str) -> Result<reqwest::RequestBuilder, String> {
        let near = is_near(&self.url);
        let req = (if near { &NEAR } else { &FAR }).request(method, format!("{}{path}", self.url));
        if self.key.is_empty() {
            return Ok(req);
        }
        if self.url.starts_with("http://") && !near {
            return Err("This address is not encrypted, so the key was not sent. Use an address that starts with https://.".into());
        }
        Ok(if self.api == "claude" { req.header("x-api-key", &self.key) } else { req.bearer_auth(&self.key) })
    }

    pub fn silent(&self) -> String {
        format!("Nothing answered at {}. Check the address, and that the AI server is running.", self.url)
    }

    pub async fn models(&self, seconds: u64) -> Result<Vec<Model>, String> {
        let claude = self.api == "claude";
        let mut req = self.request(reqwest::Method::GET, if claude { "/models?limit=100" } else { "/models" })?;
        if claude {
            req = req.header("anthropic-version", crate::claude::VERSION);
        }
        let res = req.timeout(Duration::from_secs(seconds)).send().await.map_err(|_| self.silent())?;
        let status = res.status().as_u16();
        if matches!(status, 401 | 403) || status == 400 && !self.key.is_empty() {
            return Err(if self.key.is_empty() { "This AI server needs a key." } else { "The AI server refused the key." }.into());
        }
        if !res.status().is_success() {
            return Ok(vec![]);
        }
        let data: Value = res.json().await.unwrap_or_default();
        let mut list: Vec<Model> = data["data"].as_array().into_iter().flatten().filter_map(Self::model).collect();
        if !claude {
            list.sort_by(|a, b| a.id.cmp(&b.id));
        }
        list.dedup_by(|a, b| a.id == b.id);
        list.truncate(800);
        Ok(list)
    }

    fn model(m: &Value) -> Option<Model> {
        let id = m["id"].as_str()?.trim_start_matches("models/").to_string();
        let low = id.to_lowercase();
        if ["embed", "whisper", "tts", "dall-e", "imagen", "veo-", "moderation", "transcribe", "-image", "-audio", "realtime"].iter().any(|w| low.contains(w)) {
            return None; // these do not write answers
        }
        let levels = ["minimal", "low", "medium", "high", "xhigh", "max"];
        let takes = |p: &str| m["supported_parameters"].as_array().is_none_or(|a| a.iter().any(|x| x == p));
        if !takes("tools") {
            return None; // it could not work with files
        }
        let effort = if m["capabilities"]["effort"].is_object() {
            levels.iter().filter(|l| m["capabilities"]["effort"][**l]["supported"] == json!(true)).map(|l| l.to_string()).collect()
        } else if m["supported_parameters"].is_array() && takes("reasoning") {
            ["low", "medium", "high"].map(String::from).to_vec()
        } else {
            vec![]
        };
        let number = |keys: &[&str]| keys.iter().find_map(|k| m[*k].as_u64()).unwrap_or(0);
        Some(Model {
            name: m["display_name"].as_str().or(m["name"].as_str()).unwrap_or(&id).to_string(),
            context: number(&["max_input_tokens", "context_length", "max_model_len", "context_window"]),
            most: number(&["max_tokens"]).max(m["top_provider"]["max_completion_tokens"].as_u64().unwrap_or(0)),
            free: m["pricing"]["prompt"] == "0" && m["pricing"]["completion"] == "0",
            effort,
            id,
        })
    }

    fn body(&self, system: &str, messages: &[Message], tools: &Value) -> Value {
        let refused = self.refused.load(Ordering::Relaxed);
        let mut all = vec![json!({"role": "system", "content": system})];
        all.extend(messages.iter().map(|m| self.for_model(m)));
        let mut body = json!({"model": self.model, "messages": all, "stream": true});
        if tools.as_array().is_some_and(|t| !t.is_empty()) {
            body["tools"] = tools.clone();
        }
        if refused & USAGE == 0 {
            body["stream_options"] = json!({"include_usage": true});
        }
        if !self.effort.is_empty() && refused & EFFORT == 0 {
            body["reasoning_effort"] = json!(self.effort);
        } else if refused & TEMPERATURE == 0 {
            body["temperature"] = json!(0.2);
        }
        if refused & MAX_TOKENS == 0 {
            body["max_tokens"] = json!(self.answer_size());
        } else if refused & COMPLETION_TOKENS == 0 {
            body["max_completion_tokens"] = json!(self.answer_size() * 2); // models that need this name also count their thinking
        }
        body
    }

    fn for_model(&self, m: &Message) -> Value {
        if m.role == "tool" {
            return json!({"role": "tool", "tool_call_id": m.call_id, "content": m.text()});
        }
        let mut out = json!({"role": m.role, "content": m.text()});
        if !m.calls.is_empty() {
            out["tool_calls"] = m.calls.iter().map(|c| {
                let mut call = json!({"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}});
                if m.raw["model"] == json!(self.model) && let Value::Object(extra) = &c.extra {
                    call.as_object_mut().unwrap().extend(extra.clone());
                }
                call
            }).collect();
        }
        if m.raw["model"] == json!(self.model) && m.raw["reasoning_details"].is_array() {
            out["reasoning_details"] = m.raw["reasoning_details"].clone();
        }
        out
    }

    pub fn explain(&self, status: u16, raw: &str) -> String {
        let data: Value = serde_json::from_str(raw).unwrap_or_default();
        let data = if data.is_array() { &data[0] } else { &data };
        let error = data.get("error").unwrap_or(data);
        let mut text = error.as_str().or(error["message"].as_str()).unwrap_or("").to_string();
        if !self.key.is_empty() {
            text = text.replace(&self.key, "[key]");
        }
        let text: String = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect();
        let low = text.to_lowercase();
        match status {
            401 | 403 if !low.contains("quota") => "The AI server refused the key. Check it in Settings, AI and voice.".into(),
            _ if low.contains("tool") && (low.contains("support") || low.contains("--jinja")) => {
                format!("The model {} cannot use tools, so it cannot work with files. Choose another model.", self.model)
            }
            404 => format!("The AI server does not know the model {}. Choose another one.", self.model),
            402 => format!("The AI service says there is no credit left. {text}"),
            529 => "The AI service is very busy at the moment. Try again in a minute.".into(),
            429 => format!("The AI server says you have reached its limit. {text}"),
            _ => format!("The AI server returned an error ({status}). {text}").trim().to_string(),
        }
    }

    /// The model's next step. `tell` receives events while it writes.
    pub async fn think(&self, system: &str, messages: &[Message], tools: &Value, mut tell: impl FnMut(Event)) -> Result<Answer, String> {
        if self.api == "claude" {
            return crate::claude::think(self, system, messages, tools, &mut tell).await;
        }
        for _ in 0..7 {
            let body = self.body(system, messages, tools);
            let res = self.request(reqwest::Method::POST, "/chat/completions")?.json(&body).send().await.map_err(|_| self.silent())?;
            let status = res.status().as_u16();
            if status == 200 {
                return self.read(res, &mut tell).await;
            }
            let raw = res.text().await.unwrap_or_default();
            let names = [("max_completion_tokens", COMPLETION_TOKENS), ("max_tokens", MAX_TOKENS), ("temperature", TEMPERATURE), ("stream_options", USAGE), ("reasoning_effort", EFFORT)];
            match names.iter().find(|(n, _)| body.get(n).is_some() && raw.contains(n)) {
                Some((_, bit)) if matches!(status, 400 | 422) => self.refused.fetch_or(*bit, Ordering::Relaxed),
                _ => return Err(self.explain(status, &raw)),
            };
        }
        Err("The AI server did not accept the request.".into())
    }

    async fn read(&self, res: reqwest::Response, tell: &mut impl FnMut(Event)) -> Result<Answer, String> {
        let lost = |_| "The connection to the AI server was lost.".to_string();
        let (mut stream, mut buffer) = (res.bytes_stream(), Vec::<u8>::new());
        let mut calls: Vec<Call> = Vec::new();
        let mut slots: Vec<(u64, usize)> = Vec::new(); // the server's number for a call -> ours
        let (mut content, mut reason, mut last, mut any) = (String::new(), String::new(), Instant::now(), false);
        let (mut ended, mut out, mut details) = (false, Answer::default(), Vec::<Value>::new());
        while !ended {
            match stream.next().await {
                Some(chunk) => buffer.extend_from_slice(&chunk.map_err(lost)?),
                None => {
                    buffer.push(b'\n'); // the last line may lack its end
                    ended = true;
                }
            }
            while let Some(end) = buffer.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = buffer.drain(..=end).collect();
                let line = String::from_utf8_lossy(&line);
                let Some(data) = line.trim().strip_prefix("data:").map(str::trim) else { continue };
                if data.is_empty() || data == "[DONE]" {
                    continue;
                }
                let data: Value = serde_json::from_str(data).map_err(|_| "The AI server sent an answer that cannot be read.")?;
                if data.get("error").is_some_and(|e| !e.is_null()) {
                    return Err(self.explain(500, &data.to_string()));
                }
                if let Some(n) = data["usage"]["prompt_tokens"].as_u64() {
                    (out.read, out.wrote) = (n, data["usage"]["completion_tokens"].as_u64().unwrap_or(0));
                }
                for choice in data["choices"].as_array().into_iter().flatten() {
                    any = true;
                    if let Some(r) = choice["finish_reason"].as_str() {
                        reason = r.into();
                    }
                    let delta = &choice["delta"];
                    let filled = |k: &str| delta[k].as_str().filter(|s| !s.is_empty());
                    if let Some(t) = filled("content") {
                        content.push_str(t);
                        tell(Event::Text(t.into()));
                    } else if (filled("reasoning_content").or(filled("reasoning"))).is_some() && last.elapsed().as_millis() > 700 {
                        last = Instant::now();
                        tell(Event::Thinking);
                    }
                    for part in delta["reasoning_details"].as_array().into_iter().flatten() {
                        // Pieces of one text are put together again.
                        match details.last_mut().filter(|d| d["type"] == part["type"] && d["index"] == part["index"]) {
                            Some(d) => for key in ["text", "summary", "data", "signature"] {
                                if let Some(more) = part[key].as_str() {
                                    d[key] = json!(d[key].as_str().unwrap_or("").to_string() + more);
                                }
                            },
                            None => details.push(part.clone()),
                        }
                    }
                    for part in delta["tool_calls"].as_array().into_iter().flatten() {
                        let n = part["index"].as_u64().unwrap_or(0);
                        let (id, name) = (part["id"].as_str().unwrap_or(""), part["function"]["name"].as_str().unwrap_or(""));
                        let known = slots.iter().rev().find(|(k, _)| *k == n).map(|(_, s)| *s);
                        // Some servers give every call the number 0. A new id with a new name is a new call.
                        let slot = known.filter(|s| id.is_empty() || name.is_empty() || calls[*s].id.is_empty() || calls[*s].id == id).unwrap_or_else(|| {
                            calls.push(Call::default());
                            slots.push((n, calls.len() - 1));
                            calls.len() - 1
                        });
                        let call = &mut calls[slot];
                        if call.id.is_empty() {
                            call.id = id.into();
                        }
                        if part["extra_content"].is_object() {
                            call.extra = json!({"extra_content": part["extra_content"]});
                        }
                        call.name.push_str(name);
                        match &part["function"]["arguments"] {
                            Value::String(s) => call.arguments.push_str(s),
                            Value::Null => {}
                            other => call.arguments.push_str(&other.to_string()),
                        }
                        if last.elapsed().as_millis() > 700 {
                            last = Instant::now();
                            tell(Event::Preparing(call.name.clone(), call.arguments.len()));
                        }
                    }
                }
            }
        }
        if !any {
            return Err("The AI server sent an empty answer. Please try again.".into());
        }
        calls.retain(|c| !c.name.is_empty());
        for c in calls.iter_mut().filter(|c| c.id.is_empty()) {
            c.id = format!("call_{}", crate::web::random(4));
        }
        let keep = !details.is_empty() || calls.iter().any(|c| !c.extra.is_null());
        out.raw = if keep { json!({"model": self.model, "reasoning_details": if details.is_empty() { Value::Null } else { details.into() }}) } else { Value::Null };
        Ok(Answer { content, calls, cut: reason == "length", refused: reason == "content_filter", ..out })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        for (typed, used) in [
            ("localhost:11434", "http://localhost:11434/v1"),
            ("http://localhost:1234/v1/", "http://localhost:1234/v1"),
            ("https://api.example.com/v1/chat/completions", "https://api.example.com/v1"),
            ("api.example.com/openai/v1", "https://api.example.com/openai/v1"),
            ("192.168.0.5:8000", "http://192.168.0.5:8000/v1"),
        ] {
            assert_eq!(clean_url(typed).unwrap(), used);
        }
        for typed in ["ftp://x", "http://", "http://a:b@host", "http://host:port", "file:///etc/passwd", ""] {
            assert!(clean_url(typed).is_err(), "{typed}");
        }
    }

    #[test]
    fn the_key_goes_only_where_it_may() {
        assert!(is_near("http://192.168.1.4/v1") && is_near("http://gpu-box:8000/v1") && !is_near("http://api.example.com/v1") && !is_near("http://8.8.8.8/v1"));
        let sends = |url: &str| Endpoint { url: url.into(), key: "k".into(), ..Default::default() }.request(reqwest::Method::GET, "/models").is_ok();
        assert!(sends("http://192.168.1.4/v1") && sends("https://api.example.com/v1") && !sends("http://api.example.com/v1"));
        let saved = Endpoint { url: "https://api.example.com/v1".into(), key: "k".into(), ..Default::default() };
        assert_eq!(saved.changed("https://api.example.com/v2", "m", None, 16384).unwrap().key, "k");
        for other in ["https://evil.example/v1", "http://api.example.com/v1", "https://api.example.com:444/v1"] {
            assert_eq!(saved.changed(other, "m", None, 16384).unwrap().key, "");
        }
    }
}
