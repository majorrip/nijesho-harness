//! What the app keeps between two starts: chats, settings, memory and the activity log. All of it stays in one folder
//! of this user's profile, as plain files. Every file is written whole beside the old one and then swapped.
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::endpoint::{Call, Endpoint, Model};

pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// One line of a talk. The model sees role, content, calls and call_id. `more` is for the screen only.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Message {
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub calls: Vec<Call>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub call_id: String,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub raw: Value, // what the AI service wants back unchanged, such as its thinking
    #[serde(default)]
    pub at: i64,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub more: Value,
}

impl Message {
    pub fn new(role: &str, content: impl Into<String>) -> Self {
        Message { role: role.into(), content: content.into(), at: now(), ..Default::default() }
    }

    /// What the model reads. Facts about the moment (the files, the date) stand under the message they came with and are
    /// never changed later, so that the AI can reuse its work on the start of the talk.
    pub fn text(&self) -> String {
        if self.more["cleared"] == json!(true) {
            return "(removed to save room. Use the tool again if you need it)".into();
        }
        let part = |k: &str| self.more[k].as_str().filter(|s| !s.is_empty());
        let mut out = part("notes").map(|n| format!("(Notes about the earlier part of this talk: {n})\n\n")).unwrap_or_default();
        out += &self.content;
        let below: Vec<&str> = ["hint", "note"].into_iter().filter_map(part).collect();
        if !below.is_empty() {
            out += &format!("\n\n<context>\n{}\n</context>", below.join("\n\n"));
        }
        out
    }

    /// A line the user wrote, not one the harness added for the model.
    pub fn is_ask(&self) -> bool {
        self.role == "user" && self.more["hidden"] != json!(true)
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Thread {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub named: bool,
    #[serde(default)]
    pub from: String,
    #[serde(default)]
    pub state: String, // "", "min" or "closed"
    #[serde(default)]
    pub messages: Vec<Message>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Chat {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub named: bool, // the user chose the title, so it is never changed by the app
    #[serde(default)]
    pub pin: bool,
    #[serde(default)]
    pub folder: String, // empty: a folder of its own in Documents/Nijesho, see `place`
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub place: String, // the name of that folder. Chats from before 0.10.1 have none and share Documents/Nijesho
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub refs: Vec<Value>, // older chats that the user pointed to, see refer.rs
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub code: bool, // Claude Code was opened in this chat's folder, see term.rs
    #[serde(default)]
    pub ai: String, // empty: the usual one
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub picks: Value, // {ai: {m: model, e: effort}} chosen for this chat
    #[serde(default)]
    pub made: i64,
    #[serde(default)]
    pub used: i64,
    #[serde(default)]
    pub messages: Vec<Message>,
    #[serde(default)]
    pub threads: Vec<Thread>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub agent: String, // the talk of an agent's run. It is shown on the page of the agent, not in the list of chats
    #[serde(default)]
    pub free: bool, // the user lets this agent change files without a question each time
}

impl Chat {
    pub fn brief(&self) -> Value {
        json!({"id": self.id, "title": self.title, "named": self.named, "pin": self.pin, "folder": self.folder, "refs": self.refs, "ai": self.ai, "picks": self.picks, "used": self.used, "empty": self.messages.is_empty() && self.threads.is_empty(), "agent": self.agent})
    }

    /// Nothing was written in it yet.
    pub fn is_new(&self) -> bool {
        self.messages.is_empty() && self.threads.is_empty()
    }

    /// Names of files that this chat is about: the ones it changed, and what was said in it.
    pub fn speaks_of(&self, path: &str) -> bool {
        let name = path.rsplit('/').next().unwrap_or(path);
        self.messages.iter().chain(self.threads.iter().flat_map(|t| &t.messages)).any(|m| m.role != "tool" && m.content.contains(name) || m.more["changes"].as_array().is_some_and(|a| a.iter().any(|c| c["path"] == path)))
    }

    pub fn talk(&mut self, thread: &str) -> Option<&mut Vec<Message>> {
        if thread.is_empty() { Some(&mut self.messages) } else { self.threads.iter_mut().find(|t| t.id == thread).map(|t| &mut t.messages) }
    }
}

/// One connected AI.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Ai {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: String, // small, office, own, or the name of an online service
    #[serde(default)]
    pub level: String, // the usual effort
    #[serde(default)]
    pub models: Vec<Model>, // what the service offered when it was last asked
    #[serde(flatten)]
    pub end: Endpoint,
}

#[derive(Default, Serialize, Deserialize)]
struct Ais {
    #[serde(default)]
    usual: String,
    #[serde(default)]
    list: Vec<Ai>,
}

pub struct Store {
    root: PathBuf,
    chats: Mutex<HashMap<String, Chat>>,
    ais: Mutex<Ais>,
    settings: Mutex<Value>,
    log: Mutex<()>,
}

/// Ids become file names, so nothing else than letters, numbers and dashes is accepted.
pub fn good_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    let data = std::fs::read(path).ok()?;
    match serde_json::from_slice(&data) {
        Ok(v) => Some(v),
        Err(_) => {
            // Never lost without a trace: a damaged file is put aside, not overwritten.
            let _ = std::fs::rename(path, path.with_extension("damaged"));
            None
        }
    }
}

/// Write a file that only this user can read.
pub fn write_private(path: &Path, data: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(path.parent().unwrap_or(path))?;
    let part = path.with_extension("part");
    let _ = std::fs::remove_file(&part);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&part)?;
    file.write_all(data)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(part, path)
}

