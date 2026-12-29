//! The files the assistant can work with: one folder on this computer.
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::UNIX_EPOCH;

use regex::Regex;
use serde_json::{Value, json};
use unicode_normalization::UnicodeNormalization;

use crate::{bijoy, scan, office, pdf};

static TEXT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.(txt|md|csv|tsv|json|xml|html?|css|m?js|ts|tsx|jsx|py|sql|java|c|h|cpp|cs|go|rs|php|rb|sh|bat|ps1|ya?ml|toml|ini|log)$").unwrap());
static OTHER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.(docx|xlsx|pptx|pdf|jpe?g|png|webp|bmp)$").unwrap());
const SKIP: [&str; 6] = ["node_modules", "__pycache__", "venv", "dist", "build", "target"];
const MAX_FILES: usize = 2000;
const MAX_SIZE: u64 = 50_000_000;

pub fn is_text(path: &str) -> bool {
    TEXT.is_match(path)
}

/// A file that the app can read.
pub fn known(path: &str) -> bool {
    TEXT.is_match(path) || OTHER.is_match(path)
}

pub fn ends(path: &str, ending: &str) -> bool {
    path.to_lowercase().ends_with(ending)
}

#[derive(Clone, Copy, PartialEq)]
struct Meta {
    size: u64,
    version: u64,
}

pub struct Workspace {
    pub folder: PathBuf,
    pub name: String,
    pub left_out: usize,
    files: BTreeMap<String, Meta>,
    texts: HashMap<String, (u64, String)>,
    /// Several older chats share one folder. Then only the files of this chat are listed. Names that are asked for still count,
    /// so that nothing is overwritten without a question.
    only: Option<HashSet<String>>,
}

impl Workspace {
    pub fn open(folder: &Path) -> Result<Self, String> {
        let folder = folder.canonicalize().map_err(|_| "That folder could not be opened.")?;
        if !folder.is_dir() {
            return Err("That is not a folder.".into());
        }
        let name = folder.file_name().map_or_else(|| folder.display().to_string(), |n| n.to_string_lossy().into_owned());
        let mut ws = Workspace { name, folder, left_out: 0, files: BTreeMap::new(), texts: HashMap::new(), only: None };
        ws.refresh();
        Ok(ws)
    }

