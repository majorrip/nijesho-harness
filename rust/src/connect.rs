//! Connecting an AI: programs on this computer or in the office, online services by key or sign-in, and the small AI that
//! the app can set up by itself with Ollama.
use std::collections::HashMap;
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::{Query, State};
use axum::response::Html;
use base64::Engine;
use futures_util::StreamExt;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::endpoint::{self, CONTEXT, Endpoint, KNOWN, Model};
use crate::store::{Ai, Message};
use crate::web::{Answer, App, Shared, random};
use crate::{claude, models, window};

const OLLAMA: &str = "http://localhost:11434";
/// Where Ollama answers. The tests put their own server in its place.
pub fn ollama() -> String {
    std::env::var("NIJESHO_TEST_OLLAMA").unwrap_or(OLLAMA.into())
}

/// For programs on this PC, which a proxy must not see.
pub fn near() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())
}

const OLLAMA_SETUP: &str = "https://github.com/ollama/ollama/releases/latest/download/OllamaSetup.exe";

/// Services with a fixed address: (kind, name, address, format, first choice of model).
const SERVICES: [(&str, &str, &str, &str, &[&str]); 4] = [
    ("claude", "Claude", claude::ADDRESS, "claude", &["claude-opus-5-6", "claude-sonnet-5-6"]),
    ("chatgpt", "ChatGPT", "https://api.openai.com/v1", "", &[]),
    ("google", "Google AI", "https://generativelanguage.googleapis.com/v1beta/openai", "", &["gemini-flash-latest"]),
    ("router", "OpenRouter", "https://openrouter.ai/api/v1", "", &["openrouter/free", "openrouter/auto"]),
];

fn service(kind: &str) -> Option<(&'static str, String, &'static str, &'static [&'static str])> {
    let s = SERVICES.iter().find(|s| s.0 == kind)?;
    // The tests put their own server in the place of a service.
    let url = std::env::var(format!("NIJESHO_TEST_{}", kind.to_uppercase())).unwrap_or(s.2.into());
    Some((s.1, url, s.3, s.4))
}

/// What the page may know. A key never goes to the page.
pub fn describe(app: &App) -> Value {
    let (usual, list) = app.store.ais();
    let list: Vec<Value> = list.iter().map(|a| json!({"id": a.id, "name": a.name, "kind": a.kind, "url": a.end.url, "model": a.end.model, "level": a.level, "context": a.end.context,
        "key": !a.end.key.is_empty(), "online": !endpoint::is_near(&a.end.url), "here": endpoint::is_here(&a.end.url), "models": a.models})).collect();
    json!({"usual": usual, "list": list})
}

pub fn tell(app: &App) -> Value {
    let d = describe(app);
    app.tell(json!({"t": "ai", "ai": d}));
    d
}

fn changed(app: &App) -> Answer {
    Ok(Json(tell(app)))
}

/// AI programs that are running on this computer.
pub async fn look() -> Json<Value> {
    let tries = KNOWN.map(|(name, url)| async move {
        let end = Endpoint { url: url.into(), ..Default::default() };
        let models = end.models(2).await.ok().filter(|m| !m.is_empty())?;
        Some(json!({"name": name, "url": url, "models": models}))
    });
    Json(futures_util::future::join_all(tries).await.into_iter().flatten().collect())
}

#[derive(Deserialize)]
pub struct Add {
    kind: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    context: Option<u64>,
}

fn endpoint_of(b: &Add) -> Result<(String, Endpoint, &'static [&'static str]), String> {
    let key = b.key.trim().to_string();
    if let Some((name, url, api, first)) = service(&b.kind) {
        if key.is_empty() {
            return Err("Paste the key first.".into());
        }
        return Ok((name.into(), Endpoint { url, key, api: api.into(), context: 128_000, ..Default::default() }, first));
    }
    let mut end = Endpoint::default().changed(&b.url, "", Some(&key), b.context.unwrap_or(CONTEXT))?;
    if endpoint::host(&end.url) == "api.anthropic.com" {
        end.api = "claude".into();
    }
    if b.context.is_none() && !endpoint::is_near(&end.url) {
        end.context = 64_000;
    }
    let name = match b.kind.as_str() {
        "office" => "Office server".into(),
        "small" => "Small AI".into(),
        "other" => endpoint::host(&end.url),
        _ => KNOWN.iter().find(|(_, u)| *u == end.url).map_or("Your own AI".into(), |(n, _)| n.to_string()),
    };
    Ok((name, end, &[]))
}

