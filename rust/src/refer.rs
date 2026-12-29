//! A chat starts without anything from other chats. When the user points to an older chat, copies of its files and what was
//! said in it come in, under attached/<name>/. The older chat itself is never changed from here.
use std::path::Path;
use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::store::{Chat, good_id, write_private};
use crate::web::{Answer, App, clean_name};

const MOST: usize = 200; // files from one chat
const SIZE: u64 = 100_000_000; // and all of them together

type Shared = Arc<App>;

/// The files of an older chat, as (name in the copy, the file itself, the name in that chat when it can be opened there).
fn files(app: &App, old: &Chat) -> Vec<(String, std::path::PathBuf, String)> {
    let mut out = vec![];
    if !app.is_bare(old) && let Ok(ws) = app.of_chat(&old.id) {
        let mut ws = ws.lock().unwrap();
        ws.refresh();
        // From a folder that the user chose only what the chat was about, not the whole folder.
        out.extend(ws.paths().into_iter().filter(|p| old.folder.is_empty() || old.speaks_of(p)).map(|p| (p.clone(), ws.folder.join(&p), p)));
    }
    // What was attached there, but not what came from yet another chat.
    for e in std::fs::read_dir(app.store.root().join("attached").join(&old.id)).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if e.file_type().is_ok_and(|t| t.is_file()) && !out.iter().any(|(n, ..)| *n == name) {
            out.push((name, e.path(), String::new()));
        }
    }
    let mut room = SIZE;
    out.retain(|(_, p, _)| { let n = p.metadata().map_or(u64::MAX, |m| m.len()); let fits = n <= room; if fits { room -= n; } fits });
    out.truncate(MOST);
    out
}

fn said(old: &Chat) -> String {
    let mut out = String::new();
    for (name, talk) in std::iter::once((old.title.as_str(), &old.messages)).chain(old.threads.iter().map(|t| (t.name.as_str(), &t.messages))) {
        out += &format!("# {name}\n\n");
        for m in talk.iter().filter(|m| m.more["hidden"] != json!(true) && !m.content.trim().is_empty() && (m.is_ask() || m.role == "assistant")) {
            out += &format!("{}: {}\n\n", if m.role == "user" { "User" } else { "Nijesho" }, m.content.trim());
        }
    }
    out
}

/// Bring the copies up to date.
fn copy(app: &App, chat: &str, name: &str, old: &Chat) -> Result<Vec<Value>, String> {
    let dir = app.store.root().join("attached").join(chat).join(name);
    let list = files(app, old);
    let same = |a: &Path, b: &Path| -> Option<bool> { let (a, b) = (a.metadata().ok()?, b.metadata().ok()?); Some(a.len() == b.len() && a.modified().ok()? <= b.modified().ok()?) };
    for (n, from, _) in &list {
        let to = dir.join(n);
        if same(from, &to) != Some(true) {
            let data = std::fs::read(from).map_err(|_| format!("{n} could not be read. It may be open in another program."))?;
            write_private(&to, &data).map_err(|_| "The files could not be brought in. The disk may be full.")?;
        }
    }
    write_private(&dir.join("Chat.md"), said(old).as_bytes()).map_err(|_| "The chat could not be brought in. The disk may be full.")?;
    Ok(list.into_iter().map(|(n, _, there)| json!({"name": n, "path": there})).collect())
}

pub fn bring(app: &App, chat: &str, old: &str) -> Result<Value, String> {
    let now = app.store.chat(chat).ok_or("This chat no longer exists.")?;
    let from = app.store.chat(old).filter(|c| c.agent.is_empty() && !c.is_new() && c.id != chat).ok_or("This older chat no longer exists.")?;
    let known = now.refs.iter().find(|r| r["id"] == old).and_then(|r| r["name"].as_str());
    let name = match known {
        Some(n) => n.to_string(),
        None => {
            let base = clean_name(&from.title);
            (1..).map(|n| if n == 1 { base.clone() } else { format!("{base} ({n})") }).find(|n| !now.refs.iter().any(|r| r["name"].as_str().is_some_and(|x| x.to_lowercase() == n.to_lowercase())) && !app.store.root().join("attached").join(chat).join(n).exists()).unwrap_or_default()
        }
    };
    let files = copy(app, chat, &name, &from)?;
    let new = json!({"id": old, "name": name, "title": from.title, "files": files});
    app.store.edit(chat, |c| { c.refs.retain(|r| r["id"] != old); c.refs.push(new.clone()); })?;
    Ok(new)
}

/// Before each answer: what was changed in the older chat meanwhile counts. If that chat is gone, the copies stay.
pub fn renew(app: &App, chat: &Chat) {
    for r in &chat.refs {
        if let (Some(name), Some(old)) = (r["name"].as_str(), r["id"].as_str().and_then(|id| app.store.chat(id))) {
            let _ = copy(app, &chat.id, name, &old);
        }
    }
}

/// For the AI: which files belong to which older chat.
pub fn note(refs: &[Value]) -> String {
    refs.iter().map(|r| format!("\nThe user pointed to their older chat \"{}\". Its files are copies under attached/{}/, and Chat.md there is what was said.", r["title"].as_str().unwrap_or(""), r["name"].as_str().unwrap_or(""))).collect()
}

#[derive(Deserialize)]
pub struct Refer {
    chat: String,
    old: String,
    #[serde(default)]
    remove: bool,
}

pub async fn route(State(app): State<Shared>, Json(b): Json<Refer>) -> Answer {
    if !good_id(&b.chat) || !good_id(&b.old) {
        return Err("This chat no longer exists.".into());
    }
    let out = tokio::task::block_in_place(|| -> Result<Value, String> {
        if !b.remove {
            return bring(&app, &b.chat, &b.old);
        }
        let gone = app.store.edit(&b.chat, |c| { let at = c.refs.iter().position(|r| r["id"] == b.old.as_str())?; c.refs.remove(at)["name"].as_str().map(String::from) })?;
        if let Some(name) = gone.filter(|n| !n.is_empty()) {
            let _ = std::fs::remove_dir_all(app.store.root().join("attached").join(&b.chat).join(name)); // only the copies
        }
        Ok(json!({}))
    })?;
    app.tell(json!({"t": "chat", "chat": b.chat}));
    Ok(Json(out))
}
