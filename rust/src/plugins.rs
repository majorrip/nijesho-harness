//! Plugins: skills, services on the internet, and programs on this PC, in the form that Claude's plugins have.
//!
//! The app only holds a list of them. The files come from their makers when the user presses Add, always from one fixed
//! version. A line of the list: name|topic|works|about|who|place@version|folder|services|skills. works: y now, p in part,
//! a needs an account, r runs commands, s needs something set up, w waits for permission. who: a Anthropic, o the maker,
//! x this app, c the community. A place that starts with = is the address of one service, with nothing to download.
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::{Json, body::Bytes, extract::{Query, State}, response::Html};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use crate::mcp::{self, Conn, Fault, Login};
use crate::skills::{Skill, slug, split};
use crate::store::{good_id, now, write_private};
use crate::web::{Answer, App, Shared, random};
use crate::workspace::safe_path;
use crate::{vault, window};

const LIST: &str = include_str!("../../ready/plugins.txt");
const PAGE: usize = 24;
const MOST: usize = 40_000_000;
const DOWNLOAD: usize = 250_000_000;
const GITHUB: &str = "api.githubcopilot.com";
const REST: Duration = Duration::from_secs(900); // a program that nobody used for this long is stopped

static HOLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$\{([A-Za-z_][A-Za-z0-9_.]*)(?::-([^}]*))?\}").unwrap());

struct Item {
    name: &'static str,
    topic: &'static str,
    works: &'static str,
    about: &'static str,
    who: &'static str,
    place: &'static str,
    folder: &'static str,
    services: &'static str,
    only: &'static str,
}

impl Item {
    /// The same place and folder is the same plugin, also in a newer list.
    fn key(&self) -> String {
        format!("{}/{}", self.place.split('@').next().unwrap_or(""), self.folder).trim_end_matches('/').into()
    }

    fn by(&self) -> String {
        match self.who {
            "a" => "Anthropic".into(),
            "o" if !self.place.starts_with('=') => format!("{}, in Claude's list", self.place.split('/').next().unwrap_or("")),
            "c" => format!("{}, community", self.place.split('/').next().unwrap_or("")),
            _ => self.name.into(),
        }
    }
}

