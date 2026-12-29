//! Claude Code beside a chat. It is Anthropic's own program, unchanged, in a terminal: the user installs it, signs in to it
//! and answers its questions there. Nijesho gives it a window and the chat's folder. It never sees the sign-in, sends
//! nothing to it by itself, and does not use it to answer in its own chats, because Anthropic does not allow that.
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::Arc;

use axum::Json;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use futures_util::{SinkExt, StreamExt};
use portable_pty::{CommandBuilder, PtySize, native_pty_system};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::web::{Answer, App};

type Shared = Arc<App>;

/// Where Claude Code is, in the places where its installers put it.
fn find() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("NIJESHO_TEST_CODE") {
        return Some(PathBuf::from(p)).filter(|p| p.is_file());
    }
    let var = |k: &str| std::env::var_os(k).map(PathBuf::from);
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    let mut places: Vec<PathBuf> = vec![];
    places.extend(var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|h| h.join(".local").join("bin")));
    if cfg!(windows) {
        places.extend(var("LOCALAPPDATA").map(|l| l.join("Microsoft").join("WinGet").join("Links")));
        places.extend(var("APPDATA").map(|a| a.join("npm")));
    }
    // The Claude chat app can have a "claude" of its own among the apps of the Windows store.
    places.extend(std::env::var_os("PATH").iter().flat_map(std::env::split_paths).filter(|p| p.is_absolute() && !p.ends_with("WindowsApps")));
    places.iter().flat_map(|p| names.iter().map(move |n| p.join(n))).find(|p| p.is_file())
}

#[derive(Deserialize)]
pub struct Which {
    chat: String,
    #[serde(default)]
    job: String, // "install", "again" (go on with the last talk in this folder), or empty
    #[serde(default)]
    cols: u16,
    #[serde(default)]
    rows: u16,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.clamp(20, 400), rows: rows.clamp(5, 200), pixel_width: 0, pixel_height: 0 }
}

pub async fn state(State(app): State<Shared>, Query(q): Query<Which>) -> Answer {
    let c = app.store.chat(&q.chat).ok_or("This chat no longer exists.")?;
    let folder = if app.is_bare(&c) { String::new() } else { app.of_chat(&q.chat)?.lock().unwrap().folder.to_string_lossy().into_owned() };
    Ok(Json(json!({"found": find().is_some(), "folder": folder, "again": c.code, "install": install().1})))
}

/// Anthropic's own way to install it: the program, its arguments, and the line that the user is shown before.
fn install() -> (Vec<String>, &'static str) {
    if cfg!(windows) {
        const LINE: &str = "irm https://claude.ai/install.ps1 | iex";
        let shell = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| r"C:\Windows".into()).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
        (vec![shell.to_string_lossy().into_owned(), "-NoProfile".into(), "-ExecutionPolicy".into(), "Bypass".into(), "-Command".into(), LINE.into()], LINE)
    } else {
        const LINE: &str = "curl -fsSL https://claude.ai/install.sh | bash";
        (vec!["bash".into(), "-c".into(), format!("set -o pipefail; {LINE}")], LINE)
    }
}

fn command(app: &App, q: &Which) -> Result<CommandBuilder, String> {
    let (line, folder) = if q.job == "install" {
        (install().0, crate::window::own_folder())
    } else {
        let program = find().ok_or("Claude Code is not on this PC yet.")?;
        let first = app.store.edit(&q.chat, |c| {
            // A chat that is only used for Claude Code gets a name, so that it stays in the list and keeps its folder.
            if c.is_new() && !c.named && c.title.is_empty() {
                (c.title, c.named) = ("Claude Code".into(), true);
            }
            !std::mem::replace(&mut c.code, true)
        })?;
        let folder = app.of_chat(&q.chat)?.lock().unwrap().folder.clone();
        let mut line = vec![program.to_string_lossy().into_owned()];
        if program.extension().is_some_and(|e| e.eq_ignore_ascii_case("cmd")) {
            line.splice(0..0, ["cmd.exe".to_string(), "/D".into(), "/C".into()]);
        }
        if q.job == "again" && !first {
            line.push("--continue".into());
        }
        (line, folder)
    };
    std::fs::create_dir_all(&folder).map_err(|_| "The folder for this chat could not be made in Documents, Nijesho.")?;
    let mut c = CommandBuilder::new(&line[0]);
    c.args(&line[1..]);
    c.cwd(folder);
    c.env("TERM", "xterm-256color");
    c.env("COLORTERM", "truecolor");
    Ok(c)
}

