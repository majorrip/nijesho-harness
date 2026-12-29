//! Skills: folders with a SKILL.md, the same format that Claude uses. The model sees only names and descriptions, and
//! opens the instructions when it needs them.
use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::store::{good_id, write_private};

pub struct Skill {
    pub id: String,
    pub name: String,
    pub about: String,
    pub body: String,
    pub folder: PathBuf,
}

/// The parts between the --- lines at the start. Only simple "key: value" lines and folded texts are needed.
pub fn split(text: &str) -> (Vec<(String, String)>, String) {
    let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let Some((head, body)) = text.strip_prefix("---\n").and_then(|t| t.split_once("\n---")) else { return (vec![], text) };
    let mut out: Vec<(String, String)> = Vec::new();
    for line in head.lines() {
        if line.starts_with([' ', '\t']) {
            if let Some((_, v)) = out.last_mut() {
                *v = format!("{} {}", v.trim_start_matches(['>', '|', '-']).trim(), line.trim()).trim().into();
            }
        } else if let Some((k, v)) = line.split_once(':') {
            out.push((k.trim().into(), v.trim().trim_matches(['"', '\'']).into()));
        }
    }
    (out, body.trim_start_matches('-').trim_start().into())
}

pub fn slug(name: &str) -> String {
    let s: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let s = s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    if s.is_empty() { format!("skill-{}", crate::web::random(3)) } else { s.chars().take(60).collect() }
}

pub fn read(folder: &Path) -> Option<Skill> {
    let text = std::fs::read_to_string(folder.join("SKILL.md")).ok()?;
    let id = folder.file_name()?.to_string_lossy().into_owned();
    let (head, body) = split(&text);
    let get = |k: &str| head.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone()).unwrap_or_default();
    let name = Some(get("title")).filter(|n| !n.is_empty()).unwrap_or(get("name"));
    Some(Skill { name: if name.is_empty() { id.clone() } else { name }, about: get("description"), id, body, folder: folder.into() })
}

pub fn list(root: &Path) -> Vec<Skill> {
    let mut all: Vec<Skill> = std::fs::read_dir(root.join("skills")).into_iter().flatten().flatten().filter_map(|e| read(&e.path())).filter(|s| good_id(&s.id)).collect();
    all.sort_by_key(|s| s.name.to_lowercase());
    all
}

pub fn get(root: &Path, id: &str) -> Option<Skill> {
    if id.contains("--") {
        return crate::plugins::get_skill(root, id); // a skill of a plugin
    }
    good_id(id).then(|| read(&root.join("skills").join(id)))?
}

pub fn save(root: &Path, id: &str, name: &str, about: &str, body: &str) -> Result<String, String> {
    let line = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ").replace('"', "'");
    let (name, about) = (line(name), line(about));
    if name.is_empty() || body.trim().is_empty() {
        return Err("Give the skill a name and say what to do.".into());
    }
    let mut key = if good_id(id) { id.to_string() } else { slug(&name) };
    while id.is_empty() && root.join("skills").join(&key).exists() {
        key += "-2";
    }
    let text = format!("---\nname: {}\ntitle: \"{name}\"\ndescription: \"{about}\"\n---\n\n{}\n", slug(&name), body.trim());
    write_private(&root.join("skills").join(&key).join("SKILL.md"), text.as_bytes()).map_err(|_| "The skill could not be saved.")?;
    Ok(key)
}

/// Add a skill from files that the user gave: a SKILL.md, or a .zip or .skill with one or more skill folders.
pub fn import(root: &Path, file: &str, data: &[u8]) -> Result<Vec<String>, String> {
    use std::io::Read;
    if file.to_lowercase().ends_with(".md") {
        let text = String::from_utf8(data.to_vec()).map_err(|_| "This file is not text.")?;
        let (head, body) = split(&text);
        let get = |k: &str| head.iter().find(|(x, _)| x == k).map(|(_, v)| v.as_str()).unwrap_or("");
        let base = file.rsplit(['/', '\\']).next().unwrap_or(file);
        let name = Some(get("name")).filter(|n| !n.is_empty()).unwrap_or(&base[..base.len() - 3]);
        return save(root, "", name, get("description"), &body).map(|k| vec![k]);
    }
    let bad = "This file has no skill in it. A skill is a folder with a file named SKILL.md.";
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(|_| bad)?;
    let names: Vec<String> = zip.file_names().flatten().map(Into::into).collect();
    let tops: Vec<String> = names.iter().filter_map(|n| n.strip_suffix("SKILL.md").filter(|t| t.is_empty() || t.ends_with('/')).map(Into::into)).take(50).collect();
    let mut made = Vec::new();
    for top in &tops {
        let base = top.trim_end_matches('/').rsplit('/').next().filter(|b| !b.is_empty()).unwrap_or(file.rsplit(['/', '\\']).next().unwrap_or("skill"));
        let mut key = slug(base.trim_end_matches(".zip").trim_end_matches(".skill"));
        while root.join("skills").join(&key).exists() {
            key += "-2";
        }
        let mut total = 0;
        for name in names.iter().filter(|n| n.starts_with(top.as_str()) && !n.ends_with('/')) {
            let Ok(path) = crate::workspace::safe_path(&name[top.len()..]) else { continue };
            let mut entry = zip.by_name(name).map_err(|_| bad)?;
            if entry.is_symlink() {
                continue;
            }
            let mut bytes = Vec::new();
            entry.by_ref().take(20_000_000).read_to_end(&mut bytes).map_err(|_| "The file is damaged.")?;
            total += bytes.len();
            if total > 100_000_000 {
                return Err("This skill is too large.".into());
            }
            write_private(&root.join("skills").join(&key).join(path), &bytes).map_err(|_| "The skill could not be saved.")?;
        }
        made.push(key);
    }
    if made.is_empty() { Err(bad.into()) } else { Ok(made) }
}