pub async fn models(Json(b): Json<Add>) -> Answer {
    let (_, end, _) = endpoint_of(&b)?;
    Ok(Json(json!({"models": end.models(15).await?})))
}

/// Which model to start with, when the user has not chosen one.
fn choose(models: &[Model], first: &[&str]) -> String {
    let has = |id: &str| models.iter().any(|m| m.id == id);
    if let Some(id) = first.iter().find(|id| has(id)) {
        return id.to_string();
    }
    // The newest general model is a fair guess for services that do not say which one is usual.
    let score = |m: &Model| ["gpt-5", "gemini-3", "gemini-2.5-flash", "qwen", "gemma", "llama"].iter().position(|w| m.id.contains(w)).unwrap_or(9);
    models.iter().filter(|m| !m.id.contains("preview") && !m.id.contains("codex")).min_by_key(|m| score(m)).or(models.first()).map(|m| m.id.clone()).unwrap_or_default()
}

/// Try the connection with one short request, and save it only when that works.
pub async fn add(State(app): State<Shared>, Json(b): Json<Add>) -> Answer {
    let (name, mut end, first) = endpoint_of(&b)?;
    let models = end.models(15).await?;
    end.model = if b.model.is_empty() { choose(&models, first) } else { b.model.clone() };
    if end.model.is_empty() {
        return Err("This server did not say which AI models it has. Type the name of the model.".into());
    }
    connect(&app, &b.kind, &name, end, models).await?;
    changed(&app)
}

async fn connect(app: &App, kind: &str, name: &str, mut end: Endpoint, models: Vec<Model>) -> Result<(), String> {
    if end.url.starts_with(OLLAMA) || KNOWN[0].1 == end.url {
        end = roomy(end).await?;
    }
    try_out(&end).await?;
    app.store.change_ais(|usual, list| {
        // The same service again means a new key or model for it.
        let old = list.iter().position(|a| a.end.url == end.url && a.kind == kind);
        let ai = Ai { id: old.map_or_else(|| format!("{kind}{}", random(3)), |i| list[i].id.clone()), name: name.into(), kind: kind.into(), level: String::new(), models, end };
        *usual = ai.id.clone();
        match old {
            Some(i) => list[i] = ai,
            None => list.push(ai),
        }
    })?;
    app.store.log("ai", &format!("Connected {name}"), "You");
    Ok(())
}

async fn try_out(end: &Endpoint) -> Result<(), String> {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let ask = [Message::new("user", "Reply with the word ready.")];
    // A tool is part of the test, because an AI that cannot use tools cannot work with files.
    let tools = json!([{"type": "function", "function": {"name": "read_file", "description": "Read one file.", "parameters": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}}}]);
    let trying = async {
        tokio::select! {
            r = end.think("You are a helpful assistant.", &ask, &tools, move |_| { let _ = tx.send(()); }) => r.map(|_| ()),
            Some(()) = rx.recv() => Ok(()), // the first sign of an answer is enough
        }
    };
    // The first request can load a large model from the disk.
    tokio::time::timeout(Duration::from_secs(240), trying).await.map_err(|_| "The AI did not answer in 4 minutes.")?
}

/// Ollama gives a model little room by default and cuts off the start of longer talks without saying so. A copy of the
/// model's settings with more room solves this. The copy takes no extra space on the disk.
async fn roomy(mut end: Endpoint) -> Result<Endpoint, String> {
    let base = end.url.trim_end_matches("/v1").to_string();
    let client = reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())?;
    if client.get(format!("{base}/api/version")).timeout(Duration::from_secs(3)).send().await.is_ok_and(|r| r.status().is_success()) && !end.model.starts_with("nijesho-") {
        let name = models::copy_of(&end.model);
        let body = json!({"model": name, "from": end.model, "parameters": {"num_ctx": end.context}, "stream": false});
        let res = client.post(format!("{base}/api/create")).json(&body).timeout(Duration::from_secs(120)).send().await;
        if res.is_ok_and(|r| r.status().is_success()) {
            end.model = name;
        }
    }
    Ok(end)
}

#[derive(Deserialize)]
pub struct Change {
    id: String,
    #[serde(default)]
    usual: bool,
    #[serde(default)]
    remove: bool,
    model: Option<String>,
    level: Option<String>,
    context: Option<u64>,
    #[serde(default)]
    refresh: bool,
}