fn all() -> impl Iterator<Item = Item> {
    LIST.lines().filter_map(|l| {
        let mut p = l.split('|');
        let mut n = || p.next();
        Some(Item { name: n()?, topic: n()?, works: n()?, about: n()?, who: n()?, place: n()?, folder: n()?, services: n()?, only: n()? })
    })
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Service {
    url: String,
    command: String,
    args: Vec<String>,
    env: BTreeMap<String, String>,
    headers: BTreeMap<String, String>,
    scopes: String,
    needs: Vec<String>, // values that the user has to give
    has: String,        // those values, locked
    login: String,      // the sign-in, locked
    trusted: bool,      // the user said that this program may run
    ready: bool,
    problem: String,
    tools: Vec<Value>,
    may: BTreeMap<String, String>, // always, ask or never
}

impl Service {
    fn values(&self) -> BTreeMap<String, String> {
        serde_json::from_str(&vault::open(&self.has)).unwrap_or_default()
    }

    fn login(&self) -> Option<Login> {
        serde_json::from_str(&vault::open(&self.login)).ok()
    }

    fn keep_login(&mut self, l: &Login) -> Result<(), String> {
        self.login = vault::close(&serde_json::to_string(l).unwrap())?;
        Ok(())
    }

    fn missing(&self) -> bool {
        let has = self.values();
        self.needs.iter().any(|n| has.get(n).is_none_or(String::is_empty))
    }

    /// always, ask or never. Until the user chooses, only what the plugin calls reading goes without a question.
    fn may(&self, tool: &Value) -> &str {
        let read = tool["annotations"]["readOnlyHint"] == json!(true) && tool["annotations"]["destructiveHint"] != json!(true);
        self.may.get(tool["name"].as_str().unwrap_or("")).map_or(if read { "always" } else { "ask" }, String::as_str)
    }

    fn state(&self) -> &'static str {
        if self.ready { "ready" }
        else if !self.command.is_empty() && !self.trusted { "trust" }
        else if self.missing() { "needs" }
        else if self.problem == "SIGN_IN" { "sign" }
        else if self.problem == "NO_SIGN_IN" { "closed" }
        else if self.problem.is_empty() { "new" }
        else { "broken" }
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Part {
    id: String,
    name: String,
    about: String,
    file: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Plugin {
    id: String,
    key: String,
    name: String,
    about: String,
    by: String,
    from: String,
    topic: String,
    works: String,
    who: String,
    on: bool,
    added: i64,
    skills: Vec<Part>,
    services: BTreeMap<String, Service>,
}

struct Live {
    conn: Arc<Conn>,
    used: Instant,
}

/// The connections that are open, and the sign-ins that wait for the user.
#[derive(Default)]
pub struct Plugins {
    live: Mutex<HashMap<String, Live>>,
    opening: tokio::sync::Mutex<()>,
    waiting: Mutex<HashMap<String, (String, String, Login, Instant)>>,
    files: Mutex<()>,
}

fn folder(root: &Path, id: &str) -> PathBuf {
    root.join("plugins").join(id)
}

fn read(root: &Path, id: &str) -> Option<Plugin> {
    good_id(id).then(|| serde_json::from_slice(&std::fs::read(folder(root, id).join("plugin.json")).ok()?).ok())?
}

fn mine(root: &Path) -> Vec<Plugin> {
    let mut out: Vec<Plugin> = std::fs::read_dir(root.join("plugins")).into_iter().flatten().flatten().filter_map(|e| read(root, &e.file_name().to_string_lossy())).collect();
    out.sort_by_key(|p| p.added);
    out
}

fn write(root: &Path, p: &Plugin) -> Result<(), String> {
    write_private(&folder(root, &p.id).join("plugin.json"), &serde_json::to_vec_pretty(p).unwrap()).map_err(|_| "The plugin could not be saved.".into())
}

fn edit(app: &App, id: &str, change: impl FnOnce(&mut Plugin) -> Result<(), String>) -> Result<Plugin, String> {
    let _one = app.plugins.files.lock().unwrap();
    let mut p = read(app.store.root(), id).ok_or("This plugin is no longer here.")?;
    change(&mut p)?;
    write(app.store.root(), &p)?;
    drop(_one);
    app.tell(json!({"t": "plugin", "id": id}));
    Ok(p)
}

// ---------- skills ----------

fn skill(root: &Path, p: &Plugin, s: &Part) -> Option<Skill> {
    let files = folder(root, &p.id).join("files");
    let path = files.join(&s.file);
    let body = split(&std::fs::read_to_string(&path).ok()?).1.replace("${CLAUDE_PLUGIN_ROOT}", files.to_string_lossy().trim_start_matches(r"\\?\"));
    // Only a skill has a folder of its own. A single text has none to look in.
    let own = if s.file.ends_with("SKILL.md") { path.parent()?.to_path_buf() } else { files.join("none") };
    let body = if own.is_dir() { format!("{body}\n\n(The files of this skill are in {}.)", own.to_string_lossy().trim_start_matches(r"\\?\")) } else { body };
    Some(Skill { id: format!("{}--{}", p.id, s.id), name: s.name.clone(), about: s.about.clone(), body, folder: own })
}

/// The skills of the plugins that are on.
pub fn skills(root: &Path) -> Vec<Skill> {
    mine(root).iter().filter(|p| p.on).flat_map(|p| {
        let long = if p.skills.len() > 8 { 110 } else { 300 }; // many skills must not fill the AI's memory
        p.skills.iter().filter_map(move |s| skill(root, p, s).map(|mut k| { k.about = k.about.chars().take(long).collect(); k })).collect::<Vec<_>>()
    }).collect()
}

pub fn get_skill(root: &Path, id: &str) -> Option<Skill> {
    let (plugin, name) = id.split_once("--")?;
    let p = read(root, plugin)?;
    skill(root, &p, p.skills.iter().find(|s| s.id == name)?)
}

pub fn skill_names(root: &Path) -> Vec<Value> {
    mine(root).iter().filter(|p| p.on).flat_map(|p| p.skills.iter().map(|s| json!({"id": format!("{}--{}", p.id, s.id), "name": s.name, "about": s.about, "from": "", "plug": p.name, "on": true})).collect::<Vec<_>>()).collect()
}

// ---------- the files of a plugin ----------

type Files = Vec<(String, Vec<u8>)>;

fn text_of<'a>(files: &'a Files, name: &str) -> Option<&'a str> {
    files.iter().find(|f| f.0 == name).and_then(|f| std::str::from_utf8(&f.1).ok())
}

fn strings(v: &Value) -> Vec<String> {
    match v {
        Value::String(s) => vec![s.clone()],
        Value::Array(a) => a.iter().filter_map(|x| x.as_str().map(Into::into)).collect(),
        _ => vec![],
    }.into_iter().map(|s: String| s.trim_start_matches("./").trim_end_matches('/').to_string()).collect()
}

/// A readable name: "task-management" becomes "Task management".
fn title(s: &str) -> String {
    let s = s.replace(['-', '_'], " ");
    let mut c = s.trim().chars();
    c.next().map_or(String::new(), |f| f.to_uppercase().chain(c).collect())
}

fn parts(files: &Files, about: &Value, only: &[String]) -> Vec<Part> {
    let mut out: Vec<Part> = Vec::new();
    let more = strings(&about["skills"]);
    for (name, data) in files {
        let dir = name.rsplit_once('/').map_or("", |(d, _)| d);
        let is_skill = name == "SKILL.md" || name.ends_with("/SKILL.md");
        let takes = if !is_skill {
            name.ends_with(".md") && !name.ends_with("README.md") && (["commands", "agents"].contains(&dir) || dir.starts_with("commands/") || strings(&about["commands"]).iter().any(|c| c == name || c == dir)) && only.is_empty()
        } else if !only.is_empty() {
            only.iter().any(|o| dir == o || dir.starts_with(&format!("{o}/")) || o.is_empty())
        } else {
            dir.is_empty() || dir.starts_with("skills/") || more.iter().any(|m| dir == m || dir.starts_with(&format!("{m}/")) || m.is_empty())
        };
        let (true, Ok(text)) = (takes, std::str::from_utf8(data)) else { continue };
        let (head, body) = split(text);
        let get = |k: &str| head.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone()).filter(|v| !v.is_empty());
        if body.trim().is_empty() {
            continue;
        }
        let base = if is_skill { dir.rsplit('/').next().filter(|d| !d.is_empty()).map(String::from).or(get("name")).unwrap_or("skill".into()) } else { name.rsplit('/').next().unwrap_or("").trim_end_matches(".md").to_string() };
        let mut id: String = slug(&base).chars().take(30).collect::<String>().trim_matches('-').into();
        while out.iter().any(|p| p.id == id) {
            id += "2";
        }
        let first = body.lines().find(|l| !l.trim().is_empty() && !l.starts_with('#')).unwrap_or("").to_string();
        out.push(Part { id, name: title(&base), about: get("description").unwrap_or(first).chars().take(700).collect(), file: name.clone() });
        if out.len() == 80 {
            break;
        }
    }
    out.sort_by_key(|p| p.name.to_lowercase());
    out
}

fn service(v: &Value) -> Option<Service> {
    let s = |k: &str| v[k].as_str().unwrap_or("").trim().to_string();
    let map = |k: &str| v[k].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), v.as_str().map(Into::into).or_else(|| (v.is_number() || v.is_boolean()).then(|| v.to_string()))?))).collect::<BTreeMap<String, String>>();
    let mut x = Service { url: s("url"), command: s("command"), args: v["args"].as_array().into_iter().flatten().filter_map(|a| a.as_str().map(Into::into)).collect(), env: map("env"), headers: map("headers"), scopes: v["oauth"]["scopes"].as_str().unwrap_or("").into(), ..Default::default() };
    if x.url.is_empty() == x.command.is_empty() {
        return None;
    }
    if x.url.contains(GITHUB) && !x.headers.keys().any(|k| k.eq_ignore_ascii_case("authorization")) {
        x.headers.insert("Authorization".into(), "Bearer ${GITHUB_TOKEN}".into());
    }
    let texts = [&x.url, &x.command].into_iter().chain(&x.args).chain(x.env.values()).chain(x.headers.values());
    for t in texts {
        for c in HOLE.captures_iter(t) {
            if !c[1].starts_with("CLAUDE_") && c.get(2).is_none() && !x.needs.iter().any(|n| n == &c[1]) {
                x.needs.push(c[1].into());
            }
        }
    }
    // The sign-in of another program can't be used here.
    if v["oauth"]["clientId"].is_string() || crate::endpoint::is_near(&x.url) == false && [".googleapis.com/", "//mcp.figma.com/", "//mcp.canva.com/", "//mcp.slack.com/", ".mcp.claude.com/"].iter().any(|h| x.url.contains(h)) {
        x.problem = "NO_SIGN_IN".into();
    }
    Some(x)
}

fn services(v: &Value) -> BTreeMap<String, Service> {
    let all = if v["mcpServers"].is_object() { &v["mcpServers"] } else { v };
    all.as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.chars().filter(|c| c.is_alphanumeric() || "-_ .".contains(*c)).take(50).collect(), service(v)?))).take(40).collect()
}