    /// Look at the folder again, because other programs may have changed it.
    pub fn refresh(&mut self) {
        let (mut files, mut left, mut todo) = (BTreeMap::new(), 0, vec![(self.folder.clone(), String::new())]);
        while let Some((dir, base)) = todo.pop() {
            let Ok(list) = fs::read_dir(&dir) else { continue };
            for entry in list.flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                // Links are skipped: they could lead out of the folder that the user chose.
                let Ok(kind) = entry.file_type() else { continue };
                if name.starts_with('.') || name.starts_with("~$") || kind.is_symlink() {
                    continue;
                }
                if kind.is_dir() {
                    if !SKIP.contains(&name.as_str()) && base.matches('/').count() < 12 {
                        todo.push((entry.path(), format!("{base}{name}/")));
                    }
                } else if TEXT.is_match(&name) || OTHER.is_match(&name) {
                    match entry.metadata() {
                        Ok(m) if m.len() <= MAX_SIZE && files.len() < MAX_FILES => {
                            files.insert(format!("{base}{name}"), stamp(&m));
                        }
                        _ => left += 1,
                    }
                }
            }
        }
        (self.files, self.left_out) = (files, left);
    }

    pub fn paths(&self) -> Vec<String> {
        self.files.keys().filter(|p| self.listed(p)).cloned().collect()
    }

    pub fn list_only(&mut self, mine: impl Fn(&str) -> bool) {
        self.only = Some(self.files.keys().filter(|p| mine(p)).cloned().collect());
    }

    fn listed(&self, path: &str) -> bool {
        self.only.as_ref().is_none_or(|o| o.contains(path))
    }

    pub fn has(&self, path: &str) -> bool {
        self.files.contains_key(path)
    }

    pub fn total_size(&self) -> u64 {
        self.files.values().map(|m| m.size).sum()
    }

    pub fn version(&self, path: &str) -> u64 {
        self.files.get(path).map_or(0, |m| m.version)
    }

    pub fn read(&self, path: &str) -> Result<Vec<u8>, String> {
        if !self.has(path) {
            return Err(format!("There is no file called \"{path}\"."));
        }
        fs::read(self.folder.join(path)).map_err(|_| format!("{path} could not be read. It may be open in another program."))
    }

    pub fn describe(&self) -> Value {
        let files: Vec<_> = self.files.iter().filter(|(p, _)| self.listed(p)).map(|(p, m)| json!({"path": p, "size": m.size, "version": m.version.to_string()})).collect();
        json!({"name": self.name, "left": self.left_out, "files": files})
    }

    /// Find a file from what the model wrote, which may lack the folder or differ in capitals.
    pub fn find(&self, path: &str) -> Result<String, String> {
        let clean = tidy(path);
        if self.has(&clean) {
            return Ok(clean);
        }
        let low = clean.to_lowercase();
        let tail = format!("/{low}");
        let hits: Vec<_> = self.files.keys().filter(|p| { let p = p.to_lowercase(); p == low || p.ends_with(&tail) }).collect();
        if let [one] = hits[..] {
            return Ok(one.clone());
        }
        let shown: Vec<_> = self.paths().into_iter().take(100).collect();
        Err(format!("There is no file called \"{clean}\". The files are: {}", shown.join(", ")))
    }

    pub fn text(&mut self, path: &str) -> Result<String, String> {
        let version = self.version(path);
        if let Some((v, t)) = self.texts.get(path)
            && *v == version
        {
            return Ok(t.clone());
        }
        let text = to_text(path, &self.read(path)?)?;
        self.texts.insert(path.into(), (version, text.clone()));
        Ok(text)
    }

    /// Save a file and return what it held before.
    pub fn write(&mut self, path: &str, data: &[u8]) -> Result<Option<Vec<u8>>, String> {
        let old = if self.has(path) || self.folder.join(path).exists() { Some(fs::read(self.folder.join(path)).map_err(|_| format!("{path} could not be read. It may be open in another program."))?) } else { None };
        self.put(path, data)?;
        Ok(old)
    }

    pub fn remove(&mut self, path: &str) -> Result<(), String> {
        fs::remove_file(inside(&self.folder, path)?).map_err(|_| format!("{path} could not be deleted. It may be open in another program."))?;
        self.files.remove(path);
        Ok(())
    }

    fn put(&mut self, path: &str, data: &[u8]) -> Result<(), String> {
        let target = inside(&self.folder, path)?;
        // Written beside the old file and then swapped, so that a crash never leaves half a file.
        let part = target.with_file_name(format!(".{}.part", target.file_name().unwrap_or_default().to_string_lossy()));
        let done = fs::File::create(&part).and_then(|mut f| { f.write_all(data)?; f.sync_all() }).and_then(|()| fs::rename(&part, &target));
        if done.is_err() {
            let _ = fs::remove_file(&part);
            return Err(format!("{path} could not be saved. It may be open in another program, or the folder may be read-only."));
        }
        if let Ok(m) = fs::metadata(&target) {
            self.files.insert(path.into(), stamp(&m));
            if let Some(o) = &mut self.only {
                o.insert(path.into());
            }
        }
        Ok(())
    }
}

fn stamp(m: &fs::Metadata) -> Meta {
    let time = m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos() as u64);
    Meta { size: m.len(), version: time ^ m.len().rotate_left(40) }
}

/// The place on disk for a path, after making its folders and checking that they are really inside the chosen folder.
fn inside(root: &Path, path: &str) -> Result<PathBuf, String> {
    let bad = || format!("{path} cannot be saved there.");
    let target = root.join(safe_path(path)?);
    let parent = target.parent().ok_or_else(bad)?;
    // The nearest folder that exists is checked before anything is made below it.
    let near = parent.ancestors().find(|p| p.exists()).ok_or_else(bad)?;
    if !near.canonicalize().map_err(|_| bad())?.starts_with(root) || target.is_symlink() {
        return Err(bad());
    }
    fs::create_dir_all(parent).map_err(|_| bad())?;
    Ok(target)
}

