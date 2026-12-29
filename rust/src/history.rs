//! What files held before the assistant changed them, kept for each job, so that a whole job can be undone at any time,
//! also after a restart. Undo itself can be undone.
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::store::{good_id, now, write_private};
use crate::workspace::Workspace;

const DAYS: i64 = 180;

#[derive(Default, Serialize, Deserialize)]
pub struct Job {
    pub at: i64,
    pub folder: String,
    pub undone: bool,
    pub files: Vec<Change>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Change {
    pub path: String,
    pub before: bool, // false: the job made this file
    old: String,      // checksums, to notice when someone else has changed the file since
    new: String,
}

fn sum(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

fn place(root: &Path, job: &str) -> Result<PathBuf, String> {
    if good_id(job) { Ok(root.join("history").join(job)) } else { Err("There is no such job.".into()) }
}

pub fn load(root: &Path, job: &str) -> Result<Job, String> {
    let data = std::fs::read(place(root, job)?.join("job.json")).map_err(|_| "The older versions of these files are no longer kept.")?;
    serde_json::from_slice(&data).map_err(|_| "The older versions of these files could not be read.".into())
}

/// Keep both versions. When a job changes a file twice, the version from before the job counts.
pub fn record(root: &Path, job: &str, folder: &Path, path: &str, before: Option<&[u8]>, after: &[u8]) -> Result<(), String> {
    let dir = place(root, job)?;
    let mut j = load(root, job).unwrap_or(Job { at: now(), folder: folder.to_string_lossy().into_owned(), ..Default::default() });
    let n = j.files.iter().position(|c| c.path == path).unwrap_or(j.files.len());
    let fail = |_| "The old version of the file could not be kept for undo. The disk may be full.".to_string();
    if n == j.files.len() {
        if let Some(old) = before {
            write_private(&dir.join(format!("{n}.old")), old).map_err(fail)?;
        }
        j.files.push(Change { path: path.into(), before: before.is_some(), old: before.map(sum).unwrap_or_default(), new: String::new() });
    }
    write_private(&dir.join(format!("{n}.new")), after).map_err(fail)?;
    j.files[n].new = sum(after);
    write_private(&dir.join("job.json"), &serde_json::to_vec(&j).unwrap_or_default()).map_err(fail)
}

/// The two versions of one file.
pub fn versions(root: &Path, job: &str, path: &str) -> Result<(Option<Vec<u8>>, Vec<u8>), String> {
    let (dir, j) = (place(root, job)?, load(root, job)?);
    let n = j.files.iter().position(|c| c.path == path).ok_or("This job did not change that file.")?;
    Ok((std::fs::read(dir.join(format!("{n}.old"))).ok(), std::fs::read(dir.join(format!("{n}.new"))).map_err(|_| "This version is no longer kept.")?))
}

/// Undo the whole job, or bring its changes back. Returns the files that someone else has changed since. Those stop it,
/// unless the user has said that they may be replaced.
pub fn flip(root: &Path, job: &str, ws: &mut Workspace, force: bool) -> Result<Vec<String>, String> {
    let (dir, mut j) = (place(root, job)?, load(root, job)?);
    let undo = !j.undone;
    let mut other = Vec::new();
    for c in &j.files {
        let here = std::fs::read(ws.folder.join(&c.path)).map(|d| sum(&d)).unwrap_or_default();
        if here != if undo { c.new.as_str() } else { c.old.as_str() } {
            other.push(c.path.clone());
        }
    }
    if !other.is_empty() && !force {
        return Ok(other);
    }
    for (n, c) in j.files.iter().enumerate() {
        if undo && !c.before {
            if ws.folder.join(&c.path).exists() {
                ws.remove(&c.path)?;
            }
            continue;
        }
        let data = std::fs::read(dir.join(format!("{n}.{}", if undo { "old" } else { "new" }))).map_err(|_| format!("The other version of {} is no longer kept.", c.path))?;
        ws.write(&c.path, &data)?;
    }
    j.undone = undo;
    write_private(&dir.join("job.json"), &serde_json::to_vec(&j).unwrap_or_default()).map_err(|_| "The files are back, but this could not be noted.")?;
    Ok(vec![])
}

/// Old versions are not kept for ever.
pub fn tidy(root: &Path) {
    for entry in std::fs::read_dir(root.join("history")).into_iter().flatten().flatten() {
        let id = entry.file_name().to_string_lossy().into_owned();
        if load(root, &id).is_ok_and(|j| now() - j.at > DAYS * 86_400_000) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn a_whole_job_goes_back_and_forth() {
        let base = std::env::temp_dir().join(format!("nijesho-history-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let (root, folder) = (base.join("data"), base.join("files"));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("a.txt"), "one").unwrap();
        let mut ws = Workspace::open(&folder).unwrap();
        for (path, text) in [("a.txt", "two"), ("a.txt", "three"), ("new.txt", "hi")] {
            let old = ws.write(path, text.as_bytes()).unwrap();
            record(&root, "j1", &folder, path, old.as_deref(), text.as_bytes()).unwrap();
        }
        let text = |p: &str| fs::read_to_string(folder.join(p)).ok();
        assert!(flip(&root, "j1", &mut ws, false).unwrap().is_empty());
        assert_eq!((text("a.txt").as_deref(), text("new.txt")), (Some("one"), None));
        assert!(flip(&root, "j1", &mut ws, false).unwrap().is_empty());
        assert_eq!((text("a.txt").as_deref(), text("new.txt").as_deref()), (Some("three"), Some("hi")));
        fs::write(folder.join("a.txt"), "by hand").unwrap();
        assert_eq!(flip(&root, "j1", &mut ws, false).unwrap(), ["a.txt"]);
        assert_eq!(text("a.txt").as_deref(), Some("by hand"));
        assert!(flip(&root, "j1", &mut ws, true).unwrap().is_empty());
        assert_eq!(text("a.txt").as_deref(), Some("one"));
        assert!(load(&root, "../x").is_err());
        fs::remove_dir_all(base).unwrap();
    }
}