/// Look at the files of a plugin, and keep them.
fn keep(app: &App, mut p: Plugin, files: Files, only: &[String]) -> Result<Plugin, String> {
    let json_of = |n: &str| text_of(&files, n).and_then(|t| serde_json::from_str::<Value>(t).ok()).unwrap_or_default();
    let about = json_of(".claude-plugin/plugin.json");
    let set = |to: &mut String, k: &str| if to.is_empty() { *to = about[k].as_str().unwrap_or("").chars().take(300).collect() };
    set(&mut p.name, "displayName");
    set(&mut p.about, "description");
    if p.name.is_empty() {
        p.name = title(about["name"].as_str().unwrap_or("Plugin"));
    }
    if p.by.is_empty() {
        p.by = about["author"]["name"].as_str().or(about["author"].as_str()).unwrap_or("Your own").into();
    }
    p.skills = parts(&files, &about, only);
    let own = &about["mcpServers"];
    p.services.extend(services(&json_of(".mcp.json")));
    match own {
        Value::String(s) => p.services.extend(services(&json_of(s.trim_start_matches("./")))),
        Value::Object(_) => p.services.extend(services(own)),
        _ => {}
    }
    if p.skills.is_empty() && p.services.is_empty() {
        return Err("There is nothing in this plugin that Nijesho can use.".into());
    }
    let _one = app.plugins.files.lock().unwrap();
    let base: String = slug(&p.name).chars().take(24).collect::<String>().trim_matches('-').into();
    p.id = base.clone();
    while folder(app.store.root(), &p.id).exists() {
        p.id = format!("{base}-{}", random(2));
    }
    (p.on, p.added) = (true, now());
    let dir = folder(app.store.root(), &p.id);
    let done = files.iter().filter_map(|(n, d)| Some((safe_path(n).ok()?, d))).try_for_each(|(n, d)| write_private(&dir.join("files").join(n), d)).map_err(|_| "The plugin could not be saved.".to_string()).and_then(|()| write(app.store.root(), &p));
    if let Err(e) = done {
        let _ = std::fs::remove_dir_all(&dir); // no half plugins
        return Err(e);
    }
    app.store.log("skill", &format!("Added the plugin {}{}", p.name, if p.from.is_empty() { String::new() } else { format!(" from {}", p.from) }), "You");
    Ok(p)
}

/// Pictures, films and the maker's own workshop are of no use here.
fn wanted(name: &str, size: u64) -> bool {
    size < 5_000_000 && !name.split('/').any(|p| p == "node_modules" || p == ".git" || p == ".github") && !Regex::new(r"(?i)\.(mp4|mov|gif|png|jpe?g|webp|svg|ico|exe|dll|so|dylib|msi)$").unwrap().is_match(name)
}

fn untar(data: &[u8], inside: &str) -> Result<Files, String> {
    use std::io::Read;
    let bad = |_| "The download is damaged. Try again.".to_string();
    let mut tar = tar::Archive::new(flate2::read::GzDecoder::new(data).take(2_000_000_000));
    let (mut out, mut total) = (Files::new(), 0);
    for e in tar.entries().map_err(bad)? {
        let mut e = e.map_err(bad)?;
        if !e.header().entry_type().is_file() {
            continue;
        }
        let path = e.path().map_err(bad)?.to_string_lossy().into_owned();
        let Some(name) = path.split_once('/').map(|(_, p)| p).and_then(|p| if inside.is_empty() { Some(p) } else { p.strip_prefix(inside)?.strip_prefix('/') }) else { continue };
        if !wanted(name, e.size()) || out.len() >= 3000 {
            continue;
        }
        let mut b = Vec::new();
        e.read_to_end(&mut b).map_err(bad)?;
        total += b.len();
        if total > MOST {
            return Err("This plugin is too large.".into());
        }
        out.push((name.into(), b));
    }
    if out.is_empty() { Err("This plugin is empty.".into()) } else { Ok(out) }
}

fn unzip(data: &[u8]) -> Result<Files, String> {
    use std::io::Read;
    let bad = "This file is not a plugin. A plugin is a zip file with a folder .claude-plugin, skills or a file .mcp.json in it.";
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(|_| bad)?;
    let names: Vec<String> = zip.file_names().flatten().map(Into::into).collect();
    let top = names.iter().filter_map(|n| [".claude-plugin/plugin.json", ".mcp.json"].iter().find_map(|e| n.strip_suffix(e)).or_else(|| n.find("skills/").filter(|_| n.ends_with("SKILL.md")).map(|at| &n[..at])))
        .filter(|t| t.is_empty() || t.ends_with('/')).min_by_key(|t| t.len()).ok_or(bad)?.to_string();
    let (mut out, mut total) = (Files::new(), 0);
    for n in names.iter().filter(|n| n.starts_with(&top) && !n.ends_with('/')).take(5000) {
        let e = zip.by_name(n).map_err(|_| bad)?;
        if e.is_symlink() || !wanted(n, e.size()) {
            continue;
        }
        let mut b = Vec::new();
        e.take(5_000_000).read_to_end(&mut b).map_err(|_| "The file is damaged.")?;
        total += b.len();
        if total > MOST {
            return Err("This plugin is too large.".into());
        }
        out.push((n[top.len()..].into(), b));
    }
    Ok(out)
}

// ---------- connections ----------