impl Store {
    pub fn open(root: PathBuf) -> Self {
        let mut chats = HashMap::new();
        for entry in std::fs::read_dir(root.join("chats")).into_iter().flatten().flatten() {
            if entry.path().extension().is_some_and(|e| e == "json")
                && let Some(chat) = read::<Chat>(&entry.path())
                && good_id(&chat.id)
            {
                chats.insert(chat.id.clone(), chat);
            }
        }
        let mut ais: Ais = read(&root.join("ai.json")).unwrap_or_default();
        for ai in &mut ais.list {
            ai.end.key = crate::vault::open(&ai.end.key);
        }
        let settings = read(&root.join("settings.json")).filter(Value::is_object).unwrap_or_else(|| json!({}));
        Store { root, chats: Mutex::new(chats), ais: Mutex::new(ais), settings: Mutex::new(settings), log: Mutex::new(()) }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn list(&self) -> Vec<Value> {
        let chats = self.chats.lock().unwrap();
        let mut all: Vec<&Chat> = chats.values().filter(|c| c.agent.is_empty()).collect();
        all.sort_by_key(|c| -c.used);
        all.iter().map(|c| c.brief()).collect()
    }

    pub fn has_place(&self, name: &str) -> bool {
        self.chats.lock().unwrap().values().any(|c| c.place.to_lowercase() == name.to_lowercase())
    }

    pub fn chat(&self, id: &str) -> Option<Chat> {
        self.chats.lock().unwrap().get(id).cloned()
    }

    /// Change a chat and save it. The change sees the newest version, so two jobs in one chat do not undo each other.
    pub fn edit<T>(&self, id: &str, change: impl FnOnce(&mut Chat) -> T) -> Result<T, String> {
        let mut chats = self.chats.lock().unwrap();
        let chat = chats.get_mut(id).ok_or("This chat no longer exists.")?;
        let out = change(chat);
        self.save(chat)?;
        Ok(out)
    }

    pub fn add(&self, chat: Chat) -> Result<(), String> {
        if !good_id(&chat.id) {
            return Err("That is not a usable chat.".into());
        }
        self.save(&chat)?;
        self.chats.lock().unwrap().insert(chat.id.clone(), chat);
        Ok(())
    }

    fn save(&self, chat: &Chat) -> Result<(), String> {
        let data = serde_json::to_vec(chat).map_err(|e| e.to_string())?;
        write_private(&self.root.join("chats").join(format!("{}.json", chat.id)), &data).map_err(|_| "The chat could not be saved. The disk may be full.".into())
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        if self.chats.lock().unwrap().remove(id).is_some() {
            std::fs::remove_file(self.root.join("chats").join(format!("{id}.json"))).map_err(|_| "The chat could not be deleted from the disk.")?;
        }
        Ok(())
    }

    /// Chats with all the words, in their title or their text, newest first, with the place where they were found.
    pub fn search(&self, query: &str) -> Vec<Value> {
        let words: Vec<String> = query.to_lowercase().split_whitespace().map(Into::into).collect();
        if words.is_empty() {
            return vec![];
        }
        let chats = self.chats.lock().unwrap();
        let mut all: Vec<&Chat> = chats.values().filter(|c| c.agent.is_empty()).collect();
        all.sort_by_key(|c| -c.used);
        let mut out = Vec::new();
        for c in all {
            let talks = std::iter::once(("", &c.messages)).chain(c.threads.iter().map(|t| (t.id.as_str(), &t.messages)));
            let mut lines: Vec<(&str, &str)> = vec![("", c.title.as_str())];
            lines.extend(c.threads.iter().map(|t| (t.id.as_str(), t.name.as_str())));
            for (id, talk) in talks {
                lines.extend(talk.iter().filter(|m| m.is_ask() || m.role == "assistant").map(|m| (id, m.content.as_str())));
            }
            let found = |w: &String| lines.iter().position(|(_, l)| l.to_lowercase().contains(w.as_str()));
            let spots: Option<Vec<usize>> = words.iter().map(found).collect();
            if let Some(spots) = spots {
                let at = spots.iter().copied().max().unwrap_or(0);
                out.push(json!({"id": c.id, "title": c.title, "thread": lines[at].0, "hit": around(lines[at].1, &words[0])}));
            }
            if out.len() >= 30 {
                break;
            }
        }
        out
    }

    /// What the user asked in the main chats since then, for noticing jobs that come back.
    pub fn asks(&self, since: i64) -> Vec<String> {
        let chats = self.chats.lock().unwrap();
        let talks = chats.values().filter(|c| c.agent.is_empty() && c.used >= since).flat_map(|c| &c.messages);
        talks.filter(|m| m.is_ask() && m.at >= since && m.more["agentName"].is_null() && m.content.len() < 4000).map(|m| m.content.clone()).collect()
    }

    pub fn ais(&self) -> (String, Vec<Ai>) {
        let a = self.ais.lock().unwrap();
        (a.usual.clone(), a.list.clone())
    }

    /// The AI for a chat: the one chosen there, else the usual one, else the first.
    pub fn ai(&self, id: &str) -> Option<Ai> {
        let a = self.ais.lock().unwrap();
        let by = |id: &str| a.list.iter().find(|x| x.id == id);
        by(id).or_else(|| by(&a.usual)).or(a.list.first()).cloned()
    }

    /// The AI for a chat with its model and effort filled in, ready to use.
    pub fn brain(&self, chat: &Chat) -> Option<Ai> {
        let mut ai = self.ai(&chat.ai)?;
        let pick = &chat.picks[&ai.id];
        if let Some(m) = pick["m"].as_str().filter(|m| !m.is_empty() && (ai.kind != "small" || ai.models.iter().any(|x| x.id == *m))) {
            ai.end.model = m.into();
        }
        ai.end.effort = pick["e"].as_str().unwrap_or(&ai.level).to_string();
        if let Some(m) = ai.models.iter().find(|m| m.id == ai.end.model) {
            if m.context > 0 && ai.kind != "own" && ai.kind != "small" {
                ai.end.context = m.context.min(200_000); // more costs a lot and slows every step
            }
            ai.end.most = m.most;
            if !m.effort.contains(&ai.end.effort) {
                ai.end.effort = if m.effort.iter().any(|e| e == "medium") { "medium".into() } else { String::new() };
            }
        }
        Some(ai)
    }

    pub fn change_ais<T>(&self, change: impl FnOnce(&mut String, &mut Vec<Ai>) -> T) -> Result<T, String> {
        let mut a = self.ais.lock().unwrap();
        let Ais { usual, list } = &mut *a;
        let out = change(usual, list);
        if !a.list.iter().any(|x| x.id == a.usual) {
            a.usual = a.list.first().map(|x| x.id.clone()).unwrap_or_default();
        }
        let mut saved = Ais { usual: a.usual.clone(), list: a.list.clone() };
        for ai in &mut saved.list {
            ai.end.key = crate::vault::close(&ai.end.key)?;
        }
        let data = serde_json::to_vec_pretty(&saved).map_err(|e| e.to_string())?;
        write_private(&self.root.join("ai.json"), &data).map_err(|_| "The connection could not be saved on this computer.")?;
        Ok(out)
    }

    pub fn settings(&self) -> Value {
        self.settings.lock().unwrap().clone()
    }

    /// Is a switch in the settings on? All of them are on until the user turns them off.
    pub fn on(&self, name: &str) -> bool {
        self.settings.lock().unwrap()["off"][name] != json!(true)
    }

    /// Put these fields over the saved ones. A null removes a field.
    pub fn change_settings(&self, change: &Value) -> Result<(), String> {
        fn merge(old: &mut Value, new: &Value) {
            match (old, new) {
                (Value::Object(a), Value::Object(b)) => {
                    for (k, v) in b {
                        if v.is_null() {
                            a.remove(k);
                        } else if v.is_object() {
                            merge(a.entry(k.clone()).or_insert_with(|| json!({})), v);
                        } else {
                            a.insert(k.clone(), v.clone());
                        }
                    }
                }
                (old, new) => *old = new.clone(),
            }
        }
        let mut s = self.settings.lock().unwrap();
        merge(&mut s, change);
        write_private(&self.root.join("settings.json"), &serde_json::to_vec_pretty(&*s).unwrap_or_default()).map_err(|_| "The settings could not be saved. The disk may be full.".into())
    }

    /// Add a line to the activity log. The app has no way to change or remove one line.
    pub fn log(&self, kind: &str, what: &str, allowed: &str) {
        let _guard = self.log.lock().unwrap();
        let who = self.settings()["profile"]["name"].as_str().unwrap_or("").to_string();
        let line = json!({"at": now(), "kind": kind, "what": what.chars().take(300).collect::<String>(), "ok": allowed, "who": who});
        let _ = std::fs::create_dir_all(&self.root);
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(self.root.join("activity.jsonl")) {
            let _ = writeln!(f, "{line}");
        }
    }

    /// One line for each finished answer: only numbers, for the statistics.
    pub fn count(&self, line: &Value) {
        let _guard = self.log.lock().unwrap();
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(self.root.join("usage.jsonl")) {
            let _ = writeln!(f, "{line}");
        }
    }

    pub fn usage(&self) -> Vec<Value> {
        let text = std::fs::read_to_string(self.root.join("usage.jsonl")).unwrap_or_default();
        text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect()
    }

    pub fn clear_usage(&self) {
        let _ = std::fs::remove_file(self.root.join("usage.jsonl"));
    }

    pub fn read_log(&self) -> Vec<Value> {
        let text = std::fs::read_to_string(self.root.join("activity.jsonl")).unwrap_or_default();
        text.lines().rev().take(20_000).filter_map(|l| serde_json::from_str(l).ok()).collect()
    }
}

fn around(line: &str, word: &str) -> String {
    let flat: Vec<char> = line.split_whitespace().collect::<Vec<_>>().join(" ").chars().collect();
    let low: String = flat.iter().collect::<String>().to_lowercase();
    let at = low.find(word).map_or(0, |b| low[..b].chars().count()).min(flat.len());
    let start = at.saturating_sub(30);
    format!("{}{}", if start > 0 { "…" } else { "" }, flat[start..].iter().take(90).collect::<String>())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(name: &str) -> Store {
        let root = std::env::temp_dir().join(format!("nijesho-store-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        Store::open(root)
    }

    #[test]
    fn chats_come_back_after_a_restart() {
        let s = store("chats");
        s.add(Chat { id: "a1".into(), title: "ভাড়ার চিঠি".into(), messages: vec![Message::new("user", "Write to the landlord about the ROOF")], ..Default::default() }).unwrap();
        s.edit("a1", |c| c.pin = true).unwrap();
        assert!(s.add(Chat { id: "../x".into(), ..Default::default() }).is_err());
        let again = Store::open(s.root().into());
        assert!(again.chat("a1").unwrap().pin);
        assert_eq!(again.search("roof landlord").len(), 1);
        assert_eq!(again.search("ভাড়ার").len(), 1);
        assert!(again.search("garden").is_empty());
        again.remove("a1").unwrap();
        assert!(Store::open(s.root().into()).list().is_empty());
        std::fs::remove_dir_all(s.root()).unwrap();
    }

    #[test]
    fn settings_merge_and_a_damaged_file_is_kept() {
        let s = store("settings");
        s.change_settings(&json!({"profile": {"name": "A", "does": "B"}})).unwrap();
        s.change_settings(&json!({"profile": {"does": null}, "off": {"memory": true}})).unwrap();
        assert_eq!(s.settings(), json!({"profile": {"name": "A"}, "off": {"memory": true}}));
        assert!(!s.on("memory") && s.on("plan"));
        std::fs::write(s.root().join("settings.json"), "{broken").unwrap();
        assert_eq!(Store::open(s.root().into()).settings(), json!({}));
        assert!(s.root().join("settings.damaged").exists());
        std::fs::remove_dir_all(s.root()).unwrap();
    }

    #[test]
    fn keys_are_not_in_the_file_as_text_where_windows_can_hide_them() {
        let s = store("keys");
        s.change_ais(|_, l| l.push(Ai { id: "x".into(), end: Endpoint { key: "sk-secret".into(), ..Default::default() }, ..Default::default() })).unwrap();
        assert_eq!(Store::open(s.root().into()).ai("").unwrap().end.key, "sk-secret");
        let file = std::fs::read_to_string(s.root().join("ai.json")).unwrap();
        assert_eq!(file.contains("sk-secret"), !cfg!(windows));
        std::fs::remove_dir_all(s.root()).unwrap();
    }
}