/// Keep a downloaded skill. The name and text from the list are easier to read than the ones for programs.
pub fn unpack(root: &Path, name: &str, about: &str, files: Vec<(String, Vec<u8>)>, from: &str) -> Result<String, String> {
    let main = files.iter().find(|f| f.0 == "SKILL.md").and_then(|f| String::from_utf8(f.1.clone()).ok()).ok_or("This skill is damaged.")?;
    let (head, body) = split(&main);
    // The AI chooses a skill by its description, so the maker's own one is kept. The person sees the short one.
    let long = head.iter().find(|(k, _)| k == "description").map(|(_, v)| v.as_str()).filter(|v| !v.is_empty()).unwrap_or(about);
    let id = save(root, "", name, &long.chars().take(700).collect::<String>(), &body)?;
    let folder = root.join("skills").join(&id);
    let kept = files.iter().filter(|f| f.0 != "SKILL.md").map(|(n, d)| (n.as_str(), d.as_slice())).chain([(FROM, json!({"from": from, "about": about}).to_string().as_bytes())])
        .try_for_each(|(n, d)| write_private(&folder.join(crate::workspace::safe_path(n)?), d).map_err(|_| String::from("The skill could not be saved.")));
    if let Err(e) = kept {
        let _ = std::fs::remove_dir_all(&folder); // no half skills
        return Err(e);
    }
    Ok(id)
}

const FROM: &str = "from.json";

impl Skill {
    fn origin(&self) -> Value {
        std::fs::read_to_string(self.folder.join(FROM)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    /// Where a ready-made skill came from.
    pub fn from(&self) -> String {
        self.origin()["from"].as_str().unwrap_or("").into()
    }

    pub fn describe(&self, on: bool) -> Value {
        let o = self.origin();
        json!({"id": self.id, "name": self.name, "about": o["about"].as_str().unwrap_or(&self.about), "from": o["from"], "on": on})
    }

    /// The instructions, with a list of the other files of the skill.
    pub fn text(&self) -> String {
        let mut files = Vec::new();
        let mut todo = vec![(self.folder.clone(), String::new())];
        while let Some((dir, base)) = todo.pop() {
            for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let name = format!("{base}{}", e.file_name().to_string_lossy());
                match e.file_type() {
                    Ok(t) if t.is_dir() => todo.push((e.path(), format!("{name}/"))),
                    Ok(t) if t.is_file() && name != "SKILL.md" && name != FROM && files.len() < 40 => files.push(name),
                    _ => {}
                }
            }
        }
        files.sort();
        let more = if files.is_empty() { String::new() } else { format!("\n\nOther files of this skill, which use_skill can open with the field file: {}", files.join(", ")) };
        format!("Skill: {}\n{}{more}", self.name, self.body)
    }

    pub fn file(&self, path: &str) -> Result<String, String> {
        let path = self.folder.join(crate::workspace::safe_path(path)?);
        std::fs::read_to_string(path).map_err(|_| "This skill has no such text file.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_skills_can_be_read_and_saved() {
        let (head, body) = split("---\nname: my-skill\ndescription: >\n  First line\n  second line\n---\n# Do\nthis");
        assert_eq!(head[1].1, "First line second line");
        assert_eq!(body, "# Do\nthis");
        let root = std::env::temp_dir().join(format!("nijesho-skills-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let id = save(&root, "", "ভাড়ার চিঠি", "Letters", "Write politely").unwrap();
        assert_eq!(get(&root, &id).unwrap().name, "ভাড়ার চিঠি");
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        for (n, t) in [("a/SKILL.md", "---\nname: a\ndescription: d\n---\nbody"), ("a/more/x.md", "extra"), ("a/../../evil.md", "no")] {
            z.start_file(n, zip::write::SimpleFileOptions::default()).unwrap();
            std::io::Write::write_all(&mut z, t.as_bytes()).unwrap();
        }
        let data = z.finish().unwrap().into_inner();
        assert_eq!(import(&root, "a.zip", &data).unwrap(), ["a"]);
        let s = get(&root, "a").unwrap();
        assert!(s.text().contains("more/x.md") && s.file("more/x.md").unwrap() == "extra" && s.file("../../ai.json").is_err());
        assert!(!root.join("evil.md").exists() && !root.join("skills/evil.md").exists());
        assert_eq!(list(&root).len(), 2);
        std::fs::remove_dir_all(root).unwrap();
    }
}