fn fill(text: &str, has: &BTreeMap<String, String>, files: &Path) -> String {
    HOLE.replace_all(text, |c: &regex::Captures| match &c[1] {
        "CLAUDE_PLUGIN_ROOT" | "CLAUDE_PLUGIN_DATA" => files.to_string_lossy().trim_start_matches(r"\\?\").to_string(),
        name => has.get(name).filter(|v| !v.is_empty()).cloned().or_else(|| c.get(2).map(|d| d.as_str().into())).unwrap_or_default(),
    }).into_owned()
}

/// Stop what was not used for a while, and what no longer belongs to anything.
fn sweep(app: &App) {
    app.plugins.live.lock().unwrap().retain(|_, l| l.used.elapsed() < REST || Arc::strong_count(&l.conn) > 1);
}

fn forget(app: &App, id: &str) {
    app.plugins.live.lock().unwrap().retain(|k, _| k.split('/').next() != Some(id));
}

async fn connect(app: &Shared, id: &str, name: &str) -> Result<Arc<Conn>, Fault> {
    let key = format!("{id}/{name}");
    let have = |app: &App| app.plugins.live.lock().unwrap().get_mut(&key).map(|l| { l.used = Instant::now(); l.conn.clone() });
    if let Some(c) = have(app) {
        return Ok(c);
    }
    let _one = app.plugins.opening.lock().await; // two at once would renew the same sign-in twice
    if let Some(c) = have(app) {
        return Ok(c);
    }
    let p = read(app.store.root(), id).ok_or("This plugin is no longer here.")?;
    let mut s = p.services.get(name).cloned().ok_or("This plugin has no such service.")?;
    let (has, files) = (s.values(), folder(app.store.root(), id).join("files"));
    if s.missing() {
        return Err("This plugin still needs its keys. Open it under Plugins.".into());
    }
    let conn = if s.command.is_empty() {
        let mut headers: BTreeMap<String, String> = s.headers.iter().map(|(k, v)| (k.clone(), fill(v, &has, &files))).collect();
        if let Some(mut l) = s.login().filter(|l| !l.access.is_empty()) {
            if l.old() && !l.refresh.is_empty() {
                l.renew().await.map_err(|_| Fault::SignIn(String::new()))?;
                s.keep_login(&l)?;
                let sealed = s.login.clone();
                edit(app, id, |p| { if let Some(x) = p.services.get_mut(name) { x.login = sealed; } Ok(()) })?;
            }
            headers.insert("Authorization".into(), format!("Bearer {}", l.access));
        }
        Conn::http(&fill(&s.url, &has, &files), headers).await?
    } else {
        if !s.trusted {
            return Err("You have not allowed the program of this plugin yet. Open it under Plugins.".into());
        }
        let _ = std::fs::create_dir_all(&files);
        let args: Vec<String> = s.args.iter().map(|a| fill(a, &has, &files)).collect();
        let env = s.env.iter().map(|(k, v)| (k.clone(), fill(v, &has, &files))).collect();
        let c = Conn::program(&fill(&s.command, &has, &files), &args, &env, &files).await?;
        app.store.log("command", &format!("Started the program of {}: {} {}", p.name, s.command, s.args.join(" ")), "You");
        c
    };
    let conn = Arc::new(conn);
    app.plugins.live.lock().unwrap().insert(key, Live { conn: conn.clone(), used: Instant::now() });
    let later = Arc::downgrade(app);
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(REST / 3).await;
            let Some(app) = later.upgrade() else { return };
            sweep(&app);
            if app.plugins.live.lock().unwrap().is_empty() {
                return;
            }
        }
    });
    Ok(conn)
}

/// Connect and ask what it can do. When the service wants a sign-in, that is remembered as the next step.
async fn check(app: &Shared, id: &str, name: &str) -> Result<String, String> {
    app.plugins.live.lock().unwrap().remove(&format!("{id}/{name}"));
    let got = match connect(app, id, name).await {
        Ok(c) => c.tools().await,
        Err(e) => Err(e),
    };
    let mut said = String::new();
    edit(app, id, |p| {
        let s = p.services.get_mut(name).ok_or("This plugin has no such service.")?;
        match got {
            Ok(tools) => (s.tools, s.ready, s.problem) = (tools.into_iter().filter(|t| t["name"].is_string()).collect(), true, String::new()),
            Err(Fault::SignIn(www)) => {
                // A key that the service refuses is a wrong key, not a missing sign-in.
                (s.ready, s.problem) = (false, if s.needs.is_empty() { "SIGN_IN" } else { "The service did not accept the key. Check it and try again." }.into());
                said = www;
            }
            Err(Fault::Say(e)) => (s.ready, s.problem) = (false, e),
        }
        Ok(())
    })?;
    Ok(said)
}

/// What the AI may use now: id, name, what it is for, and the names of its actions.
pub struct Usable {
    pub id: String,
    pub line: String,
}

pub fn usable(app: &App) -> Vec<Usable> {
    mine(app.store.root()).into_iter().filter(|p| p.on).filter_map(|p| {
        let names: Vec<String> = p.services.values().filter(|s| s.ready).flat_map(|s| s.tools.iter().filter(|t| s.may(t) != "never").filter_map(|t| t["name"].as_str().map(String::from)).collect::<Vec<_>>()).collect();
        if names.is_empty() {
            return None;
        }
        let more = if names.len() > 25 { format!(" and {} more", names.len() - 25) } else { String::new() };
        Some(Usable { line: format!("- {}: {}. {} Actions: {}{more}", p.id, p.name, p.about.chars().take(160).collect::<String>(), names.iter().take(25).cloned().collect::<Vec<_>>().join(", ")), id: p.id })
    }).collect()
}

fn find(app: &App, id: &str, action: &str) -> Result<(Plugin, String, Value), String> {
    let p = read(app.store.root(), id).filter(|p| p.on).ok_or("There is no such plugin.")?;
    let hit = p.services.iter().filter(|(_, s)| s.ready).find_map(|(n, s)| Some((n.clone(), s.tools.iter().find(|t| t["name"] == action)?.clone())));
    let (n, t) = hit.ok_or("This plugin has no such action. Look with plugin_actions which ones there are.")?;
    Ok((p, n, t))
}

