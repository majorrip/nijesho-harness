//! Ready-made agents and skills. The app only holds a list of them. The files come from their makers when the user
//! presses Add, always from one fixed version, so what is added is what was looked at when the list was made.
//! A line of the list: name|topic|works|about|path|other files. works: y now, r runs commands, s needs something set up.
use std::sync::Arc;

use axum::{Json, extract::{Query, State}};
use futures_util::{StreamExt, TryStreamExt, stream};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::{agents, skills, web::{Answer, Shared}, workspace::safe_path};

const AGENTS: &str = include_str!("../../ready/agents.txt");
const SKILLS: &str = include_str!("../../ready/skills.txt");
const TEMPLATES: &str = "davila7/claude-code-templates/2f747ab552bd4e5e3f8ff1c9759b7d70c7c1d130/cli-tool/components";
const ANTHROPIC: &str = "anthropics/skills/719bc4d770751e89b8937629f83a2f87bcdef070/skills";
const PAGE: usize = 24;
const MOST: usize = 30_000_000;

struct Item {
    name: &'static str,
    topic: &'static str,
    works: &'static str,
    about: &'static str,
    path: &'static str,
    files: &'static str,
}

fn all(kind: &str) -> impl Iterator<Item = Item> + use<> {
    if kind == "agent" { AGENTS } else { SKILLS }.lines().filter_map(|l| {
        let mut p = l.split('|');
        Some(Item { name: p.next()?, topic: p.next()?, works: p.next()?, about: p.next()?, path: p.next()?, files: p.next().unwrap_or("") })
    })
}

/// Topics of programmers start with p, topics of scientists with x.
fn group(topic: &str) -> &'static str {
    match topic {
        "plan" => "day",
        t if t.starts_with('p') => "dev",
        t if t.starts_with('x') => "sci",
        _ => "day",
    }
}

/// Where a thing came from, as it is written down with it.
fn source(kind: &str, path: &str) -> (String, String) {
    match path.strip_prefix("a:") {
        Some(p) => (format!("{ANTHROPIC}/{p}"), format!("github.com/anthropics/skills, {p}. Apache 2.0 licence")),
        None => (format!("{TEMPLATES}/{kind}s/{path}"), format!("aitmpl.com (github.com/davila7/claude-code-templates), {path}. MIT licence, or the licence in its own files")),
    }
}

#[derive(Deserialize)]
pub struct Look {
    kind: String,
    #[serde(default)]
    q: String,
    #[serde(default)]
    group: String,
    #[serde(default)]
    topic: String,
    #[serde(default)]
    room: usize,
}

pub async fn list(State(app): State<Shared>, Query(q): Query<Look>) -> Json<Value> {
    let have: Vec<String> = if q.kind == "agent" {
        app.agents.list.lock().unwrap().values().map(|a| a.from.clone()).collect()
    } else {
        skills::list(app.store.root()).iter().map(skills::Skill::from).collect()
    };
    let words: Vec<String> = q.q.to_lowercase().split_whitespace().map(Into::into).collect();
    let (mut groups, mut topics, mut out, mut n) = (Map::new(), Map::new(), Vec::new(), 0);
    let add = |m: &mut Map<String, Value>, k: &str| m[k] = json!(m.get(k).and_then(Value::as_u64).unwrap_or(0) + 1);
    for k in ["all", "day", "dev", "sci"] {
        groups.insert(k.into(), json!(0));
    }
    let mut found: Vec<(bool, Item)> = Vec::new();
    for x in all(&q.kind) {
        let g = group(x.topic);
        add(&mut groups, "all");
        add(&mut groups, g);
        if g == q.group {
            topics.entry(x.topic).or_insert(json!(0));
            add(&mut topics, x.topic);
        }
        let name = x.name.to_lowercase();
        let text = format!("{name} {} {}", x.about.to_lowercase(), x.path);
        if (q.group.is_empty() || q.group == "all" || q.group == g) && (q.topic.is_empty() || q.topic == x.topic) && words.iter().all(|w| text.contains(w.as_str())) {
            found.push((words.iter().any(|w| name.contains(w.as_str())), x));
        }
    }
    found.sort_by_key(|(name, _)| !name); // stable: a hit in the name comes first
    for (_, x) in found {
        if n < q.room.max(PAGE) {
            let from = source(&q.kind, x.path).1;
            out.push(json!({"path": x.path, "name": x.name, "topic": x.topic, "works": x.works, "about": x.about, "have": have.contains(&from)}));
        }
        n += 1;
    }
    Json(json!({"groups": groups, "topics": topics, "list": out, "found": n}))
}