pub async fn change(State(app): State<Shared>, Json(b): Json<Change>) -> Answer {
    let old = app.store.ais().1.into_iter().find(|a| a.id == b.id).ok_or("This AI is no longer connected.")?;
    let fresh = if b.refresh { Some(old.end.models(15).await?) } else { None };
    app.store.change_ais(|usual, list| {
        if b.remove {
            list.retain(|a| a.id != b.id);
            return;
        }
        if b.usual {
            *usual = b.id.clone();
        }
        if let Some(a) = list.iter_mut().find(|a| a.id == b.id) {
            a.end.model = b.model.unwrap_or(std::mem::take(&mut a.end.model));
            a.level = b.level.unwrap_or(std::mem::take(&mut a.level));
            a.end.context = b.context.map_or(a.end.context, |c| c.clamp(4096, 2_000_000));
            a.models = fresh.filter(|f| !f.is_empty()).unwrap_or(std::mem::take(&mut a.models));
        }
    })?;
    if b.remove {
        app.store.log("ai", &format!("Removed {}", old.name), "You");
    }
    changed(&app)
}

/// Sign in with OpenRouter in the user's own browser. The key comes straight to this app (OAuth with PKCE).
pub async fn login(State(app): State<Shared>) -> Answer {
    let (secret, state) = (random(32), random(16));
    let mark = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(secret.as_bytes()));
    let mut waiting = app.logins.lock().unwrap();
    waiting.retain(|_, (_, at)| at.elapsed() < Duration::from_secs(600));
    waiting.insert(state.clone(), (secret, Instant::now()));
    let back = format!("http://localhost:{}/login/openrouter?state={state}", app.port);
    let address = format!("https://openrouter.ai/auth?callback_url={}&code_challenge={mark}&code_challenge_method=S256", percent_encoding::utf8_percent_encode(&back, percent_encoding::NON_ALPHANUMERIC));
    window::browse(&address);
    Ok(Json(json!({"address": address})))
}

pub async fn back(State(app): State<Shared>, Query(q): Query<HashMap<String, String>>) -> Html<String> {
    let result = finish(&app, &q).await;
    let (title, text) = match &result {
        Ok(()) => ("You are signed in", "You can close this page and go back to Nijesho."),
        Err(e) => ("Signing in did not work", e.as_str()),
    };
    app.tell(json!({"t": "login", "ok": result.is_ok(), "text": text}));
    let _ = changed(&app);
    let safe = text.replace('&', "&amp;").replace('<', "&lt;");
    Html(format!("<!doctype html><meta charset=utf-8><title>Nijesho</title><body style=\"font:18px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center\"><h1>{title}</h1><p>{safe}</p>"))
}

async fn finish(app: &App, q: &HashMap<String, String>) -> Result<(), String> {
    let state = q.get("state").ok_or("This sign-in did not start in Nijesho.")?;
    let (secret, at) = app.logins.lock().unwrap().remove(state).ok_or("This sign-in did not start in Nijesho, or it was already used.")?;
    if at.elapsed() > Duration::from_secs(600) {
        return Err("The sign-in took too long. Start again in Nijesho.".into());
    }
    let code = q.get("code").ok_or("OpenRouter did not finish the sign-in.")?;
    let (name, url, _, first) = service("router").unwrap();
    let client = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
    let res = client.post(format!("{url}/auth/keys")).json(&json!({"code": code, "code_verifier": secret, "code_challenge_method": "S256"})).send().await.map_err(|_| "OpenRouter could not be reached.")?;
    let data: Value = res.json().await.unwrap_or_default();
    let key = data["key"].as_str().ok_or("OpenRouter gave no key. Start again in Nijesho.")?.to_string();
    let mut end = Endpoint { url, key, context: 128_000, ..Default::default() };
    let models = end.models(20).await?;
    end.model = choose(&models, first);
    connect(app, "router", name, end, models).await
}

/// The parts of this PC that count for an AI, in MB.
#[derive(Clone, Default)]
pub struct Parts {
    pub memory: u64,
    pub name: String, // of the graphics card
    pub card: u64,
    pub free: u64,
}

pub async fn parts() -> Parts {
    let (memory, cards) = tokio::task::spawn_blocking(|| (memory(), cards())).await.unwrap_or_default();
    let (name, card) = cards.into_iter().max_by_key(|c| c.1).unwrap_or_default();
    Parts { memory, name, card, free: free_disk() }
}

/// What this computer can do, for choosing between a small AI and an online one.
pub async fn pc() -> Json<Value> {
    let p = parts().await;
    let small = if p.card >= 7000 || p.memory >= 15_000 { "good" } else if p.memory >= 7_500 { "slow" } else { "no" };
    let running = models::endpoint("").models(2).await.is_ok();
    Json(json!({"memory": p.memory, "card": p.name, "cardMemory": p.card, "free": p.free, "small": if p.free > 0 && p.free < 6_000 { "full" } else { small }, "fast": p.card >= 5500, "ollama": running, "windows": cfg!(windows)}))
}