/// The actions of a plugin with their fields, for the AI. A long list is narrowed by words.
pub fn actions(app: &App, id: &str, words: &str) -> Result<String, String> {
    let p = read(app.store.root(), id).filter(|p| p.on).ok_or("There is no such plugin.")?;
    let words: Vec<String> = words.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 2).map(Into::into).collect();
    let mut list: Vec<(usize, Value)> = p.services.values().filter(|s| s.ready).flat_map(|s| s.tools.iter().filter(|t| s.may(t) != "never").map(|t| {
        let text = format!("{} {}", t["name"], t["description"]).to_lowercase();
        (words.iter().filter(|w| text.contains(w.as_str())).count(), json!({"action": t["name"], "about": t["description"].as_str().unwrap_or("").chars().take(600).collect::<String>(), "input": lean(&t["inputSchema"], false)}))
    }).collect::<Vec<_>>()).collect();
    if words.iter().any(|_| list.iter().any(|l| l.0 > 0)) {
        list.retain(|l| l.0 > 0);
    }
    list.sort_by_key(|l| std::cmp::Reverse(l.0));
    let (mut out, total) = (String::new(), list.len());
    for (i, (_, t)) in list.iter().enumerate() {
        let line = t.to_string();
        if i > 0 && out.len() + line.len() > 12_000 {
            out += &format!("({} more. Call plugin_actions again with a few words for what you want to do.)", total - i);
            break;
        }
        out += &line;
        out.push('\n');
    }
    if out.is_empty() { Err("This plugin has no actions you may use.".into()) } else { Ok(out) }
}

/// Only what is needed to fill in the fields. Some services send pages of notes with each one.
/// `names`: the keys of this part are names of fields, not words of the standard.
fn lean(v: &Value, names: bool) -> Value {
    match v {
        Value::Object(o) => o.iter().filter(|(k, _)| !["$schema", "title", "examples", "additionalProperties", "default"].contains(&k.as_str()) || names).map(|(k, v)| {
            let v = if k == "description" && v.is_string() { json!(v.as_str().unwrap_or("").chars().take(220).collect::<String>()) } else { lean(v, k == "properties" && !names) };
            (k.clone(), v)
        }).collect::<Map<_, _>>().into(),
        Value::Array(a) => a.iter().take(60).map(|x| lean(x, false)).collect(),
        other => other.clone(),
    }
}

/// always, ask or never, with the name of the plugin and of the action for the question.
pub fn rule(app: &App, id: &str, action: &str) -> Result<(String, String, String), String> {
    let (p, n, t) = find(app, id, action)?;
    let label = t["title"].as_str().or(t["annotations"]["title"].as_str()).map_or_else(|| title(action), Into::into);
    Ok((p.services[&n].may(&t).into(), p.name.clone(), label))
}

pub async fn call(app: &Shared, id: &str, action: &str, input: Value) -> Result<String, String> {
    let (_, name, _) = find(app, id, action)?;
    for again in [false, true] {
        let conn = match connect(app, id, &name).await {
            Ok(c) => c,
            Err(e) => {
                if let Fault::SignIn(_) = e {
                    let _ = check(app, id, &name).await;
                }
                return Err(said(e));
            }
        };
        match conn.ask("tools/call", json!({"name": action, "arguments": input})).await {
            Ok(r) => return mcp::words(&r),
            Err(e) => {
                app.plugins.live.lock().unwrap().remove(&format!("{id}/{name}"));
                match e {
                    // The sign-in ran out early. Renew it once.
                    Fault::SignIn(_) if !again => {
                        edit(app, id, |p| {
                            if let Some(s) = p.services.get_mut(&name) && let Some(mut l) = s.login() {
                                l.until = 1;
                                s.keep_login(&l)?;
                            }
                            Ok(())
                        })?;
                    }
                    Fault::Say(ref s) if !again && s.starts_with("The connection has ended") => {}
                    e => return Err(said(e)),
                }
            }
        }
    }
    Err("The plugin could not be reached.".into())
}

fn said(e: Fault) -> String {
    match e {
        Fault::SignIn(_) => "The user has to sign in to this plugin again, under Plugins.".into(),
        Fault::Say(s) => s,
    }
}

// ---------- for the screen ----------

fn show(p: &Plugin) -> Value {
    let steps: Vec<&str> = p.services.values().map(Service::state).collect();
    let state = if !p.on { "off" } else if p.services.is_empty() || steps.iter().any(|s| *s == "ready") { "on" } else if !p.skills.is_empty() { "part" } else if steps.contains(&"broken") { "broken" } else if steps.iter().all(|s| *s == "closed") { "closed" } else { "step" };
    json!({"id": p.id, "key": p.key, "name": p.name, "about": p.about, "by": p.by, "topic": p.topic, "works": p.works, "who": p.who, "on": p.on, "state": state})
}

/// Plugins that waited for permission when the user asked to be told, and that work in this version.
pub fn news(app: &App) -> Vec<Value> {
    let told = app.store.settings()["tell"].clone();
    let told = told.as_array().filter(|t| !t.is_empty());
    told.map_or(vec![], |t| all().filter(|x| x.works != "w" && t.contains(&json!(x.key()))).map(|x| json!({"key": x.key(), "name": x.name})).collect())
}

pub fn describe(app: &App) -> Value {
    mine(app.store.root()).iter().map(show).collect()
}

fn whole(root: &Path, p: &Plugin) -> Value {
    let mut v = show(p);
    v["from"] = json!(p.from);
    v["skills"] = p.skills.iter().map(|s| json!({"id": format!("{}--{}", p.id, s.id), "name": s.name, "about": s.about})).collect();
    let files = folder(root, &p.id).join("files");
    v["services"] = p.services.iter().map(|(n, s)| {
        let has = s.values();
        json!({"name": n, "title": title(n), "url": s.url, "command": if s.command.is_empty() { String::new() } else { std::iter::once(&s.command).chain(&s.args).map(|a| fill(a, &s.needs.iter().map(|n| (n.clone(), format!("({n})"))).collect(), &files)).collect::<Vec<_>>().join(" ") },
            "state": s.state(), "problem": s.problem, "signed": !s.login.is_empty(), "github": s.url.contains(GITHUB), "needs": s.needs.iter().map(|k| json!({"key": k, "have": has.get(k).is_some_and(|v| !v.is_empty())})).collect::<Vec<_>>(),
            "tools": s.tools.iter().map(|t| { let id = t["name"].as_str().unwrap_or(""); json!({"id": id, "name": t["title"].as_str().or(t["annotations"]["title"].as_str()).map_or_else(|| title(id), Into::into), "about": t["description"].as_str().unwrap_or("").lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim().chars().take(180).collect::<String>(), "may": s.may(t)}) }).collect::<Vec<_>>()})
    }).collect();
    v
}