#[derive(Deserialize)]
pub struct Pick {
    kind: String,
    path: String,
}

async fn fetch(client: &reqwest::Client, from: &str) -> Result<Vec<u8>, String> {
    let base = std::env::var("NIJESHO_TEST_READY").unwrap_or("https://raw.githubusercontent.com".into());
    let path = from.split('/').map(|p| percent_encoding::utf8_percent_encode(p, percent_encoding::NON_ALPHANUMERIC).to_string()).collect::<Vec<_>>().join("/");
    let bad = "It could not be downloaded. Check the internet and try again.";
    let mut r = client.get(format!("{base}/{path}")).send().await.map_err(|_| bad)?;
    if !r.status().is_success() {
        return Err(bad.into());
    }
    let mut out = Vec::new();
    while let Some(part) = r.chunk().await.map_err(|_| bad)? {
        out.extend_from_slice(&part);
        if out.len() > MOST {
            return Err("It is too large.".into());
        }
    }
    Ok(out)
}

pub async fn add(State(app): State<Shared>, Json(b): Json<Pick>) -> Answer {
    let x = all(&b.kind).find(|x| x.path == b.path).ok_or("This one is not in the list.")?;
    let (from, credit) = source(&b.kind, x.path);
    let client = reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(15)).timeout(std::time::Duration::from_secs(90)).build().map_err(|e| e.to_string())?;
    if b.kind == "agent" {
        let text = String::from_utf8(fetch(&client, &format!("{from}.md")).await?).map_err(|_| "This file is damaged.")?;
        let a = agents::expert(&app, x.name, x.about, skills::split(&text).1.trim(), &credit)?;
        return Ok(Json(json!({"id": a, "name": x.name})));
    }
    let mut names: Vec<String> = std::iter::once("SKILL.md").chain(x.files.split(';').filter(|f| !f.is_empty())).map(Into::into).collect();
    names.retain(|n| safe_path(n).is_ok());
    let (client, from) = (Arc::new(client), Arc::new(from));
    let files: Vec<(String, Vec<u8>)> = stream::iter(names).map(|n| {
        let (client, from) = (client.clone(), from.clone());
        async move { fetch(&client, &format!("{from}/{n}")).await.map(|d| (n, d)) }
    }).buffer_unordered(8).try_collect().await?;
    if files.iter().map(|f| f.1.len()).sum::<usize>() > MOST {
        return Err("It is too large.".into());
    }
    let id = skills::unpack(app.store.root(), x.name, x.about, files, &credit)?;
    app.store.log("skill", &format!("Added the skill {} from {credit}", x.name), "You");
    Ok(Json(json!({"id": id, "name": x.name, "skills": crate::web::skill_list(&app)})))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_lists_are_whole() {
        for kind in ["agent", "skill"] {
            let mut seen = std::collections::HashSet::new();
            for x in all(kind) {
                assert!(["y", "r", "s"].contains(&x.works) && !x.about.is_empty() && seen.insert(x.path), "{}", x.name);
                assert!(x.files.split(';').filter(|f| !f.is_empty()).all(|f| safe_path(f).is_ok()), "{}", x.name);
            }
            assert!(seen.len() > 400);
        }
    }
}