/// The terminal itself. The page sends keys as bytes and the size as text; it gets what the program shows as bytes.
pub async fn open(State(app): State<Shared>, Query(q): Query<Which>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let text = |h| headers.get(h).and_then(|v| v.to_str().ok()).unwrap_or("");
    if text(header::ORIGIN) != format!("http://{}", text(header::HOST)) {
        return StatusCode::FORBIDDEN.into_response(); // only the app's own page may type here
    }
    ws.on_upgrade(async move |mut socket| {
        if let Err(e) = serve(&app, &q, &mut socket).await {
            let _ = socket.send(Message::Text(json!({"trouble": e}).to_string().into())).await;
        }
        let _ = socket.close().await;
    })
}

async fn serve(app: &App, q: &Which, socket: &mut WebSocket) -> Result<(), String> {
    let line = tokio::task::block_in_place(|| command(app, q))?;
    let failed = |_| "Claude Code could not be started on this PC.".to_string();
    app.store.log("code", if q.job == "install" { "Started Anthropic's installer for Claude Code" } else { "Opened Claude Code" }, "You");
    app.tell(json!({"t": "chat", "chat": q.chat}));
    let pair = native_pty_system().openpty(size(q.cols, q.rows)).map_err(failed)?;
    let mut child = pair.slave.spawn_command(line).map_err(failed)?;
    drop(pair.slave);
    let mut kill = child.clone_killer();
    let mut from = pair.master.try_clone_reader().map_err(failed)?;
    let mut to = pair.master.take_writer().map_err(failed)?;
    // Reading, writing and waiting each block, so each has a thread. Small queues hold a fast program back.
    let (out, mut shown) = tokio::sync::mpsc::channel::<Vec<u8>>(64);
    std::thread::spawn(move || {
        let mut part = [0u8; 16384];
        while let Ok(n @ 1..) = from.read(&mut part) {
            if out.blocking_send(part[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    let (keys, mut typed) = tokio::sync::mpsc::channel::<Vec<u8>>(64);
    std::thread::spawn(move || while let Some(k) = typed.blocking_recv() { if to.write_all(&k).and_then(|()| to.flush()).is_err() { break; } });
    let (over, mut ended) = tokio::sync::oneshot::channel();
    std::thread::spawn(move || { let _ = over.send(child.wait().map_or(1, |s| s.exit_code())); });

    let (mut send, mut hear) = socket.split();
    let mut code = None;
    loop {
        tokio::select! {
            Some(d) = shown.recv() => if send.send(Message::Binary(d.into())).await.is_err() { break },
            r = &mut ended, if code.is_none() => {
                code = Some(r.unwrap_or(1));
                // The last words may still be on their way. On Windows the reader only stops when the terminal is closed.
                while let Ok(Some(d)) = tokio::time::timeout(std::time::Duration::from_millis(300), shown.recv()).await {
                    if send.send(Message::Binary(d.into())).await.is_err() { break }
                }
                break;
            }
            m = hear.next() => match m {
                Some(Ok(Message::Binary(k))) => if keys.send(k.to_vec()).await.is_err() { break },
                Some(Ok(Message::Text(t))) => {
                    let v: Value = serde_json::from_str(&t).unwrap_or_default();
                    let n = |i: usize| v["size"][i].as_u64().and_then(|n| u16::try_from(n).ok());
                    if let (Some(c), Some(r)) = (n(0), n(1)) {
                        let _ = pair.master.resize(size(c, r));
                    }
                }
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                _ => {}
            },
        }
    }
    if code.is_none() {
        let _ = kill.kill();
    }
    if let Some(code) = code {
        let _ = send.send(Message::Text(json!({"end": code}).to_string().into())).await;
    }
    drop(shown); // lets the reader stop, before the terminal is closed
    tokio::task::spawn_blocking(move || drop(pair.master)).await.ok();
    app.tell(json!({"t": "files", "chat": q.chat, "by": "code"}));
    Ok(())
}
