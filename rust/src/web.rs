//! The screen's server. It listens on this computer only, and answers only the window that the app opened.
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::sse::{Event as Sse, KeepAlive};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::{broadcast, oneshot};
use tokio_util::sync::CancellationToken;

use crate::agents::{self, Agents};
use crate::guard::Guard;
use crate::harness::{self, ATTACHED, RULES};
use crate::store::{Chat, Message, Store, Thread, now};
use crate::workspace::{Workspace, safe_path, to_text};
use crate::{browse, connect, history, office, shell, skills, window};

#[derive(RustEmbed)]
#[folder = "../web"]
#[exclude = "*__pycache__*"]
pub struct Web;

struct Running {
    cancel: CancellationToken,
    steer: Vec<Message>,
    live: Value,
}

pub struct App {
    pub store: Store,
    pub agents: Agents,
    spaces: Mutex<HashMap<String, Arc<Mutex<Workspace>>>>,
    jobs: Mutex<HashMap<String, Running>>, // by chat, or chat/thread
    replies: Mutex<HashMap<u64, oneshot::Sender<Value>>>,
    next: AtomicU64,
    events: broadcast::Sender<String>,
    sizes: Mutex<HashMap<String, f64>>, // how far the guess of tokens is off, for each AI
    pub logins: Mutex<HashMap<String, (String, Instant)>>,
    pub small: Mutex<Value>,
    pub voice: Mutex<Value>,
    pub ear: tokio::sync::Mutex<Option<crate::voice::Ear>>,
    pub plugins: crate::plugins::Plugins,
    pub updates: crate::update::Updates,
    pub google: crate::google::Google,
    pub used: Mutex<Instant>,
    pub quick: std::sync::atomic::AtomicBool, // the keys for quick ask work
    token: String,
    pub port: u16,
}

pub type Shared = Arc<App>;

pub fn random(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).expect("this computer gives no random numbers");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub struct Problem(StatusCode, String);

impl IntoResponse for Problem {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"detail": self.1}))).into_response()
    }
}

impl From<String> for Problem {
    fn from(text: String) -> Self {
        Problem(StatusCode::BAD_REQUEST, text)
    }
}

impl From<&str> for Problem {
    fn from(text: &str) -> Self {
        text.to_string().into()
    }
}

pub type Answer = Result<Json<Value>, Problem>;

fn key(chat: &str, thread: &str) -> String {
    if thread.is_empty() { chat.into() } else { format!("{chat}/{thread}") }
}

fn done() -> Answer {
    Ok(Json(json!({"ok": true})))
}

impl App {
    pub fn new(port: u16, token: String) -> Self {
        let store = Store::open(window::data_folder());
        history::tidy(store.root());
        App {
            agents: Agents::open(store.root()),
            store,
            spaces: Default::default(),
            jobs: Default::default(),
            replies: Default::default(),
            next: AtomicU64::new(1),
            events: broadcast::channel(2048).0,
            sizes: Default::default(),
            logins: Default::default(),
            small: Default::default(),
            voice: Default::default(),
            ear: Default::default(),
            plugins: Default::default(),
            updates: Default::default(),
            google: Default::default(),
            used: Mutex::new(Instant::now()),
            quick: Default::default(),
            token,
            port,
        }
    }

    pub fn working(&self) -> bool {
        !self.jobs.lock().unwrap().is_empty() || self.agents.any_open()
    }

    /// A job that runs, or an agent that is on, keeps the app going after its window is closed.
    pub fn stays(&self) -> bool {
        self.working() || self.store.on("background") && self.agents.any_on()
    }

    #[cfg(windows)]
    pub fn quick_ready(&self, ok: bool) {
        self.quick.store(ok, Ordering::Relaxed);
    }

    pub fn tell(&self, event: Value) {
        let _ = self.events.send(event.to_string());
    }

    pub fn expect_reply(&self) -> (u64, oneshot::Receiver<Value>) {
        let (tx, rx) = oneshot::channel();
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.replies.lock().unwrap().insert(id, tx);
        (id, rx)
    }

    /// The files of a folder. Agents without a folder work in Documents/Nijesho.
    pub fn workspace(&self, folder: &str) -> Result<Arc<Mutex<Workspace>>, String> {
        let path = if folder.is_empty() { window::own_folder() } else { folder.into() };
        if folder.is_empty() {
            std::fs::create_dir_all(&path).map_err(|_| "The folder Nijesho in your documents could not be made.")?;
        }
        let mut spaces = self.spaces.lock().unwrap();
        if let Some(ws) = spaces.get(folder) {
            if path.is_dir() {
                return Ok(ws.clone());
            }
            spaces.remove(folder);
        }
        let ws = Arc::new(Mutex::new(Workspace::open(&path).map_err(|_| format!("The folder {} cannot be opened. It may have been moved or renamed. Choose it again under Context.", path.display()))?));
        spaces.insert(folder.into(), ws.clone());
        Ok(ws)
    }

    pub fn of_chat(&self, chat: &str) -> Result<Arc<Mutex<Workspace>>, String> {
        let Some(c) = self.store.chat(chat) else { return Err("This chat no longer exists.".into()) };
        if !c.folder.is_empty() || !c.agent.is_empty() {
            return self.workspace(&c.folder);
        }
        if c.place.is_empty() && !c.is_new() {
            return self.shared(&c);
        }
        let place = if c.place.is_empty() {
            let name = self.free_place(&c.title);
            self.store.edit(chat, |c| { if c.place.is_empty() { c.place = name; } c.place.clone() })?
        } else {
            c.place
        };
        let path = window::own_folder().join(place);
        std::fs::create_dir_all(&path).map_err(|_| "The folder for this chat could not be made in Documents, Nijesho.")?;
        self.workspace(&path.to_string_lossy())
    }

    /// Nothing was saved for this chat, so it has no folder yet.
    pub fn is_bare(&self, c: &Chat) -> bool {
        c.folder.is_empty() && c.agent.is_empty() && if c.place.is_empty() { c.is_new() } else { !window::own_folder().join(&c.place).is_dir() }
    }

    /// A chat from before every chat had its own folder: its files stay where they are, and only they are listed.
    fn shared(&self, c: &Chat) -> Result<Arc<Mutex<Workspace>>, String> {
        let all = self.workspace("")?;
        let key = format!("chat {}", c.id);
        let mut spaces = self.spaces.lock().unwrap();
        if let Some(ws) = spaces.get(&key) {
            return Ok(ws.clone());
        }
        let mut ws = Workspace::open(&all.lock().unwrap().folder.clone())?;
        ws.list_only(|p| c.speaks_of(p));
        let ws = Arc::new(Mutex::new(ws));
        spaces.insert(key, ws.clone());
        Ok(ws)
    }