#[cfg(windows)]
fn memory() -> u64 {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    let mut m: MEMORYSTATUSEX = unsafe { std::mem::zeroed() };
    m.dwLength = size_of::<MEMORYSTATUSEX>() as u32;
    if unsafe { GlobalMemoryStatusEx(&mut m) } == 0 { 0 } else { m.ullTotalPhys / 1_048_576 }
}

#[cfg(not(windows))]
fn memory() -> u64 {
    let text = std::fs::read_to_string("/proc/meminfo").unwrap_or_default();
    text.lines().find_map(|l| l.strip_prefix("MemTotal:")?.split_whitespace().next()?.parse::<u64>().ok()).unwrap_or(0) / 1024
}

/// NVIDIA cards with their memory in MB.
fn cards() -> Vec<(String, u64)> {
    let mut c = std::process::Command::new("nvidia-smi");
    c.args(["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    let out = c.output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
    out.lines().filter_map(|l| { let (n, m) = l.rsplit_once(',')?; Some((n.trim().into(), m.trim().parse().ok()?)) }).collect()
}

#[cfg(windows)]
fn free_disk() -> u64 {
    use std::os::windows::ffi::OsStrExt;
    let path: Vec<u16> = std::env::var_os("USERPROFILE").unwrap_or_default().encode_wide().chain([0]).collect();
    let mut free = 0u64;
    let ok = unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(path.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    if ok == 0 { 0 } else { free / 1_048_576 }
}

#[cfg(not(windows))]
fn free_disk() -> u64 {
    0
}

#[derive(Deserialize)]
pub struct Small {
    #[serde(default)]
    stop: bool,
    #[serde(default)]
    forget: bool, // do not offer to go on with it
    #[serde(default)]
    model: String, // none: the one that was stopped, or the best one for this PC
}

/// Get a model for this PC, and Ollama first when it is not there. The page follows the progress through the events. It
/// can be stopped and started again: what is already downloaded is kept by Ollama.
pub async fn small(State(app): State<Shared>, Json(b): Json<Small>) -> Answer {
    if b.stop {
        let mut s = app.small.lock().unwrap();
        *s = if b.forget { json!({"at": ""}) } else { json!({"at": "stopped", "model": s["model"], "pct": s["pct"], "size": s["size"]}) };
        app.tell(json!({"t": "small", "small": *s}));
        return Ok(Json(json!({"ok": true})));
    }
    let p = parts().await;
    let run = random(4);
    let model = {
        let mut s = app.small.lock().unwrap();
        if s["at"] == "load" || s["at"] == "install" {
            if b.model.is_empty() || s["model"] == json!(b.model) {
                return Ok(Json(s.clone()));
            }
            return Err("Another model is being downloaded. Wait for it, or stop it first.".into());
        }
        let model = Some(b.model.trim()).filter(|m| !m.is_empty()).or(s["model"].as_str().filter(|_| s["at"] != "ready")).unwrap_or(models::suggestion(p.memory, p.card)).to_string();
        if !models::good_name(&model) {
            return Err("This is not the name of a model. It looks like gemma4:e4b.".into());
        }
        *s = json!({"at": "install", "run": run, "pct": 0, "model": model});
        app.tell(json!({"t": "small", "small": *s}));
        model
    };
    let app2 = app.clone();
    tokio::spawn(async move {
        if let Err(e) = set_up(&app2, &run, &model).await {
            step(&app2, &run, json!({"at": "failed", "text": e}));
        }
    });
    Ok(Json(app.small.lock().unwrap().clone()))
}

/// Note the progress. False: the user has stopped it.
fn step(app: &App, run: &str, mut now: Value) -> bool {
    let mut s = app.small.lock().unwrap();
    if s["run"] != run {
        return false;
    }
    (now["run"], now["model"]) = (json!(run), s["model"].clone());
    if *s != now {
        *s = now.clone();
        app.tell(json!({"t": "small", "small": now}));
    }
    true
}

/// Make a model that is on this PC the AI for new chats.
pub async fn use_small(app: &App, model: &str) -> Result<(), String> {
    let end = roomy(models::endpoint(model)).await?;
    let name = end.model.clone();
    connect(app, "small", "Small AI", end, models::choices().await).await?;
    let id = app.store.ais().0;
    app.store.change_settings(&json!({"picks": {id: {"m": name, "e": ""}}}))?;
    app.tell(json!({"t": "settings", "settings": app.store.settings()}));
    tell(app);
    Ok(())
}

async fn set_up(app: &App, run: &str, model: &str) -> Result<(), String> {
    let base = ollama();
    let near = near()?;
    let up = || async { near.get(format!("{base}/api/version")).timeout(Duration::from_secs(3)).send().await.is_ok_and(|r| r.status().is_success()) };
    if !up().await {
        if !cfg!(windows) {
            return Err("Install Ollama from ollama.com first, and then try again.".into());
        }
        let far = reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
        let res = far.get(OLLAMA_SETUP).send().await.ok().filter(|r| r.status().is_success()).ok_or("The download did not start. Check the internet connection.")?;
        let total = res.content_length().unwrap_or(1).max(1);
        let path = std::env::temp_dir().join(format!("OllamaSetup-{run}.exe"));
        let mut file = tokio::fs::File::create(&path).await.map_err(|_| "The download could not be saved.")?;
        let (mut stream, mut got) = (res.bytes_stream(), 0u64);
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| "The download was interrupted. Try again.")?;
            tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await.map_err(|_| "The disk is full.")?;
            got += chunk.len() as u64;
            if !step(app, run, json!({"at": "install", "pct": got * 100 / total, "size": total})) {
                return Ok(());
            }
        }
        drop(file);
        signed_by_ollama(&path)?;
        step(app, run, json!({"at": "install", "pct": 100, "wait": true}));
        // Ollama shows its own small window. It needs no administrator.
        let done = tokio::process::Command::new(&path).arg("/SILENT").status().await;
        let _ = std::fs::remove_file(&path);
        if !done.is_ok_and(|s| s.success()) {
            return Err("Ollama was not installed. Try again, or install it from ollama.com.".into());
        }
        let began = Instant::now();
        while !up().await {
            if began.elapsed() > Duration::from_secs(90) {
                return Err("Ollama is installed but did not start. Restart the PC and try again.".into());
            }
            tokio::time::sleep(Duration::from_secs(2)).await;
        }
    }
    let res = near.post(format!("{base}/api/pull")).json(&json!({"model": model})).send().await.map_err(|_| "Ollama did not answer.")?;
    let (mut stream, mut buffer, mut good) = (res.bytes_stream(), Vec::<u8>::new(), false);
    let mut parts: HashMap<String, (u64, u64)> = HashMap::new();
    while let Some(chunk) = stream.next().await {
        buffer.extend_from_slice(&chunk.map_err(|_| "The download was interrupted. Start it again, and it goes on where it stopped.")?);
        while let Some(at) = buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buffer.drain(..=at).collect();
            let v: Value = serde_json::from_slice(&line).unwrap_or_default();
            if let Some(e) = v["error"].as_str() {
                return Err(format!("The AI could not be downloaded. {e}"));
            }
            good |= v["status"] == "success";
            if let (Some(d), Some(t)) = (v["digest"].as_str(), v["total"].as_u64()) {
                parts.insert(d.into(), (v["completed"].as_u64().unwrap_or(0), t));
            }
            let (got, total) = parts.values().fold((0, 0), |a, p| (a.0 + p.0, a.1 + p.1));
            if !step(app, run, json!({"at": "load", "pct": (got * 100).checked_div(total).unwrap_or(0), "size": total})) {
                return Ok(());
            }
        }
    }
    if !good {
        return Err("The download did not finish. Start it again, and it goes on where it stopped.".into());
    }
    step(app, run, json!({"at": "load", "pct": 100, "wait": true}));
    use_small(app, model).await?;
    step(app, run, json!({"at": "ready", "pct": 100}));
    Ok(())
}

/// The installer must carry Ollama's own signature before it is run.
#[cfg(windows)]
fn signed_by_ollama(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let script = "$s = Get-AuthenticodeSignature -LiteralPath $env:NIJESHO_CHECK; \"$($s.Status)|$($s.SignerCertificate.Subject)\"";
    let out = std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", script]).env("NIJESHO_CHECK", path).creation_flags(0x0800_0000).output();
    let text = out.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    if text.starts_with("Valid|") && text.contains("Ollama") {
        return Ok(());
    }
    let _ = std::fs::remove_file(path);
    Err("The downloaded installer is not signed by Ollama, so it was not started. Install Ollama from ollama.com.".into())
}

#[cfg(not(windows))]
fn signed_by_ollama(_: &std::path::Path) -> Result<(), String> {
    Ok(())
}