#[derive(Deserialize)]
pub struct Look {
    #[serde(default)]
    q: String,
    #[serde(default)]
    ok: String,
    #[serde(default)]
    topic: String,
    #[serde(default)]
    room: usize,
}

pub async fn list(State(app): State<Shared>, Query(q): Query<Look>) -> Json<Value> {
    let have: Vec<String> = mine(app.store.root()).into_iter().map(|p| p.key).collect();
    let words: Vec<String> = q.q.to_lowercase().split_whitespace().map(Into::into).collect();
    let (mut works, mut topics, mut found) = (Map::new(), Map::new(), Vec::new());
    let add = |m: &mut Map<String, Value>, k: &str| m[k] = json!(m.get(k).and_then(Value::as_u64).unwrap_or(0) + 1);
    for x in all() {
        if have.contains(&x.key()) {
            continue;
        }
        let (name, topic) = (x.name.to_lowercase(), q.topic.is_empty() || q.topic == x.topic);
        let text = format!("{name} {} {}", x.about.to_lowercase(), x.services);
        if !words.iter().all(|w| text.contains(w.as_str())) {
            continue;
        }
        works.entry(x.works).or_insert(json!(0));
        topics.entry(x.topic).or_insert(json!(0));
        if topic {
            add(&mut works, x.works);
        }
        let ok = q.ok.is_empty() || q.ok == x.works;
        if ok {
            add(&mut topics, x.topic);
        }
        if ok && topic {
            found.push((!words.iter().any(|w| name.contains(w.as_str())), x));
        }
    }
    found.sort_by_key(|(name, _)| *name); // stable: a hit in the name comes first
    let list: Vec<Value> = found.iter().take(q.room.max(PAGE)).map(|(_, x)| brief(x)).collect();
    Json(json!({"works": works, "topics": topics, "list": list, "found": found.len()}))
}

fn brief(x: &Item) -> Value {
    json!({"key": x.key(), "name": x.name, "about": x.about, "topic": x.topic, "works": x.works, "by": x.by(), "who": x.who, "services": x.services.split(';').filter(|s| !s.is_empty()).collect::<Vec<_>>(), "page": if x.place.starts_with('=') { String::new() } else { format!("https://github.com/{}", x.place.replace('@', "/tree/")) + &if x.folder.is_empty() { String::new() } else { format!("/{}", x.folder) } }})
}

#[derive(Deserialize)]
pub struct Id {
    id: String,
}

pub async fn one(State(app): State<Shared>, Query(q): Query<Id>) -> Answer {
    let p = read(app.store.root(), &q.id).ok_or("This plugin is no longer here.")?;
    Ok(Json(whole(app.store.root(), &p)))
}

#[derive(Deserialize)]
pub struct Pick {
    key: String,
}

pub async fn add(State(app): State<Shared>, Json(b): Json<Pick>) -> Answer {
    let x = all().find(|x| x.key() == b.key).filter(|x| x.works != "w").ok_or("This one can't be added yet.")?;
    if mine(app.store.root()).iter().any(|p| p.key == b.key) {
        return Err("You already have this plugin.".into());
    }
    let mut p = Plugin { key: x.key(), name: x.name.into(), about: x.about.into(), by: x.by(), topic: x.topic.into(), works: x.works.into(), who: x.who.into(), ..Default::default() };
    let mut files = Files::new();
    if let Some(url) = x.place.strip_prefix('=') {
        let s = service(&json!({"url": url})).ok_or("This one is not right in the list.")?;
        p.services.insert(slug(x.name), s);
        p.from = url.into();
    } else {
        let (place, version) = x.place.split_once('@').ok_or("This one is not right in the list.")?;
        p.from = format!("github.com/{place}{}, version {}", if x.folder.is_empty() { String::new() } else { format!("/{}", x.folder) }, &version[..7]);
        let base = std::env::var("NIJESHO_TEST_READY").unwrap_or("https://codeload.github.com".into());
        let bad = "It could not be downloaded. Check the internet and try again.";
        let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(15)).timeout(Duration::from_secs(600)).build().map_err(|e| e.to_string())?;
        let mut r = client.get(format!("{base}/{place}/tar.gz/{version}")).send().await.map_err(|_| bad)?;
        if r.status().as_u16() == 404 {
            return Err("The maker has taken this plugin away.".into());
        }
        if !r.status().is_success() {
            return Err(bad.into());
        }
        let mut data = Vec::new();
        while let Some(part) = r.chunk().await.map_err(|_| bad)? {
            data.extend_from_slice(&part);
            if data.len() > DOWNLOAD {
                return Err("This plugin is too large.".into());
            }
        }
        let folder = x.folder;
        files = tokio::task::spawn_blocking(move || untar(&data, folder)).await.map_err(|e| e.to_string())??;
    }
    let only: Vec<String> = x.only.split(';').filter(|s| !s.is_empty()).map(Into::into).collect();
    let p = tokio::task::block_in_place(|| keep(&app, p, files, &only))?;
    begin(&app, &p);
    changed(&app, &p.id)
}

/// Find out what each service wants. Programs on this PC wait for the user's yes.
fn begin(app: &Shared, p: &Plugin) {
    let names: Vec<String> = p.services.iter().filter(|(_, s)| ["new", "broken"].contains(&s.state())).map(|(n, _)| n.clone()).collect();
    let (app, id) = (app.clone(), p.id.clone());
    tokio::spawn(async move {
        for n in names {
            let _ = check(&app, &id, &n).await;
        }
    });
}

fn changed(app: &App, id: &str) -> Answer {
    let one = read(app.store.root(), id).map(|p| whole(app.store.root(), &p));
    Ok(Json(json!({"plugins": describe(app), "skills": crate::web::skill_list(app), "one": one, "id": id})))
}

pub async fn import(State(app): State<Shared>, body: Bytes) -> Answer {
    let p = tokio::task::block_in_place(|| keep(&app, Plugin::default(), unzip(&body)?, &[]))?;
    begin(&app, &p);
    changed(&app, &p.id)
}

fn claude_file() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("NIJESHO_TEST_CLAUDEAPP") {
        return Some(p.into());
    }
    let base = if cfg!(windows) { std::env::var_os("APPDATA").map(PathBuf::from)? } else { PathBuf::from(std::env::var_os("HOME")?).join(if cfg!(target_os = "macos") { "Library/Application Support" } else { ".config" }) };
    Some(base.join("Claude/claude_desktop_config.json"))
}