    /// A name for the folder of a new chat, such as "2026-12-29 Prices for paper".
    fn free_place(&self, words: &str) -> String {
        let name = format!("{} {}", chrono::Local::now().format("%Y-%m-%d"), clean_name(words));
        let own = window::own_folder();
        (1..).map(|n| if n == 1 { name.clone() } else { format!("{name} ({n})") }).find(|n| !own.join(n).exists() && !self.store.has_place(n)).unwrap_or_default()
    }

    /// The folder of a chat goes away again when nothing was saved in it.
    fn tidy_place(&self, chat: &str) {
        let busy = self.jobs.lock().unwrap().keys().any(|k| k == chat || k.starts_with(&format!("{chat}/")));
        if let Some(c) = self.store.chat(chat).filter(|c| !busy && !c.code && !c.place.is_empty()) {
            let _ = std::fs::remove_dir(window::own_folder().join(&c.place)); // only works on an empty folder
        }
    }

    pub fn set_live(&self, chat: &str, thread: &str, live: Value) {
        if let Some(j) = self.jobs.lock().unwrap().get_mut(&key(chat, thread)) {
            j.live = live.clone();
        }
        self.tell(json!({"t": "live", "chat": chat, "thread": thread, "live": live}));
    }

    pub fn has_steer(&self, chat: &str, thread: &str) -> bool {
        self.jobs.lock().unwrap().get(&key(chat, thread)).is_some_and(|j| !j.steer.is_empty())
    }

    pub fn take_steer(&self, chat: &str, thread: &str) -> Vec<Message> {
        self.jobs.lock().unwrap().get_mut(&key(chat, thread)).map(|j| std::mem::take(&mut j.steer)).unwrap_or_default()
    }

    pub fn size(&self, ai: &str) -> f64 {
        self.sizes.lock().unwrap().get(ai).copied().unwrap_or(1.0)
    }

    pub fn learn_size(&self, ai: &str, factor: f64) {
        self.sizes.lock().unwrap().insert(ai.into(), factor.clamp(0.4, 2.5));
    }

    fn stop(&self, key: &str) {
        if let Some(j) = self.jobs.lock().unwrap().get(key) {
            j.cancel.cancel();
        }
    }
}

/// Answer the newest message of a talk, and the ones that come in meanwhile.
pub async fn work(app: &Shared, chat: &str, thread: &str, cancel: CancellationToken) {
    let (k, live) = (key(chat, thread), json!({"steps": [], "text": "", "note": "Thinking", "at": now()}));
    loop {
        app.jobs.lock().unwrap().entry(k.clone()).or_insert_with(|| Running { cancel: cancel.clone(), steer: vec![], live: live.clone() });
        app.tell(json!({"t": "live", "chat": chat, "thread": thread, "live": live}));
        let job = tokio::spawn(harness::run(app.clone(), chat.into(), thread.into(), cancel.clone()));
        if job.await.is_err() {
            // A mistake in the app itself must not leave the chat waiting for ever.
            let more = json!({"error": "Something went wrong inside Nijesho. Please try again."});
            let _ = app.store.edit(chat, |c| c.talk(thread).map(|t| t.push(Message { more, ..Message::new("assistant", "") })));
        }
        let left = app.jobs.lock().unwrap().remove(&k).map(|j| j.steer).unwrap_or_default();
        let again = !left.is_empty() && !cancel.is_cancelled() && app.store.edit(chat, |c| c.talk(thread).map(|t| t.extend(left))).is_ok();
        if !again {
            app.tidy_place(chat);
        }
        app.tell(json!({"t": "end", "chat": chat, "thread": thread}));
        if !again {
            return;
        }
    }
}

/// Start the answer to the newest message, in the background.
fn begin(app: &Shared, chat: &str, thread: &str) {
    // The place is taken at once, so that a message that comes a moment later is a correction and not a second job.
    let cancel = CancellationToken::new();
    app.jobs.lock().unwrap().insert(key(chat, thread), Running { cancel: cancel.clone(), steer: vec![], live: json!({"steps": [], "text": "", "note": "Thinking", "at": now()}) });
    let (app, chat, thread) = (app.clone(), chat.to_string(), thread.to_string());
    tokio::spawn(async move {
        work(&app, &chat, &thread, cancel).await;
        if app.store.on("notify") {
            shell::send(shell::Ask::Attention);
        }
    });
}

pub fn router(app: Shared) -> Router {
    Router::new()
        .route("/api/start", get(start))
        .route("/api/events", get(events))
        .route("/api/chat", get(chat).post(change_chat))
        .route("/api/thread", post(change_thread))
        .route("/api/claude", get(crate::term::state))
        .route("/api/claude/open", get(crate::term::open))
        .route("/api/refer", post(crate::refer::route))
        .route("/api/send", post(send))
        .route("/api/version", post(version))
        .route("/api/stop", post(stop))
        .route("/api/reply", post(reply))
        .route("/api/search", get(search))
        .route("/api/settings", post(settings))
        .route("/api/folder", post(folder))
        .route("/api/files", get(files))
        .route("/api/text", get(text))
        .route("/api/raw", get(raw))
        .route("/api/paper", get(crate::papers::read).post(crate::papers::save))
        .route("/api/paper/versions", get(crate::papers::versions))
        .route("/api/paper/make", post(crate::papers::make))
        .route("/api/paper/ask", post(crate::papers::change))
        .route("/api/open", post(open))
        .route("/api/attach", post(attach))
        .route("/api/undo", post(undo))
        .route("/api/change", get(change))
        .route("/api/log", get(log))
        .route("/api/usage", get(usage).post(clear_usage))
        .route("/api/export", post(export))
        .route("/api/skill", get(skill).post(save_skill))
        .route("/api/ready", get(crate::ready::list))
        .route("/api/ready/add", post(crate::ready::add))
        .route("/api/plugins", get(crate::plugins::list))
        .route("/api/plugin", get(crate::plugins::one).post(crate::plugins::change))
        .route("/api/plugin/add", post(crate::plugins::add))
        .route("/api/plugin/own", post(crate::plugins::own))
        .route("/api/plugin/import", post(crate::plugins::import))
        .route("/api/plugin/claude", get(crate::plugins::claude))
        .route("/login/plugin", get(crate::plugins::back))
        .route("/api/update", post(crate::update::change))
        .route("/api/update/file", post(crate::update::file))
        .route("/api/skill/import", post(import_skill))
        .route("/api/rules", get(rules).post(save_rules))
        .route("/api/ai", get(connect::look).post(connect::add))
        .route("/api/ai/change", post(connect::change))
        .route("/api/ai/models", post(connect::models))
        .route("/api/ai/login", post(connect::login))
        .route("/login/openrouter", get(connect::back))
        .route("/api/guard", post(guard_look))
        .route("/api/page", post(web_page))
        .route("/api/draft", post(draft))
        .route("/api/agents", get(agents::list))
        .route("/api/agent", get(agents::read).post(agents::change))
        .route("/api/agent/files", get(agents::files))
        .route("/api/agent/draft", post(agents::make))
        .route("/api/agent/run", post(agents::start))
        .route("/api/run", get(agents::run).post(agents::act))
        .route("/api/front", post(front))
        .route("/api/web", post(browser))
        .route("/quick", get(|| page(Path("quick.html".into()))))
        .route("/api/pc", get(connect::pc))
        .route("/api/small", post(connect::small))
        .route("/api/google", post(crate::google::sign))
        .route("/login/google", get(crate::google::back))
        .route("/api/mail", get(crate::google::mail).post(crate::google::mark))
        .route("/api/mail/send", post(crate::google::send))
        .route("/api/mail/file", post(crate::google::file))
        .route("/api/mail/help", post(crate::google::help))
        .route("/api/calendar", get(crate::google::calendar).post(crate::google::event))
        .route("/api/models", get(crate::models::list).post(crate::models::change))
        .route("/api/old/text", post(crate::scan::old_text))
        .route("/api/old/word", post(crate::scan::old_word))
        .route("/api/old/page", post(crate::scan::page))
        .route("/api/voice", post(crate::voice::change))
        .route("/api/listen", post(crate::voice::listen))
        .route("/api/sound", post(crate::voice::sound))
        .route("/api/meeting", get(crate::voice::meetings).post(crate::voice::keep_meeting))
        .route("/api/meeting/notes", post(crate::voice::notes))
        .route("/", get(|| page(Path("index.html".into()))))
        .route("/{*path}", get(page))
        .layer(DefaultBodyLimit::max(150_000_000))
        .layer(middleware::from_fn_with_state(app.clone(), guard))
        .with_state(app)
}

