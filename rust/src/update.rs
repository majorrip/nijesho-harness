//! Updates. An update is one file: a line that says what it is, a signature, a line of JSON, and the installer.
//! The signature covers the JSON, and the JSON holds the fingerprint of the installer, so nothing runs on this PC that was
//! not signed with our own key. packaging/sign.py makes these files. "latest" at the update address is the same file
//! without the installer, so looking for a new version costs less than a kilobyte.
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use axum::{Json, body::Body, extract::State};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::{Signature, VerifyingKey};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

use crate::{shell, store::{now, write_private}, web::{App, Answer, Shared}, window};

const MARK: &str = "NIJESHO UPDATE 1";
const MOST: u64 = 1_000_000_000;
const DAY: Duration = Duration::from_secs(24 * 3600);
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Where new versions are. Empty until there is such a place, and then only updates from a file work.
fn address() -> String {
    #[cfg(debug_assertions)]
    if let Ok(a) = std::env::var("NIJESHO_TEST_UPDATE") {
        return a;
    }
    include_str!("../../packaging/update-address.txt").trim().trim_end_matches('/').to_string()
}

/// The public halves of the keys that may sign an update. The second is a spare, for when the first is lost.
fn keys() -> Vec<VerifyingKey> {
    #[allow(unused_mut)]
    let mut text = include_str!("../../packaging/update-keys.txt").to_string();
    #[cfg(debug_assertions)]
    if let Ok(k) = std::env::var("NIJESHO_TEST_UPDATE_KEY") {
        text = k;
    }
    text.lines().filter_map(|l| VerifyingKey::from_bytes(&STANDARD.decode(l.split('#').next()?.trim()).ok()?.try_into().ok()?).ok()).collect()
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Head {
    version: String,
    size: u64,
    sha256: String,
    file: String,
    #[serde(default)]
    news: Vec<String>,
}

/// What this copy remembers between two versions.
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Kept {
    /// The version that last ran here.
    ran: String,
    /// The user went back from this one, so it is not offered by itself again.
    skip: String,
    checked: u64,
}

#[derive(Default)]
pub struct Updates {
    /// at: "" nothing, look, found, load, ready, go
    state: Mutex<Value>,
    busy: tokio::sync::Mutex<()>,
}

fn numbers(v: &str) -> Option<[u64; 3]> {
    let n: Vec<u64> = v.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    n.try_into().ok()
}

fn newer(v: &str, than: &str) -> bool {
    matches!((numbers(v), numbers(than)), (Some(a), Some(b)) if a > b)
}

/// Check the three lines in front of an update.
fn open(mark: &str, signature: &str, text: &str, keys: &[VerifyingKey]) -> Result<Head, String> {
    if mark.trim_end() != MARK {
        return Err("This is not an update for Nijesho Harness.".into());
    }
    let sign = STANDARD.decode(signature.trim()).ok().and_then(|s| Signature::from_slice(&s).ok());
    let text = text.trim_end_matches(['\r', '\n']);
    if !sign.is_some_and(|s| keys.iter().any(|k| k.verify_strict(text.as_bytes(), &s).is_ok())) {
        return Err("This update does not come from Nijesho Solutions, or it was changed on the way. It was not used.".into());
    }
    let head: Head = serde_json::from_str(text).map_err(|_| "This update cannot be read.")?;
    let good_name = !head.file.is_empty() && head.file.chars().all(|c| c.is_ascii_alphanumeric() || "-._".contains(c));
    if numbers(&head.version).is_none() || head.size > MOST || !good_name {
        return Err("This update cannot be read.".into());
    }
    Ok(head)
}

/// Read an update from start to end and check all of it. With `to`, the installer in it is written there.
async fn check(path: &Path, to: Option<&Path>) -> Result<Head, String> {
    let cut = |_| "This update is damaged. Get it again.".to_string();
    let file = tokio::fs::File::open(path).await.map_err(|_| "The update is no longer here. Get it again.")?;
    let mut r = BufReader::with_capacity(1 << 20, file);
    let mut lines = [String::new(), String::new(), String::new()];
    for l in &mut lines {
        (&mut r).take(200_000).read_line(l).await.map_err(|_| "This is not an update for Nijesho Harness.")?;
    }
    let head = open(&lines[0], &lines[1], &lines[2], &keys())?;
    let mut out = match to {
        Some(p) => Some(tokio::fs::File::create(p).await.map_err(|_| "The update could not be saved. The disk may be full.")?),
        None => None,
    };
    let (mut sum, mut size, mut part) = (Sha256::new(), 0, vec![0; 1 << 20]);
    loop {
        let n = r.read(&mut part).await.map_err(cut)?;
        if n == 0 {
            break;
        }
        sum.update(&part[..n]);
        size += n as u64;
        if let Some(f) = &mut out {
            f.write_all(&part[..n]).await.map_err(|_| "The update could not be saved. The disk may be full.")?;
        }
    }
    if let Some(mut f) = out {
        f.flush().await.map_err(|_| "The update could not be saved. The disk may be full.")?;
    }
    let print: String = sum.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if size != head.size || print != head.sha256 {
        if let Some(p) = to {
            let _ = std::fs::remove_file(p);
        }
        return Err("This update is damaged. Get it again.".into());
    }
    Ok(head)
}

fn place(app: &App) -> PathBuf {
    app.store.root().join("updates")
}

fn got(app: &App) -> PathBuf {
    place(app).join("ready.nijesho")
}

fn kept(app: &App) -> Kept {
    std::fs::read(place(app).join("state.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

fn keep(app: &App, f: impl FnOnce(&mut Kept)) {
    let mut k = kept(app);
    f(&mut k);
    let _ = std::fs::create_dir_all(place(app));
    let _ = write_private(&place(app).join("state.json"), &serde_json::to_vec(&k).unwrap_or_default());
}

/// The folder of an installed copy. One from the zip, or on another system, cannot replace itself.
fn home() -> Option<PathBuf> {
    let folder = std::env::current_exe().ok()?.parent()?.to_path_buf();
    (cfg!(windows) && folder.join("uninstall.exe").exists()).then_some(folder)
}

/// The version that "Go back" leads to.
fn before() -> Option<String> {
    let folder = home()?.join("before");
    let v = std::fs::read_to_string(folder.join("version.txt")).ok()?.trim().to_string();
    (numbers(&v).is_some() && folder.join("Nijesho Harness.exe").exists()).then_some(v)
}

pub fn describe(app: &App) -> Value {
    let mut v = app.updates.state.lock().unwrap().clone();
    if v.is_null() {
        v = json!({"at": ""});
    }
    v["version"] = json!(VERSION);
    v["place"] = json!(!address().is_empty());
    v["installed"] = json!(home().is_some());
    v["before"] = json!(before());
    v["checked"] = json!(kept(app).checked);
    v
}

fn set(app: &App, v: Value) {
    *app.updates.state.lock().unwrap() = v;
    app.tell(json!({"t": "update", "update": describe(app)}));
}

fn found(at: &str, h: &Head) -> Value {
    json!({"at": at, "to": h.version, "news": h.news, "size": h.size})
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(60)).build().map_err(|e| e.to_string())
}

/// Ask the update address for the newest version. Nothing about this PC or its user is sent.
async fn look(app: &App) -> Result<Option<Head>, String> {
    let base = address();
    if base.is_empty() {
        return Err("There is no address for updates yet. You can update from a file.".into());
    }
    let no = "The update address did not answer. Check the internet connection and try again.";
    let res = client()?.get(format!("{base}/latest")).timeout(Duration::from_secs(30)).send().await.map_err(|_| no)?;
    if !res.status().is_success() || res.content_length().is_some_and(|n| n > 200_000) {
        return Err(no.into());
    }
    let mut text = Vec::new();
    let mut parts = res.bytes_stream();
    while let Some(p) = parts.next().await {
        text.extend_from_slice(&p.map_err(|_| no)?);
        if text.len() > 200_000 {
            return Err(no.into());
        }
    }
    let text = String::from_utf8(text).map_err(|_| no)?;
    let mut l = text.splitn(3, '\n');
    let head = open(l.next().unwrap_or(""), l.next().unwrap_or(""), l.next().unwrap_or(""), &keys())?;
    keep(app, |k| k.checked = now() as u64);
    Ok(newer(&head.version, VERSION).then_some(head))
}

async fn download(app: &App, head: &Head) -> Result<(), String> {
    let cut = "The download was interrupted. Try again.";
    let res = client()?.get(format!("{}/{}", address(), head.file)).send().await.ok().filter(|r| r.status().is_success()).ok_or("The download did not start. Check the internet connection and try again.")?;
    let part = place(app).join("part");
    std::fs::create_dir_all(place(app)).map_err(|_| "The update could not be saved. The disk may be full.")?;
    let mut file = tokio::fs::File::create(&part).await.map_err(|_| "The update could not be saved. The disk may be full.")?;
    let (mut stream, mut size, mut shown) = (res.bytes_stream(), 0u64, 101);
    while let Some(p) = stream.next().await {
        let p = p.map_err(|_| cut)?;
        size += p.len() as u64;
        if size > head.size + 300_000 {
            return Err(cut.into());
        }
        file.write_all(&p).await.map_err(|_| "The update could not be saved. The disk may be full.")?;
        let pct = (size * 100 / head.size.max(1)).min(100);
        if pct != shown {
            shown = pct;
            let mut v = found("load", head);
            v["pct"] = json!(pct);
            set(app, v);
        }
    }
    file.flush().await.map_err(|_| "The update could not be saved. The disk may be full.")?;
    drop(file);
    take(app, &part).await.map(|_| ())
}

/// Check a file that came in, and keep it as the update that is ready.
async fn take(app: &App, part: &Path) -> Result<Head, String> {
    let head = match check(part, None).await {
        Ok(h) if newer(&h.version, VERSION) => Ok(h),
        Ok(h) => Err(format!("This is version {}. You already have version {VERSION}.", h.version)),
        Err(e) => Err(e),
    };
    match head {
        Ok(h) => {
            std::fs::rename(part, got(app)).map_err(|_| "The update could not be saved. The disk may be full.")?;
            app.store.log("update", &format!("Version {} is ready to install", h.version), "You");
            set(app, found("ready", &h));
            Ok(h)
        }
        Err(e) => {
            let _ = std::fs::remove_file(part);
            Err(e)
        }
    }
}

/// Look for a new version, and with `get` also download it.
async fn find(app: &App, get: bool) -> Result<(), String> {
    let _one = app.updates.busy.try_lock().map_err(|_| "Nijesho is already busy with an update.")?;
    let was = app.updates.state.lock().unwrap().clone();
    set(app, json!({"at": "look"}));
    let head = match look(app).await {
        Ok(h) => h,
        Err(e) => {
            set(app, was);
            return Err(e);
        }
    };
    let Some(head) = head else {
        set(app, json!({"at": "", "new": true}));
        return Ok(());
    };
    if was["at"] == "ready" && was["to"] == json!(head.version) {
        set(app, was);
        return Ok(());
    }
    set(app, found("found", &head));
    if get && let Err(e) = download(app, &head).await {
        let _ = std::fs::remove_file(place(app).join("part"));
        set(app, found("found", &head));
        return Err(e);
    }
    Ok(())
}

/// Runs beside the app: tells about a finished update, then looks once a day if the user wants that.
pub async fn watch(app: Shared) {
    let ran = kept(&app).ran;
    if ran != VERSION {
        if !ran.is_empty() {
            app.store.log("update", &format!("Changed from version {ran} to {VERSION}"), "You");
            *app.updates.state.lock().unwrap() = json!({"at": "", "from": ran});
        }
        keep(&app, |k| k.ran = VERSION.into());
    }
    let _ = std::fs::remove_file(place(&app).join("Setup.exe"));
    let _ = std::fs::remove_file(place(&app).join("part"));
    if got(&app).exists() {
        match check(&got(&app), None).await {
            Ok(h) if newer(&h.version, VERSION) => set(&app, found("ready", &h)),
            _ => { let _ = std::fs::remove_file(got(&app)); }
        }
    }
    let mut wait = Duration::from_secs(60);
    loop {
        tokio::time::sleep(wait).await;
        wait = Duration::from_secs(3600);
        let k = kept(&app);
        let idle = matches!(app.updates.state.lock().unwrap()["at"].as_str(), None | Some(""));
        if address().is_empty() || !idle || app.store.settings()["updateAuto"] == json!(false) || (now() as u64) < k.checked + DAY.as_millis() as u64 {
            continue;
        }
        if let Ok(Some(h)) = look(&app).await && h.version != k.skip {
            let _ = find(&app, home().is_some()).await;
        }
    }
}

#[derive(Deserialize)]
pub struct Ask {
    does: String,
}

pub async fn change(State(app): State<Shared>, Json(b): Json<Ask>) -> Answer {
    match b.does.as_str() {
        "look" => find(&app, false).await?,
        "get" => find(&app, true).await?,
        "drop" => {
            let _ = std::fs::remove_file(got(&app));
            set(&app, json!({"at": ""}));
        }
        "install" => install(&app).await?,
        "back" => back(&app)?,
        _ => return Err("That is not possible.".into()),
    }
    Ok(Json(describe(&app)))
}

/// An update that the user chose from a folder or a USB stick.
pub async fn file(State(app): State<Shared>, body: Body) -> Answer {
    let _one = app.updates.busy.try_lock().map_err(|_| "Nijesho is already busy with an update.")?;
    std::fs::create_dir_all(place(&app)).map_err(|_| "The update could not be saved. The disk may be full.")?;
    let part = place(&app).join("part");
    let mut out = tokio::fs::File::create(&part).await.map_err(|_| "The update could not be saved. The disk may be full.")?;
    let (mut stream, mut size) = (body.into_data_stream(), 0);
    while let Some(p) = stream.next().await {
        let p = p.map_err(|_| "The file could not be read.")?;
        size += p.len() as u64;
        if size > MOST {
            return Err("This is not an update for Nijesho Harness.".into());
        }
        out.write_all(&p).await.map_err(|_| "The update could not be saved. The disk may be full.")?;
    }
    out.flush().await.map_err(|_| "The update could not be saved. The disk may be full.")?;
    drop(out);
    take(&app, &part).await?;
    Ok(Json(describe(&app)))
}

fn free(app: &App) -> Result<PathBuf, String> {
    let home = home().ok_or("This copy was not put here by the installer, so it cannot replace itself. Run the newest installer, or unpack the newest zip. Your chats stay.")?;
    if app.working() {
        return Err("Nijesho is still working on an answer or an agent is running. Wait until it is done, or stop it first.".into());
    }
    Ok(home)
}

async fn install(app: &Shared) -> Result<(), String> {
    let _one = app.updates.busy.try_lock().map_err(|_| "Nijesho is already busy with an update.")?;
    let home = free(app)?;
    let setup = place(app).join("Setup.exe");
    let head = check(&got(app), Some(&setup)).await?;
    if !newer(&head.version, VERSION) {
        return Err(format!("You already have version {VERSION}."));
    }
    app.store.log("update", &format!("Started the update to version {}", head.version), "You");
    keep(app, |k| k.skip.clear());
    set(app, found("go", &head));
    // The installer keeps this version in the folder "before", and that file says which one it is.
    let _ = std::fs::write(home.join("version.txt"), VERSION);
    leave(app, std::process::Command::new(&setup).args(["/S", "/UPDATE"]))
}

fn back(app: &Shared) -> Result<(), String> {
    let home = free(app)?;
    let to = before().ok_or("The version before is no longer on this PC.")?;
    app.store.log("update", &format!("Went back to version {to}"), "You");
    let _ = std::fs::remove_file(got(app));
    keep(app, |k| k.skip = VERSION.into());
    leave(app, std::process::Command::new(home.join("uninstall.exe")).args(["/S", "/BACK"]))
}

/// Start the program that replaces this one, and end.
fn leave(app: &Shared, command: &mut std::process::Command) -> Result<(), String> {
    if let Err(e) = command.current_dir(std::env::temp_dir()).spawn() {
        set(app, json!({"at": ""}));
        return Err(format!("Windows did not start the update: {e}"));
    }
    tokio::spawn(async {
        tokio::time::sleep(Duration::from_millis(600)).await; // so that the page still gets its answer
        shell::send(shell::Ask::Quit);
        tokio::time::sleep(Duration::from_secs(4)).await;
        let _ = std::fs::remove_file(window::data_folder().join("session"));
        std::process::exit(0);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn versions() {
        assert!(newer("0.10.0", "0.9.9") && newer("1.0.0", "0.99.0"));
        assert!(!newer("1.0.0", "1.0.0") && !newer("0.9.0", "1.0.0") && !newer("2", "1.0.0") && !newer("1.0.0-x", "0.1.0"));
    }

    #[test]
    fn only_our_signature() {
        let (ours, other) = (SigningKey::from_bytes(&[7; 32]), SigningKey::from_bytes(&[8; 32]));
        let text = r#"{"version":"9.0.0","size":3,"sha256":"00","file":"a.nijesho"}"#;
        let sign = |k: &SigningKey, t: &str| STANDARD.encode(k.sign(t.as_bytes()).to_bytes());
        let keys = [ours.verifying_key()];
        assert!(open(MARK, &sign(&ours, text), text, &keys).is_ok());
        assert!(open(MARK, &sign(&other, text), text, &keys).is_err());
        assert!(open(MARK, &sign(&ours, text), &text.replace("9.0", "9.1"), &keys).is_err());
        assert!(open(MARK, "", text, &keys).is_err());
        let up = text.replace("a.nijesho", "../a");
        assert!(open(MARK, &sign(&ours, &up), &up, &keys).is_err());
    }

    #[test]
    fn real_keys_are_there() {
        assert_eq!(keys().len(), 2);
    }
}