fn of_claude() -> BTreeMap<String, (Service, Value)> {
    let v: Value = claude_file().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    v["mcpServers"].as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), (service(v)?, v.clone())))).collect()
}

/// The plugins that Claude's desktop app has on this PC. It is only read, never changed.
pub async fn claude() -> Json<Value> {
    Json(of_claude().iter().map(|(n, (s, _))| json!({"name": n, "about": if s.command.is_empty() { s.url.clone() } else { format!("{} {}", s.command, s.args.join(" ")) }})).collect())
}

/// Words of a command line. Quotes keep words together.
fn cut(line: &str) -> Vec<String> {
    let (mut out, mut now, mut quote, mut any) = (Vec::new(), String::new(), None, false);
    for c in line.chars() {
        match quote {
            Some(q) if c == q => quote = None,
            None if c == '"' || c == '\'' => (quote, any) = (Some(c), true),
            None if c.is_whitespace() => if any || !now.is_empty() { out.push(std::mem::take(&mut now)); any = false },
            _ => now.push(c),
        }
    }
    if any || !now.is_empty() {
        out.push(now);
    }
    out
}

#[derive(Deserialize)]
pub struct Own {
    #[serde(default)]
    name: String,
    #[serde(default)]
    about: String,
    #[serde(default)]
    address: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    claude: String, // a name from Claude's desktop app
}

pub async fn own(State(app): State<Shared>, Json(b): Json<Own>) -> Answer {
    let line = b.address.trim();
    let mut s = if !b.claude.is_empty() {
        of_claude().remove(&b.claude).ok_or("It is no longer in Claude's list.")?.0
    } else if line.contains("://") {
        if !mcp::fine(line) {
            return Err("This address is not safe. It has to start with https://, unless it is in your own network.".into());
        }
        Service { url: line.into(), ..Default::default() }
    } else {
        let mut w = cut(line).into_iter();
        Service { command: w.next().ok_or("Give the address or the command.")?, args: w.collect(), ..Default::default() }
    };
    let name = if b.claude.is_empty() { b.name.trim() } else { &b.claude };
    if name.is_empty() {
        return Err("Give the plugin a name.".into());
    }
    if !b.key.trim().is_empty() && !s.url.is_empty() {
        s.headers.insert("Authorization".into(), "Bearer ${KEY}".into());
        s.needs = vec!["KEY".into()];
        s.has = vault::close(&json!({"KEY": b.key.trim()}).to_string())?;
    }
    if !s.command.is_empty() {
        // What stands open in a file of another program is locked here.
        let (open, mut has) = (std::mem::take(&mut s.env), BTreeMap::new());
        for (k, v) in open {
            s.env.insert(k.clone(), format!("${{{k}}}"));
            has.insert(k, v);
        }
        if !has.is_empty() {
            s.needs = has.keys().cloned().collect();
            s.has = vault::close(&serde_json::to_string(&has).unwrap())?;
        }
    }
    let p = Plugin { name: title(name).chars().take(60).collect(), about: b.about.trim().chars().take(300).collect(), by: "Added by you".into(), who: "me".into(), services: [(slug(name), s)].into(), ..Default::default() };
    let p = tokio::task::block_in_place(|| keep(&app, p, vec![], &[]))?;
    begin(&app, &p);
    changed(&app, &p.id)
}

#[derive(Deserialize)]
pub struct Act {
    id: String,
    act: String,
    #[serde(default)]
    service: String,
    #[serde(default)]
    tool: String,
    #[serde(default)]
    value: Value,
}

pub async fn change(State(app): State<Shared>, Json(b): Json<Act>) -> Answer {
    let at = |p: &mut Plugin, f: &mut dyn FnMut(&mut Service) -> Result<(), String>| f(p.services.get_mut(&b.service).ok_or("This plugin has no such service.")?);
    match b.act.as_str() {
        "on" => {
            let on = b.value == json!(true);
            edit(&app, &b.id, |p| { p.on = on; Ok(()) })?;
            if !on {
                forget(&app, &b.id);
            }
        }
        "drop" => {
            let p = read(app.store.root(), &b.id).ok_or("This plugin is no longer here.")?;
            forget(&app, &b.id);
            tokio::time::sleep(Duration::from_millis(if cfg!(windows) && p.services.values().any(|s| !s.command.is_empty()) { 600 } else { 0 })).await; // Windows keeps the files of a running program
            std::fs::remove_dir_all(folder(app.store.root(), &p.id)).map_err(|_| "Its files are still in use. Try again in a moment.")?;
            app.store.log("skill", &format!("Removed the plugin {}", p.name), "You");
            app.tell(json!({"t": "plugin", "id": b.id}));
        }
        "may" => {
            let v = b.value.as_str().filter(|v| ["always", "ask", "never"].contains(v)).ok_or("Choose Always, Ask first or Never.")?.to_string();
            edit(&app, &b.id, |p| at(p, &mut |s| { s.may.insert(b.tool.clone(), v.clone()); Ok(()) }))?;
        }
        "keys" => {
            edit(&app, &b.id, |p| at(p, &mut |s| {
                let mut has = s.values();
                for (k, v) in b.value.as_object().into_iter().flatten().filter(|(k, _)| s.needs.contains(k)) {
                    has.insert(k.clone(), v.as_str().unwrap_or("").trim().into());
                }
                s.has = vault::close(&serde_json::to_string(&has).unwrap())?;
                s.problem.clear();
                Ok(())
            }))?;
            check_if_ready(&app, &b).await?;
        }
        // A service that has no sign-in for this app may still take a key.
        "key" => {
            let key = b.value.as_str().unwrap_or("").trim().to_string();
            if key.is_empty() {
                return Err("Paste the key first.".into());
            }
            edit(&app, &b.id, |p| at(p, &mut |s| {
                s.headers.insert("Authorization".into(), "Bearer ${KEY}".into());
                if !s.needs.contains(&"KEY".to_string()) {
                    s.needs.push("KEY".into());
                }
                let mut has = s.values();
                has.insert("KEY".into(), key.clone());
                s.has = vault::close(&serde_json::to_string(&has).unwrap())?;
                s.login.clear();
                s.problem.clear();
                Ok(())
            }))?;
            check_if_ready(&app, &b).await?;
        }
        "trust" => {
            edit(&app, &b.id, |p| at(p, &mut |s| { s.trusted = true; Ok(()) }))?;
            check_if_ready(&app, &b).await?;
        }
        "check" => { check(&app, &b.id, &b.service).await?; }
        "sign" => {
            let said = check(&app, &b.id, &b.service).await?;
            let s = read(app.store.root(), &b.id).and_then(|mut p| p.services.remove(&b.service)).ok_or("This plugin has no such service.")?;
            if s.problem == "SIGN_IN" {
                let state = random(24);
                let back = format!("http://127.0.0.1:{}/login/plugin", app.port);
                match mcp::sign_in(&s.url, &said, &s.scopes, &back, &state).await {
                    Ok((address, login)) => {
                        let mut w = app.plugins.waiting.lock().unwrap();
                        w.retain(|_, x| x.3.elapsed() < Duration::from_secs(600) && (x.0 != b.id || x.1 != b.service));
                        w.insert(state, (b.id.clone(), b.service.clone(), login, Instant::now()));
                        drop(w);
                        window::browse(&address);
                        let mut out = changed(&app, &b.id)?;
                        out["address"] = json!(address);
                        return Ok(out);
                    }
                    Err(e) => { edit(&app, &b.id, |p| at(p, &mut |s| { s.problem = e.clone(); Ok(()) }))?; }
                }
            }
        }
        "out" => {
            edit(&app, &b.id, |p| at(p, &mut |s| { s.login.clear(); s.has.clear(); s.tools.clear(); (s.ready, s.problem) = (false, if s.needs.is_empty() { "SIGN_IN" } else { "" }.into()); Ok(()) }))?;
            forget(&app, &b.id);
        }
        _ => return Err("Unknown request.".into()),
    }
    changed(&app, &b.id)
}