/// Other websites and other people on this computer are kept out: the first by address checks, the second by a secret
/// that the app gives only to its own window.
async fn guard(State(app): State<Shared>, req: Request, next: Next) -> Response {
    if let Some(refused) = refuse(&app, &req) {
        return refused;
    }
    *app.used.lock().unwrap() = Instant::now();
    // Code that an AI wrote runs in this worker. It must not reach the rest of this server, or it could press "Allow" itself.
    let worker = (req.uri().path() == "/py/worker.js").then(|| format!("http://{}/py/", req.headers()[header::HOST].to_str().unwrap_or("")));
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    for (k, v) in [
        ("content-security-policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("cross-origin-resource-policy", "same-origin"),
    ] {
        h.insert(k, HeaderValue::from_static(v));
    }
    if let Some(v) = worker.and_then(|py| HeaderValue::from_str(&format!("default-src 'none'; script-src {py} 'wasm-unsafe-eval'; connect-src {py}")).ok()) {
        h.insert("content-security-policy", v);
    }
    h.entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
    res
}

fn refuse(app: &App, req: &Request) -> Option<Response> {
    let text = |h: header::HeaderName| req.headers().get(h).and_then(|v| v.to_str().ok()).unwrap_or("");
    let (host, origin, path) = (text(header::HOST), text(header::ORIGIN), req.uri().path());
    let mine = host == format!("localhost:{}", app.port) || host == format!("127.0.0.1:{}", app.port);
    if !mine || req.method() != Method::GET && !origin.is_empty() && origin != format!("http://{host}") {
        return Some(Problem(StatusCode::FORBIDDEN, "Not allowed.".into()).into_response());
    }
    if matches!(path, "/login/openrouter" | "/login/plugin" | "/login/google") {
        return None; // the user's own browser comes here after signing in. The page checks its own secret
    }
    let mark = format!("nijesho{}={}", app.port, app.token);
    if matches!(path, "/" | "/quick") && req.uri().query() == Some(&format!("k={}", app.token)) {
        let cookie = format!("{mark}; HttpOnly; SameSite=Strict; Path=/");
        return Some((StatusCode::SEE_OTHER, [(header::SET_COOKIE, cookie), (header::LOCATION, path.into())]).into_response());
    }
    if text(header::COOKIE).split(';').any(|c| c.trim() == mark) {
        return None;
    }
    Some(Problem(StatusCode::UNAUTHORIZED, "Open Nijesho Harness from its icon.".into()).into_response())
}

async fn page(Path(path): Path<String>) -> Response {
    let Some(file) = Web::get(&path) else { return StatusCode::NOT_FOUND.into_response() };
    let kind = match path.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript",
        "css" => "text/css",
        "wasm" => "application/wasm",
        "json" => "application/json",
        "png" => "image/png",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    };
    ([(header::CONTENT_TYPE, kind), (header::CACHE_CONTROL, "no-cache")], file.data).into_response()
}

async fn start(State(app): State<Shared>) -> Json<Value> {
    let live: serde_json::Map<String, Value> = app.jobs.lock().unwrap().iter().map(|(k, j)| (k.clone(), j.live.clone())).collect();
    Json(json!({"version": env!("CARGO_PKG_VERSION"), "windows": cfg!(windows), "window": shell::here(), "quick": app.quick.load(Ordering::Relaxed), "settings": app.store.settings(), "chats": app.store.list(), "live": live,
        "ai": connect::describe(&app), "skills": skill_list(&app), "agents": agents::describe(&app), "own": window::own_folder(), "small": *app.small.lock().unwrap(), "google": crate::google::describe(&app), "voice": crate::voice::state(&app), "plugins": crate::plugins::describe(&app), "news": crate::plugins::news(&app), "update": crate::update::describe(&app)}))
}

pub fn skill_list(app: &App) -> Value {
    let off = app.store.settings()["skillsOff"].clone();
    skills::list(app.store.root()).iter().map(|s| s.describe(off[&s.id] != json!(true))).chain(crate::plugins::skill_names(app.store.root())).collect()
}

async fn events(State(app): State<Shared>) -> impl IntoResponse {
    let rx = app.events.subscribe();
    let stream = futures_util::stream::unfold((rx, app), |(mut rx, app)| async move {
        let text = match rx.recv().await {
            Ok(t) => t,
            Err(broadcast::error::RecvError::Lagged(_)) => json!({"t": "again"}).to_string(), // the page was too slow, and loads everything anew
            Err(_) => return None,
        };
        *app.used.lock().unwrap() = Instant::now();
        Some((Ok::<_, std::convert::Infallible>(Sse::default().data(text)), (rx, app)))
    });
    axum::response::Sse::new(stream).keep_alive(KeepAlive::default())
}

#[derive(Deserialize)]
struct Id {
    id: String,
}