pub fn to_text(path: &str, data: &[u8]) -> Result<String, String> {
    if ends(path, ".xlsx") {
        office::xlsx_text(data)
    } else if ends(path, ".docx") {
        office::docx_text(bijoy::word(data).ok().flatten().as_deref().unwrap_or(data))
    } else if ends(path, ".pptx") {
        office::pptx_text(data)
    } else if ends(path, ".pdf") {
        pdf::text(data)
    } else if [".jpg", ".jpeg", ".png", ".webp", ".bmp"].iter().any(|e| ends(path, e)) {
        scan::text(data)
    } else {
        Ok(decode(data).replace("\r\n", "\n").nfc().collect())
    }
}

fn decode(data: &[u8]) -> String {
    match data {
        [0xff, 0xfe, rest @ ..] => String::from_utf16_lossy(&rest.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect::<Vec<_>>()),
        [0xfe, 0xff, rest @ ..] => String::from_utf16_lossy(&rest.chunks_exact(2).map(|b| u16::from_be_bytes([b[0], b[1]])).collect::<Vec<_>>()),
        _ => String::from_utf8_lossy(data.strip_prefix(b"\xef\xbb\xbf").unwrap_or(data)).into_owned(),
    }
}

/// Text that is not plain UTF-8 would be damaged by an edit.
pub fn editable(data: &[u8]) -> bool {
    std::str::from_utf8(data).is_ok()
}

fn tidy(path: &str) -> String {
    let mut p = path.trim().replace('\\', "/");
    while let Some(rest) = p.strip_prefix("./").or_else(|| p.strip_prefix('/')) {
        p = rest.to_string();
    }
    p
}

pub fn safe_path(path: &str) -> Result<String, String> {
    static RESERVED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$").unwrap());
    let clean = tidy(path);
    let bad = |p: &str| {
        p.is_empty() || p == "." || p == ".." || p.starts_with('.') || p.ends_with(['.', ' ']) || RESERVED.is_match(p) || p.chars().any(|c| (c as u32) < 32 || "<>:\"|?*".contains(c))
    };
    if clean.chars().count() > 150 || clean.split('/').any(bad) {
        return Err("That is not a usable file name.".into());
    }
    Ok(clean)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("nijesho-test-{}-{name}", std::process::id()));
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("a.txt"), "one two").unwrap();
        fs::write(dir.join(".secret"), "x").unwrap();
        dir
    }

    #[test]
    fn change_and_new_files() {
        let dir = folder("write");
        let mut ws = Workspace::open(&dir).unwrap();
        assert_eq!(ws.paths(), ["a.txt"]);
        assert_eq!(ws.write("a.txt", b"three").unwrap().unwrap(), b"one two");
        assert!(ws.write("sub/deep/new.txt", b"hi").unwrap().is_none());
        assert_eq!(fs::read(dir.join("a.txt")).unwrap(), b"three");
        ws.remove("sub/deep/new.txt").unwrap();
        assert!(!dir.join("sub/deep/new.txt").exists());
        fs::write(dir.join("a.txt"), "changed by someone else").unwrap();
        ws.refresh();
        assert_eq!(ws.text("a.txt").unwrap(), "changed by someone else");
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn nothing_leaves_the_folder() {
        let (dir, other) = (folder("in"), folder("out"));
        std::os::unix::fs::symlink(&other, dir.join("link")).unwrap();
        std::os::unix::fs::symlink(other.join("a.txt"), dir.join("b.txt")).unwrap();
        let mut ws = Workspace::open(&dir).unwrap();
        assert_eq!(ws.paths(), ["a.txt"]);
        for path in ["link/x.txt", "link/new/x.txt", "b.txt", "../x.txt", "sub/../../x.txt", "C:/x.txt", "nul.txt", ".env"] {
            assert!(ws.write(path, b"x").is_err(), "{path}");
        }
        assert_eq!(fs::read(other.join("a.txt")).unwrap(), b"one two");
        assert!(!other.join("new").exists());
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(other).unwrap();
    }
}