async fn check_if_ready(app: &Shared, b: &Act) -> Result<(), String> {
    let go = read(app.store.root(), &b.id).and_then(|p| p.services.get(&b.service).map(|s| !s.missing() && (s.command.is_empty() || s.trusted))).unwrap_or(false);
    if go {
        check(app, &b.id, &b.service).await?;
    }
    Ok(())
}

/// The user's browser comes back here after signing in.
pub async fn back(State(app): State<Shared>, Query(q): Query<HashMap<String, String>>) -> Html<String> {
    let result = finish(&app, &q).await;
    let (title, text) = match &result {
        Ok(name) => ("You are signed in".to_string(), format!("Nijesho can now use {name}. You can close this page.")),
        Err(e) => ("Signing in did not work".into(), e.clone()),
    };
    app.tell(json!({"t": "plugin", "signed": result.is_ok(), "text": text}));
    let safe = text.replace('&', "&amp;").replace('<', "&lt;");
    Html(format!("<!doctype html><meta charset=utf-8><title>Nijesho</title><body style=\"font:18px system-ui;display:grid;place-content:center;min-height:90vh;text-align:center\"><h1>{title}</h1><p>{safe}</p>"))
}

async fn finish(app: &Shared, q: &HashMap<String, String>) -> Result<String, String> {
    let state = q.get("state").ok_or("This sign-in did not start in Nijesho.")?;
    let (id, name, mut login, at) = app.plugins.waiting.lock().unwrap().remove(state).ok_or("This sign-in did not start in Nijesho, or it was already used.")?;
    if at.elapsed() > Duration::from_secs(600) {
        return Err("The sign-in took too long. Start again in Nijesho.".into());
    }
    if q.get("iss").is_some_and(|i| !login.issuer.is_empty() && *i != login.issuer) {
        return Err("Another service answered than the one you signed in to. Start again in Nijesho.".into());
    }
    let code = q.get("code").ok_or("You did not finish the sign-in, so nothing was changed.")?;
    login.finish(code).await?;
    let p = edit(app, &id, |p| p.services.get_mut(&name).ok_or("This plugin has no such service.")?.keep_login(&login))?;
    check(app, &id, &name).await?;
    app.store.log("out", &format!("Signed in to {}", p.name), "You");
    let s = read(app.store.root(), &id).and_then(|mut p| p.services.remove(&name)).unwrap_or_default();
    if s.ready { Ok(p.name) } else { Err(if s.problem == "SIGN_IN" { "The service did not accept the sign-in.".into() } else { s.problem }) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_is_whole() {
        let mut seen = std::collections::HashSet::new();
        for x in all() {
            assert!(["y", "p", "a", "r", "s", "w"].contains(&x.works) && !x.about.is_empty() && seen.insert(x.key()), "{} {}", x.name, x.key());
            assert!(x.place.starts_with("=https://") || x.place.split_once('@').is_some_and(|(_, v)| v.len() == 40), "{}", x.name);
        }
        assert!(seen.len() > 1500);
    }

    #[test]
    fn a_plugin_is_read_from_its_files() {
        let f = |n: &str, t: &str| (n.to_string(), t.as_bytes().to_vec());
        let files = vec![f(".claude-plugin/plugin.json", "{}"), f("skills/a-b/SKILL.md", "---\nname: x\ndescription: Does it\n---\nBody"), f("commands/run.md", "# Run\nRuns it"), f("docs/SKILL.md", "no"), f("commands/README.md", "no")];
        let p = parts(&files, &json!({}), &[]);
        assert_eq!(p.iter().map(|p| (p.name.as_str(), p.about.as_str())).collect::<Vec<_>>(), [("A b", "Does it"), ("Run", "Runs it")]);
        assert_eq!(parts(&files, &json!({}), &["docs".into()])[0].file, "docs/SKILL.md");
        let s = services(&json!({"mcpServers": {"one": {"command": "npx", "args": ["-y", "x"], "env": {"K": "${MY_KEY}", "D": "${DIR:-here}"}}, "two": {"type": "http", "url": "https://mcp.figma.com/mcp"}, "bad": {}}}));
        assert_eq!((s.len(), s["one"].needs.clone(), s["one"].state(), s["two"].state()), (2, vec!["MY_KEY".to_string()], "trust", "closed"));
        assert_eq!(fill("${MY_KEY}-${DIR:-here}", &[("MY_KEY".into(), "k".into())].into(), Path::new("/x")), "k-here");
        assert_eq!(cut(r#"npx -y "a b" 'c'"#), ["npx", "-y", "a b", "c"]);
        let schema = json!({"type": "object", "title": "T", "properties": {"title": {"type": "string", "title": "X"}}});
        assert_eq!(lean(&schema, false), json!({"type": "object", "properties": {"title": {"type": "string"}}}));
    }
}