/// A chat for the screen: long tool results and the AI's own data stay here.
async fn chat(State(app): State<Shared>, Query(q): Query<Id>) -> Answer {
    let c = app.store.chat(&q.id).ok_or("This chat no longer exists.")?;
    let clean = |talk: &[Message]| -> Vec<Value> {
        talk.iter().map(|m| {
            let mut more = m.more.clone();
            if let Some(o) = more.as_object_mut() {
                for k in ["note", "told", "notes", "hint"] {
                    o.remove(k);
                }
                if let Some(v) = o.remove("versions") {
                    o.insert("versions".into(), json!(v.as_array().map_or(0, Vec::len)));
                }
            }
            json!({"role": m.role, "text": if m.role == "tool" { m.content.chars().take(4000).collect() } else { m.content.clone() }, "at": m.at, "more": more})
        }).collect()
    };
    let mut out = c.brief();
    out["messages"] = json!(clean(&c.messages));
    out["threads"] = c.threads.iter().map(|t| json!({"id": t.id, "name": t.name, "named": t.named, "from": t.from, "state": t.state, "messages": clean(&t.messages)})).collect();
    out["folderName"] = json!(PathBuf::from(&c.folder).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    Ok(Json(out))
}

/// Words that can be the name of a folder in Windows.
pub fn clean_name(words: &str) -> String {
    let clean: String = words.chars().map(|c| if c.is_control() || r#"<>:"/\|?*.~[]{}"#.contains(c) { ' ' } else { c }).collect();
    let mut short = String::new();
    for w in clean.split_whitespace() {
        if short.chars().count() + w.chars().count() > 40 {
            break;
        }
        short += if short.is_empty() { "" } else { " " };
        short += w;
    }
    if short.is_empty() { "Chat".into() } else { short }
}

pub fn known_folder(app: &App, folder: &str) -> bool {
    let path = std::path::Path::new(folder);
    let plain = !path.components().any(|c| c == std::path::Component::ParentDir);
    folder.is_empty() || plain && app.store.settings()["folders"].as_array().into_iter().flatten().filter_map(Value::as_str).any(|f| path.starts_with(f))
}

#[derive(Deserialize)]
struct ChatChange {
    /// The user asked for a new chat and gets this empty one again: it keeps nothing from before.
    #[serde(default)]
    fresh: bool,
    id: Option<String>,
    title: Option<String>,
    pin: Option<bool>,
    folder: Option<String>,
    ai: Option<String>,
    picks: Option<Value>,
    #[serde(default)]
    remove: bool,
}

/// The folder from the first setup opens in the first chat only. After that a new chat starts without any files.
fn first_folder(app: &App) -> String {
    let first = !app.store.list().iter().any(|c| c["empty"] == json!(false));
    if first { app.store.settings()["folder"].as_str().unwrap_or("").into() } else { String::new() }
}

async fn change_chat(State(app): State<Shared>, Json(b): Json<ChatChange>) -> Answer {
    let id = match b.id {
        Some(id) => id,
        None => {
            // A chat is only written to the disk when there is something in it.
            let id = format!("c{}{}", now(), random(2));
            app.store.add(Chat { id: id.clone(), title: String::new(), made: now(), used: now(), folder: first_folder(&app), ..Default::default() })?;
            id
        }
    };
    if b.remove {
        app.stop(&id);
        for t in app.store.chat(&id).map(|c| c.threads).unwrap_or_default() {
            app.stop(&key(&id, &t.id));
        }
        app.store.remove(&id)?;
        if crate::store::good_id(&id) {
            let _ = std::fs::remove_dir_all(app.store.root().join("attached").join(&id));
        }
        app.tell(json!({"t": "gone", "chat": id}));
        return done();
    }
    if b.folder.as_ref().is_some_and(|f| !known_folder(&app, f)) {
        return Err("Choose this folder first.".into());
    }
    let fresh = b.fresh && crate::store::good_id(&id) && app.store.chat(&id).is_some_and(|c| c.is_new() && c.agent.is_empty());
    let first = first_folder(&app);
    if fresh {
        let _ = std::fs::remove_dir_all(app.store.root().join("attached").join(&id)); // copies that no message uses
    }
    let brief = app.store.edit(&id, |c| {
        if fresh {
            (c.folder, c.place) = (first, String::new());
            c.refs.clear();
        }
        if let Some(t) = b.title.map(|t| t.trim().chars().take(80).collect::<String>()).filter(|t| !t.is_empty()) {
            (c.title, c.named) = (t, true);
        }
        c.pin = b.pin.unwrap_or(c.pin);
        c.folder = b.folder.unwrap_or(std::mem::take(&mut c.folder));
        c.ai = b.ai.unwrap_or(std::mem::take(&mut c.ai));
        c.picks = b.picks.unwrap_or(std::mem::take(&mut c.picks));
        c.brief()
    })?;
    app.tell(json!({"t": "chat", "chat": id}));
    Ok(Json(brief))
}

#[derive(Deserialize)]
struct ThreadChange {
    chat: String,
    id: Option<String>,
    name: Option<String>,
    from: Option<String>,
    state: Option<String>,
    /// Open the thread with this answer already in it, so that the AI knows what it is about.
    start: Option<usize>,
}

async fn change_thread(State(app): State<Shared>, Json(b): Json<ThreadChange>) -> Answer {
    let id = b.id.clone().unwrap_or_else(|| format!("t{}", random(4)));
    let new = b.id.is_none();
    app.store.edit(&b.chat, |c| {
        if new {
            let mut messages = vec![];
            if let Some(m) = b.start.and_then(|i| c.messages.get(i)) {
                messages.push(Message { more: json!({"hidden": true}), ..Message::new("user", format!("This thread belongs to this answer from the main chat:\n\n{}", m.content)) });
                messages.push(Message { more: json!({"hidden": true}), ..Message::new("assistant", "I have read it. What would you like to know?") });
            }
            c.threads.push(Thread { id: id.clone(), name: b.name.clone().unwrap_or_else(|| "New thread".into()), from: b.from.clone().unwrap_or_default(), messages, ..Default::default() });
            return;
        }
        if let Some(t) = c.threads.iter_mut().find(|t| t.id == id) {
            if let Some(n) = b.name.as_ref().map(|n| n.trim().chars().take(80).collect::<String>()).filter(|n| !n.is_empty()) {
                (t.name, t.named) = (n, true);
            }
            if let Some(s) = &b.state {
                t.state = s.clone();
            }
        }
        if b.state.as_deref() == Some("closed") {
            c.threads.retain(|t| t.id != id || t.messages.iter().any(Message::is_ask));
        }
    })?;
    app.tell(json!({"t": "chat", "chat": b.chat}));
    Ok(Json(json!({"id": id})))
}

#[derive(Deserialize)]
struct Ask {
    chat: String,
    #[serde(default)]
    thread: String,
    text: String,
    at: Option<usize>, // write this message anew, or try it again
    #[serde(default)]
    r#use: Vec<String>, // skills
    #[serde(default)]
    files: Vec<String>, // names of attached files
}

/// Put another version of a message, with everything after it, in the place of the one that is shown.
fn swap(talk: &mut Vec<Message>, at: usize, to: Option<usize>, new: Option<Message>) -> Result<(), String> {
    if !talk.get(at).is_some_and(Message::is_ask) {
        return Err("This message can no longer be changed.".into());
    }
    let mut tail = talk.split_off(at);
    let mut all = tail[0].more["versions"].take();
    let here = tail[0].more["version"].as_u64().unwrap_or(0) as usize;
    if let Some(o) = tail[0].more.as_object_mut() {
        o.remove("versions");
        o.remove("version");
    }
    if !all.is_array() {
        all = json!([null]);
    }
    let list = all.as_array_mut().unwrap();
    list[here] = json!(tail);
    let (mut next, slot): (Vec<Message>, usize) = match (to, new) {
        (Some(i), _) if i < list.len() => (serde_json::from_value(list[i].take()).map_err(|_| "This version cannot be read.")?, i),
        (_, Some(m)) => {
            list.push(Value::Null);
            (vec![m], list.len() - 1)
        }
        _ => {
            *talk = [std::mem::take(talk), tail].concat();
            return Err("There is no such version.".into());
        }
    };
    if !next[0].more.is_object() {
        next[0].more = json!({});
    }
    (next[0].more["versions"], next[0].more["version"]) = (all, json!(slot));
    talk.extend(next);
    Ok(())
}

async fn send(State(app): State<Shared>, Json(b): Json<Ask>) -> Answer {
    let text = b.text.trim().to_string();
    if text.is_empty() || text.len() > 400_000 {
        return Err(if text.is_empty() { "Write a message first." } else { "This message is too long. Save it as a file and attach that." }.into());
    }
    let mut m = Message::new("user", text.clone());
    if !b.r#use.is_empty() || !b.files.is_empty() {
        let names: Vec<String> = b.r#use.iter().filter_map(|id| skills::get(app.store.root(), id)).map(|s| s.name).collect();
        m.more = json!({"use": b.r#use, "useNames": names, "files": b.files});
    }
    let k = key(&b.chat, &b.thread);
    if let Some(j) = app.jobs.lock().unwrap().get_mut(&k) {
        if b.at.is_some() {
            return Err("Stop the running job first.".into());
        }
        m.more = json!({"steer": true, "use": b.r#use, "files": b.files});
        j.steer.push(m);
        app.tell(json!({"t": "steer", "chat": b.chat, "thread": b.thread, "text": text}));
        return done();
    }
    let kept = remember(&text).filter(|_| app.store.on("memory"));
    let place = app.free_place(text.lines().next().unwrap_or(""));
    let first = app.store.edit(&b.chat, |c| -> Result<(), String> {
        c.used = now();
        if c.is_new() && c.place.is_empty() {
            c.place = place;
        }
        if c.title.is_empty() && b.thread.is_empty() {
            c.title = text.lines().next().unwrap_or("").chars().take(40).collect();
        }
        if !b.thread.is_empty() && let Some(t) = c.threads.iter_mut().find(|t| t.id == b.thread) {
            if t.name == "New thread" && !t.named {
                t.name = text.lines().next().unwrap_or("").chars().take(40).collect();
            }
        }
        let talk = c.talk(&b.thread).ok_or("This thread no longer exists.")?;
        match b.at {
            Some(at) => swap(talk, at, None, Some(m))?,
            None => talk.push(m),
        }
        Ok(())
    })?;
    first?;
    if let Some(fact) = kept {
        let answer = match add_fact(&app, &fact, "From a chat") {
            Ok(()) => format!("I will remember: {fact}"),
            Err(e) => e,
        };
        app.store.edit(&b.chat, |c| c.talk(&b.thread).map(|t| t.push(Message { more: json!({"by": "Saved in Memory. No AI was used", "memory": true}), ..Message::new("assistant", answer) })))?;
        app.tell(json!({"t": "end", "chat": b.chat, "thread": b.thread}));
        return done();
    }
    begin(&app, &b.chat, &b.thread);
    done()
}

fn remember(text: &str) -> Option<String> {
    static ASK: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?is)^(?:please )?remember(?: that)?[ :,]+(.{3,300})$|^মনে (?:রেখো|রাখো|রাখবে|রাখবেন|রাখুন)[ :,]*(?:যে )?(.{3,300})$").unwrap());
    let c = ASK.captures(text.trim())?;
    let fact = c.get(1).or(c.get(2))?.as_str().trim().trim_end_matches(['.', '।']).to_string();
    (!fact.contains(['\n', '?'])).then_some(fact)
}

/// Things that must not lie around in a file of facts, and must not go to an AI with every message.
fn add_fact(app: &App, fact: &str, from: &str) -> Result<(), String> {
    static SECRET: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)password|passcode|\bpin\b|\botp\b|secret key|api key|পাসওয়ার্ড|পিন নম্বর|(?:[\d০-৯][ -]?){9,}").unwrap());
    if SECRET.is_match(fact) {
        return Err("I did not save this. Passwords, phone numbers and account numbers are never remembered.".into());
    }
    let mut facts = app.store.settings()["facts"].as_array().cloned().unwrap_or_default();
    if facts.len() >= 100 {
        return Err("Memory is full. Forget something first, under Memory.".into());
    }
    facts.insert(0, json!({"id": random(4), "text": fact, "from": from, "at": now()}));
    app.store.change_settings(&json!({"facts": facts}))?;
    app.tell(json!({"t": "settings", "settings": app.store.settings()}));
    Ok(())
}

#[derive(Deserialize)]
struct Turn {
    chat: String,
    #[serde(default)]
    thread: String,
    at: usize,
    to: usize,
}

async fn version(State(app): State<Shared>, Json(b): Json<Turn>) -> Answer {
    if app.jobs.lock().unwrap().contains_key(&key(&b.chat, &b.thread)) {
        return Err("Stop the running job first.".into());
    }
    app.store.edit(&b.chat, |c| swap(c.talk(&b.thread).ok_or("This thread no longer exists.")?, b.at, Some(b.to), None))??;
    app.tell(json!({"t": "chat", "chat": b.chat}));
    done()
}

#[derive(Deserialize)]
struct Which {
    chat: String,
    #[serde(default)]
    thread: String,
    #[serde(default)]
    path: String,
}

async fn stop(State(app): State<Shared>, Json(b): Json<Which>) -> StatusCode {
    let k = key(&b.chat, &b.thread);
    if let Some(j) = app.jobs.lock().unwrap().get_mut(&k) {
        j.steer.clear();
    }
    app.stop(&k);
    StatusCode::NO_CONTENT
}

#[derive(Deserialize)]
struct Reply {
    id: u64,
    value: Value,
}

async fn reply(State(app): State<Shared>, Json(body): Json<Reply>) -> StatusCode {
    let waiting = app.replies.lock().unwrap().remove(&body.id);
    match waiting.map(|tx| tx.send(body.value)) {
        Some(Ok(())) => StatusCode::NO_CONTENT,
        _ => StatusCode::GONE,
    }
}

#[derive(Deserialize)]
struct Words {
    q: String,
}

async fn search(State(app): State<Shared>, Query(q): Query<Words>) -> Json<Value> {
    Json(json!(tokio::task::block_in_place(|| app.store.search(&q.q))))
}

async fn settings(State(app): State<Shared>, Json(b): Json<Value>) -> Answer {
    // Folders come only from the system's own window.
    const MAY: [&str; 17] = ["picks", "tell", "noAgent", "demoOff", "profile", "off", "mode", "lang", "setup", "facts", "hide", "skillsOff", "learned", "learnOff", "widths", "updateAuto", "noOffer"];
    let Value::Object(o) = &b else { return Err("That is not a setting.".into()) };
    if let Some(bad) = o.keys().find(|k| !MAY.contains(&k.as_str())) {
        return Err(format!("There is no setting {bad}.").into());
    }
    app.store.change_settings(&b)?;
    if !b["off"]["background"].is_null() {
        window::with_windows(app.agents.any_on() && app.store.on("background"));
    }
    Ok(Json(app.store.settings()))
}

#[derive(Deserialize)]
struct FolderAsk {
    chat: Option<String>,
    #[serde(default)]
    agent: bool, // for an agent: the page puts it there itself
}

/// The folder always comes from a window of the system, never from the page.
async fn folder(State(app): State<Shared>, Json(b): Json<FolderAsk>) -> Answer {
    let picked: Option<PathBuf> = tokio::task::spawn_blocking(window::pick_folder).await.unwrap_or(Err("The window to choose a folder could not be opened.".into()))?;
    let Some(path) = picked else { return Ok(Json(json!({"cancelled": true}))) };
    let ws = tokio::task::block_in_place(|| Workspace::open(&path))?;
    let full = ws.folder.to_string_lossy().trim_start_matches(r"\\?\").to_string();
    let mut list = app.store.settings()["folders"].as_array().cloned().unwrap_or_default();
    list.retain(|f| *f != full);
    list.insert(0, json!(full));
    list.truncate(12);
    let mut change = json!({"folders": list});
    if b.chat.is_none() && !b.agent {
        change["folder"] = json!(full); // chosen in the first setup: the first chat starts there
    }
    app.store.change_settings(&change)?;
    app.store.log("folder", &format!("Opened the folder {full}"), "You");
    if let Some(chat) = &b.chat {
        app.store.edit(chat, |c| c.folder = full.clone())?;
        app.tell(json!({"t": "chat", "chat": chat}));
    }
    app.tell(json!({"t": "settings", "settings": app.store.settings()}));
    Ok(Json(json!({"folder": full, "name": ws.name})))
}

async fn files(State(app): State<Shared>, Query(q): Query<Which>) -> Answer {
    // Looking at a new chat makes no folder.
    if app.store.chat(&q.chat).is_some_and(|c| app.is_bare(&c)) {
        return Ok(Json(json!({"name": "", "left": 0, "files": []})));
    }
    let ws = app.of_chat(&q.chat)?;
    Ok(Json(tokio::task::block_in_place(|| { let mut w = ws.lock().unwrap(); w.refresh(); w.describe() })))
}

/// One file of a chat, from its folder or from what the user attached.
fn one(app: &App, q: &Which) -> Result<Vec<u8>, String> {
    if let Some(p) = q.path.strip_prefix(ATTACHED) && crate::store::good_id(&q.chat) {
        return std::fs::read(app.store.root().join("attached").join(&q.chat).join(safe_path(p)?)).map_err(|_| "This file is no longer here.".into());
    }
    app.of_chat(&q.chat)?.lock().unwrap().read(&q.path)
}

async fn text(State(app): State<Shared>, Query(q): Query<Which>) -> Answer {
    let text = tokio::task::block_in_place(|| to_text(&q.path, &one(&app, &q)?))?;
    Ok(Json(json!({"text": text})))
}

async fn raw(State(app): State<Shared>, Query(q): Query<Which>) -> Result<Response, Problem> {
    let data = tokio::task::block_in_place(|| one(&app, &q))?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream"), (header::CONTENT_DISPOSITION, "attachment")], data).into_response())
}

/// Open a document in its own program. Files that would run as a program are only shown in their folder.
async fn open(State(app): State<Shared>, Json(q): Json<Which>) -> Answer {
    let ws = app.of_chat(&q.chat)?;
    let (folder, path) = { let mut w = ws.lock().unwrap(); w.refresh(); (w.folder.clone(), if q.path.is_empty() { None } else { Some(w.find(&q.path)?) }) };
    let safe = path.as_deref().is_some_and(|p| ["docx", "xlsx", "pptx", "pdf", "txt", "md", "csv"].iter().any(|e| p.to_lowercase().ends_with(&format!(".{e}"))));
    window::show(&path.map_or(folder.clone(), |p| folder.join(p)), safe)?;
    done()
}

#[derive(Deserialize)]
struct Named {
    chat: String,
    name: String,
}

async fn attach(State(app): State<Shared>, Query(q): Query<Named>, body: Bytes) -> Answer {
    app.store.chat(&q.chat).ok_or("This chat no longer exists.")?;
    let name = q.name.rsplit(['/', '\\']).next().unwrap_or("").replace([':', '*', '?', '"', '<', '>', '|'], "_");
    let mut name = safe_path(&name)?;
    if !crate::workspace::known(&name) {
        return Err(format!("{name} is a kind of file that Nijesho cannot read yet.").into());
    }
    let dir = app.store.root().join("attached").join(&q.chat);
    let (stem, end) = name.rsplit_once('.').map(|(a, b)| (a.to_string(), b.to_string())).unwrap_or((name.clone(), String::new()));
    let mut n = 2;
    while dir.join(&name).exists() && std::fs::read(dir.join(&name)).ok().as_deref() != Some(&body[..]) {
        name = format!("{stem} ({n}).{end}");
        n += 1;
    }
    crate::store::write_private(&dir.join(&name), &body).map_err(|_| "The file could not be attached. The disk may be full.")?;
    Ok(Json(json!({"name": name})))
}

#[derive(Deserialize)]
struct JobAsk {
    job: String,
    #[serde(default)]
    force: bool,
    #[serde(default)]
    path: String,
}

async fn undo(State(app): State<Shared>, Json(b): Json<JobAsk>) -> Answer {
    let j = history::load(app.store.root(), &b.job)?;
    let own = window::own_folder().canonicalize().unwrap_or_default();
    let folder = j.folder.trim_start_matches(r"\\?\").to_string();
    let ws = app.workspace(if own.to_string_lossy() == j.folder { "" } else { &folder })?;
    let other = tokio::task::block_in_place(|| { let mut w = ws.lock().unwrap(); w.refresh(); history::flip(app.store.root(), &b.job, &mut w, b.force) })?;
    if !other.is_empty() {
        return Ok(Json(json!({"other": other})));
    }
    let names = j.files.iter().map(|c| c.path.as_str()).collect::<Vec<_>>().join(", ");
    app.store.log("file", &format!("{} the changes in {names}", if j.undone { "Brought back" } else { "Undid" }), "You");
    Ok(Json(json!({"undone": !j.undone})))
}

async fn change(State(app): State<Shared>, Query(q): Query<JobAsk>) -> Answer {
    if q.path.is_empty() {
        return Ok(Json(json!({"undone": history::load(app.store.root(), &q.job)?.undone})));
    }
    let (old, new) = history::versions(app.store.root(), &q.job, &q.path)?;
    let read = |d: &[u8]| tokio::task::block_in_place(|| to_text(&q.path, d)).unwrap_or_default();
    Ok(Json(json!({"before": old.map(|d| read(&d)), "after": read(&new)})))
}

async fn log(State(app): State<Shared>) -> Json<Value> {
    Json(json!(app.store.read_log().into_iter().take(3000).collect::<Vec<_>>()))
}

async fn usage(State(app): State<Shared>) -> Json<Value> {
    Json(json!(app.store.usage()))
}

async fn clear_usage(State(app): State<Shared>) -> StatusCode {
    app.store.clear_usage();
    StatusCode::NO_CONTENT
}

/// The activity log or the statistics as an Excel file in the app's own folder.
async fn export(State(app): State<Shared>, Json(b): Json<Words>) -> Answer {
    let local = |v: &Value| chrono::DateTime::from_timestamp_millis(v["at"].as_i64().unwrap_or(0)).map(|t| t.with_timezone(&chrono::Local).format("%Y-%m-%d %H:%M").to_string()).unwrap_or_default();
    let mut out = csv::Writer::from_writer(vec![]);
    let t = |v: &Value| v.as_str().map_or_else(|| if v.is_null() { String::new() } else { v.to_string() }, Into::into);
    let mut row = |r: Vec<String>| out.write_record(r).map_err(|e| e.to_string());
    if b.q == "log" {
        row(["When", "Who", "Kind", "What happened", "Allowed by"].map(Into::into).into())?;
        for l in app.store.read_log() {
            row(vec![local(&l), t(&l["who"]), t(&l["kind"]), t(&l["what"]), t(&l["ok"])])?;
        }
    } else {
        row(["When", "AI", "Seconds", "Words read (tokens)", "Words written (tokens)", "Tools used", "Files changed"].map(Into::into).into())?;
        for l in app.store.usage() {
            row(vec![local(&l), t(&l["ai"]), t(&l["secs"]), t(&l["read"]), t(&l["wrote"]), t(&l["tools"]), t(&l["files"])])?;
        }
    }
    let text = String::from_utf8(out.into_inner().map_err(|e| e.to_string())?).unwrap_or_default();
    let name = format!("nijesho-{}-{}.xlsx", if b.q == "log" { "activity" } else { "statistics" }, chrono::Local::now().format("%Y-%m-%d"));
    let ws = app.workspace("")?;
    ws.lock().unwrap().write(&name, &office::make_xlsx(&text)?)?;
    let _ = window::show(&window::own_folder().join(&name), true);
    Ok(Json(json!({"name": name})))
}

async fn skill(State(app): State<Shared>, Query(q): Query<Id>) -> Answer {
    let s = skills::get(app.store.root(), &q.id).ok_or("This skill no longer exists.")?;
    Ok(Json(json!({"id": s.id, "name": s.name, "about": s.about, "body": s.body})))
}

#[derive(Deserialize)]
struct SkillChange {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    about: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    remove: bool,
}

async fn save_skill(State(app): State<Shared>, Json(b): Json<SkillChange>) -> Answer {
    if b.id.contains("--") {
        return Err("This skill belongs to a plugin. Turn the plugin off or remove it under Plugins.".into());
    }
    if b.remove {
        let s = skills::get(app.store.root(), &b.id).ok_or("This skill no longer exists.")?;
        std::fs::remove_dir_all(&s.folder).map_err(|_| "The skill could not be deleted.")?;
        app.store.log("skill", &format!("Deleted the skill {}", s.name), "You");
    } else {
        skills::save(app.store.root(), &b.id, &b.name, &b.about, &b.body)?;
        app.store.log("skill", &format!("Saved the skill {}", b.name), "You");
    }
    Ok(Json(skill_list(&app)))
}

async fn import_skill(State(app): State<Shared>, Query(q): Query<Words>, body: Bytes) -> Answer {
    let made = tokio::task::block_in_place(|| skills::import(app.store.root(), &q.q, &body))?;
    app.store.log("skill", &format!("Imported from {}: {}", q.q, made.join(", ")), "You");
    Ok(Json(json!({"made": made, "skills": skill_list(&app)})))
}

fn all_folders(app: &App) -> Vec<String> {
    let known = app.store.settings()["folders"].as_array().cloned().unwrap_or_default();
    std::iter::once(String::new()).chain(known.iter().filter_map(|f| f.as_str().map(Into::into))).collect()
}

/// The rules in every folder that was opened before.
async fn rules(State(app): State<Shared>) -> Json<Value> {
    let mut out = Vec::new();
    let mut names = Vec::new();
    for folder in all_folders(&app) {
        let Ok(ws) = app.workspace(&folder) else { continue };
        let mut w = ws.lock().unwrap();
        w.refresh();
        let name = w.name.clone();
        names.push(json!({"folder": folder, "name": name}));
        for path in w.paths().into_iter().filter(|p| p.rsplit('/').next() == Some(RULES)) {
            let text = w.text(&path).unwrap_or_default();
            let sub = path.strip_suffix(RULES).unwrap_or("").trim_end_matches('/');
            out.push(json!({"folder": folder, "sub": sub, "name": if sub.is_empty() { name.clone() } else { format!("{name}/{sub}") }, "on": !text.starts_with("(off)"), "text": text.trim_start_matches("(off)").trim()}));
        }
    }
    Json(json!({"rules": out, "folders": names}))
}

#[derive(Deserialize)]
struct RuleChange {
    folder: String,
    #[serde(default)]
    sub: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    off: bool,
    #[serde(default)]
    remove: bool,
}

async fn save_rules(State(app): State<Shared>, Json(b): Json<RuleChange>) -> Answer {
    if !known_folder(&app, &b.folder) {
        return Err("Choose this folder first.".into());
    }
    let ws = app.workspace(&b.folder)?;
    let mut w = ws.lock().unwrap();
    let path = if b.sub.trim_matches('/').is_empty() { RULES.to_string() } else { format!("{}/{RULES}", b.sub.trim_matches('/')) };
    if b.remove {
        w.remove(&path)?;
    } else {
        let text = b.text.trim().chars().take(8000).collect::<String>();
        w.write(&path, format!("{}{text}\n", if b.off { "(off)\n" } else { "" }).as_bytes())?;
    }
    done()
}

/// What an online AI would get to see of this text.
async fn guard_look(State(app): State<Shared>, Json(b): Json<Words>) -> Json<Value> {
    let mut g = Guard::new(&app.store.settings()["hide"]);
    let text = g.hide(&b.q);
    Json(json!({"text": text, "hidden": g.found()}))
}

/// Open a web page in the user's own browser, after a click.
async fn web_page(Json(b): Json<Words>) -> Answer {
    let address = match b.q.as_str() {
        "key:claude" => "https://platform.claude.com/settings/keys",
        "key:chatgpt" => "https://platform.openai.com/api-keys",
        "key:google" => "https://aistudio.google.com/apikey",
        "key:router" => "https://openrouter.ai/settings/keys",
        other => other,
    };
    let good = address.parse::<axum::http::Uri>().is_ok_and(|u| matches!(u.scheme_str(), Some("https" | "http")) && u.host().is_some());
    if !good || address.contains(['"', '\'', ' ', '<', '>', '^', '|', '\\', '\n']) {
        return Err("This is not the address of a web page.".into());
    }
    window::browse(address);
    done()
}

#[derive(Deserialize)]
struct Front {
    chat: Option<String>,
    quick: Option<bool>,
    whole: Option<bool>,
}

/// Bring the window to the front, let it fill the screen, or show or hide the quick ask box.
async fn front(State(app): State<Shared>, Json(b): Json<Front>) -> Json<Value> {
    match (b.quick, b.whole) {
        (Some(open), _) => shell::send(shell::Ask::Quick(open)),
        (_, Some(on)) => shell::send(shell::Ask::Whole(on)),
        _ => shell::send(shell::Ask::Front),
    }
    if let Some(chat) = b.chat {
        app.tell(json!({"t": "show", "chat": chat}));
    }
    Json(json!({"window": shell::here()}))
}

#[derive(Deserialize)]
struct Browse {
    id: String,
    act: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    at: [f64; 4],
}

/// The web browser beside a chat.
async fn browser(State(app): State<Shared>, Json(b): Json<Browse>) -> Answer {
    use shell::Act;
    let act = match b.act.as_str() {
        "go" => {
            let url = browse::address(&b.url).ok_or("This is not the address of a web page.")?;
            if !shell::allowed(&url, app.port) {
                return Err("This address can't be opened here.".into());
            }
            Act::Go(url)
        }
        "place" => Act::Place { x: b.at[0], y: b.at[1], w: b.at[2], h: b.at[3] },
        "hide" => Act::Hide,
        "back" => Act::Back,
        "forward" => Act::Forward,
        "reload" => Act::Reload,
        "close" => Act::Close,
        _ => return Err("Unknown.".into()),
    };
    if !shell::here() {
        return Err("The web browser needs the app's own window, which could not be opened on this PC.".into());
    }
    shell::web(&b.id, act);
    done()
}

#[derive(Deserialize)]
struct Draft {
    #[serde(default)]
    idea: String,
    #[serde(default)]
    chat: String,
    #[serde(default)]
    thread: String,
    at: Option<usize>,
}

/// Let the AI fill in the form for a new skill, from one sentence or from an answer in a chat.
async fn draft(State(app): State<Shared>, Json(b): Json<Draft>) -> Answer {
    let mut about = b.idea.trim().to_string();
    let mut chat = app.store.chat(&b.chat).unwrap_or_default();
    if let (Some(at), Some(talk)) = (b.at, chat.talk(&b.thread)) {
        let from = talk[..=at.min(talk.len().saturating_sub(1))].iter().rposition(Message::is_ask).unwrap_or(0);
        for m in talk.iter().skip(from).take(at.saturating_sub(from) + 1).filter(|m| !m.content.trim().is_empty() && m.role != "tool") {
            about += &format!("\n\n{}: {}", if m.role == "user" { "Request" } else { "Answer" }, m.content.chars().take(3000).collect::<String>());
        }
    }
    if about.is_empty() {
        return Err("Describe the job first.".into());
    }
    let form = harness::one_answer(&app, &chat, "You write skills: short instructions that an AI assistant follows each time it does one kind of job. Keep what is general, and leave out names, dates and numbers that belong to one case only.",
        &format!("Write a skill for this job. Use the language of the job. Reply with exactly this form and nothing else:\nNAME: 2 to 5 words\nABOUT: one sentence that says when to use it\nSTEPS:\n1. …\n\nThe job:\n{about}")).await?;
    let part = |a: &str, b: &str| form.split_once(a).map(|(_, r)| r.split(b).next().unwrap_or(r).trim().trim_matches('*').trim().to_string()).unwrap_or_default();
    let (name, about, body) = (part("NAME:", "\n"), part("ABOUT:", "\n"), part("STEPS:", "\u{0}"));
    if name.is_empty() || body.is_empty() {
        return Err("The AI did not fill in the form. Try again, or write it yourself.".into());
    }
    Ok(Json(json!({"name": name, "about": about, "body": body})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_of_a_message() {
        let mut talk = vec![Message::new("user", "a"), Message::new("assistant", "1"), Message::new("user", "b"), Message::new("assistant", "2")];
        swap(&mut talk, 0, None, Some(Message::new("user", "a2"))).unwrap();
        talk.push(Message::new("assistant", "3"));
        assert_eq!(talk.len(), 2);
        swap(&mut talk, 0, Some(0), None).unwrap();
        assert_eq!(talk.iter().map(|m| m.content.as_str()).collect::<Vec<_>>(), ["a", "1", "b", "2"]);
        swap(&mut talk, 0, Some(1), None).unwrap();
        assert_eq!(talk.iter().map(|m| m.content.as_str()).collect::<Vec<_>>(), ["a2", "3"]);
        assert!(swap(&mut talk, 0, Some(9), None).is_err() && talk.len() == 2);
        assert!(swap(&mut talk, 1, Some(0), None).is_err());
    }

    #[test]
    fn what_to_remember() {
        assert_eq!(remember("Remember that our year starts in July.").unwrap(), "our year starts in July");
        assert_eq!(remember("মনে রেখো যে অফিস শুক্রবার বন্ধ।").unwrap(), "অফিস শুক্রবার বন্ধ");
        assert!(remember("Do you remember what I said?").is_none() && remember("Remember when we met?").is_none());
    }
}
