//! What a workflow is made of, and everything about it that can be worked out without an AI: the rules of "If / else",
//! tables taken out of text, the time of the next run, and a tidy drawing.
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::LazyLock;

use chrono::{Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One row of a table, with its columns in their order.
pub type Row = Vec<(String, String)>;

pub const OPS: [&str; 9] = ["is", "is not", "is more than", "is less than", "contains", "does not contain", "is before", "is after", "is empty"];
pub const KINDS: [&str; 13] = ["start", "if", "switch", "each", "merge", "wait", "ai", "ask", "file", "sheet", "web", "cmd", "end"];

#[derive(Clone, Default, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Cond {
    pub a: String,
    pub op: String,
    pub b: String,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Node {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub about: String, // what to do, or the question for a person
    pub outs: Vec<String>, // the names of the ways out, when there are several
    pub x: f64,
    pub y: f64,
    pub conds: Vec<Cond>,
    pub join: String, // and, or
    pub mode: String, // if: rule, words. file and sheet: read, words
    pub q: String, // the question of an "if" in own words, and of "several ways"
    pub path: String,
    pub n: u32, // wait: how many
    pub unit: String, // wait: minutes, hours, days
    pub okay: String, // a command the user said yes to for every run
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Start {
    pub kind: String, // manual, time, every, folder
    pub days: Vec<u8>, // 0 is Sunday. Empty: every day
    pub at: String, // 09:00
    pub every: u32, // minutes
    pub path: String,
    pub ending: String, // only files that end so, such as pdf
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Flow {
    pub nodes: Vec<Node>,
    pub edges: Vec<(String, String, usize)>, // from, to, which way out
}

fn normal(s: &str) -> String {
    s.trim().chars().flat_map(char::to_lowercase).map(|c| match c {
        '০'..='৯' => char::from(b'0' + (c as u32 - '০' as u32) as u8),
        '_' | '-' | '\u{a0}' => ' ',
        c => c,
    }).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A number the way people write it: ৳ 1,25,000.50 or ২৫০০ টাকা.
pub fn number(s: &str) -> Option<f64> {
    static MONEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:tk\.?|bdt|taka|usd|eur|৳|\$|€|£)?\s*(-?[\d,]*\.?\d+)\s*(?:tk\.?|bdt|taka|টাকা|/-|৳|%)?$").unwrap());
    let digits: String = s.trim().chars().map(|c| match c { '০'..='৯' => char::from(b'0' + (c as u32 - '০' as u32) as u8), '\u{a0}' => ' ', c => c }).collect();
    MONEY.captures(&digits)?[1].replace(',', "").parse().ok()
}

/// A date the way people write it. Day before month, as in Bangladesh. "today", "today + 3" and "3 days ago" work too.
pub fn date(s: &str, today: NaiveDate) -> Option<NaiveDateTime> {
    static MOVE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^today\s*([+-])\s*(\d{1,4})(?: days?)?$").unwrap());
    static AGO: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:(\d{1,4}) days? ago|in (\d{1,4}) days?)$").unwrap());
    let raw: String = s.trim().chars().map(|c| match c { '০'..='৯' => char::from(b'0' + (c as u32 - '০' as u32) as u8), c => c }).collect();
    let low = raw.to_lowercase();
    let at = |d: NaiveDate| Some(d.and_time(NaiveTime::MIN));
    match low.as_str() {
        "today" | "আজ" => return at(today),
        "now" => return Some(Local::now().naive_local()),
        "yesterday" | "গতকাল" => return at(today - Duration::days(1)),
        "tomorrow" | "আগামীকাল" => return at(today + Duration::days(1)),
        _ => {}
    }
    if let Some(m) = MOVE.captures(&low) {
        let n: i64 = m[2].parse().ok()?;
        return at(today + Duration::days(if &m[1] == "+" { n } else { -n }));
    }
    if let Some(m) = AGO.captures(&low) {
        return at(match (m.get(1), m.get(2)) {
            (Some(n), _) => today - Duration::days(n.as_str().parse().ok()?),
            (_, Some(n)) => today + Duration::days(n.as_str().parse().ok()?),
            _ => return None,
        });
    }
    for f in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M", "%d/%m/%Y %H:%M"] {
        if let Ok(d) = NaiveDateTime::parse_from_str(&raw, f) {
            return Some(d);
        }
    }
    for f in ["%Y-%m-%d", "%Y/%m/%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d %b %Y", "%d %B %Y", "%d-%b-%Y", "%b %d, %Y", "%B %d, %Y", "%d/%m/%y", "%d-%b-%y"] {
        if let Ok(d) = NaiveDate::parse_from_str(&raw, f)
            && d.year() > 99
        {
            return at(d);
        }
    }
    None
}

/// The value of a column, or of a line "Amount: 500" in a text. "text" means everything that came in.
pub fn field(row: &Row, text: &str, name: &str) -> Option<String> {
    let want = normal(name);
    if let Some((_, v)) = row.iter().find(|(k, _)| normal(k) == want) {
        return Some(v.clone());
    }
    if matches!(want.as_str(), "text" | "the text" | "answer" | "the answer") {
        return Some(text.into());
    }
    text.lines().find_map(|l| {
        let (k, v) = l.trim_start_matches(['-', '*', ' ', '|']).split_once([':', '='])?;
        (normal(&k.replace('*', "")) == want).then(|| v.trim().trim_matches('*').trim().to_string())
    })
}

/// Put the values of the row where a text says {Column}.
pub fn fill(what: &str, row: &Row, text: &str) -> String {
    static HOLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{([^{}\n]{1,60})\}").unwrap());
    HOLE.replace_all(what, |c: &regex::Captures| field(row, text, &c[1]).unwrap_or_else(|| c[0].to_string())).into_owned()
}

/// Is one rule true? A column that does not exist is a mistake in the workflow, not a "no".
pub fn holds(c: &Cond, row: &Row, text: &str, today: NaiveDate) -> Result<bool, String> {
    let found = field(row, text, &c.a);
    if c.op == "is empty" {
        return Ok(found.is_none_or(|v| v.trim().is_empty()));
    }
    let a = found.ok_or_else(|| {
        let have: Vec<&str> = row.iter().map(|(k, _)| k.as_str()).take(12).collect();
        if have.is_empty() { format!("The rule looks at “{}”, but nothing with this name came in from the step before.", c.a) } else { format!("The rule looks at “{}”, but the columns are: {}.", c.a, have.join(", ")) }
    })?;
    let b = fill(&c.b, row, text);
    let same = || match (number(&a), number(&b)) {
        (Some(x), Some(y)) => (x - y).abs() < 1e-9,
        _ => match (date(&a, today), date(&b, today)) {
            (Some(x), Some(y)) => x.date() == y.date(),
            _ => {
                let word = |s: &str| match normal(s).as_str() { "true" | "হ্যাঁ" => "yes".into(), "false" | "না" => "no".into(), w => w.to_string() };
                word(&a) == word(&b)
            }
        },
    };
    let size = |f: fn(f64, f64) -> bool| match (number(&a), number(&b)) {
        (Some(x), Some(y)) => Ok(f(x, y)),
        _ if a.trim().is_empty() => Ok(false),
        _ => Err(format!("“{}” and “{}” cannot be compared as numbers.", a.trim(), b.trim())),
    };
    let time = |f: fn(NaiveDateTime, NaiveDateTime) -> bool| match (date(&a, today), date(&b, today)) {
        (Some(x), Some(y)) => Ok(f(x, y)),
        _ if a.trim().is_empty() => Ok(false),
        (None, _) => Err(format!("“{}” in {} is not a date that I can read.", a.trim(), c.a)),
        _ => Err(format!("“{}” is not a date that I can read.", b.trim())),
    };
    match c.op.as_str() {
        "is" => Ok(same()),
        "is not" => Ok(!same()),
        "is more than" => size(|x, y| x > y),
        "is less than" => size(|x, y| x < y),
        "contains" => Ok(normal(&a).contains(&normal(&b))),
        "does not contain" => Ok(!normal(&a).contains(&normal(&b))),
        "is before" => time(|x, y| x < y),
        "is after" => time(|x, y| x > y),
        o => Err(format!("The rule “{o}” is not known.")),
    }
}

pub fn all_hold(n: &Node, row: &Row, text: &str, today: NaiveDate) -> Result<bool, String> {
    if n.conds.iter().all(|c| c.a.trim().is_empty()) {
        return Err("This step has no rule yet. Open it and say what to look at.".into());
    }
    let mut each = Vec::new();
    for c in n.conds.iter().filter(|c| !c.a.trim().is_empty()) {
        each.push(holds(c, row, text, today)?);
    }
    Ok(if n.join == "or" { each.contains(&true) } else { !each.contains(&false) })
}

/// Rows out of what a step gave: a JSON list, a table, CSV or a plain list.
pub fn rows(text: &str) -> Vec<Row> {
    static BLOCK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)```(?:json)?\s*([\[{].*?[\]}])\s*```").unwrap());
    let from_json = |v: Value| -> Vec<Row> {
        let list = match v {
            Value::Array(a) => a,
            Value::Object(o) => {
                // {"jobs": [...]} is a list too
                match o.values().find(|v| v.as_array().is_some_and(|a| a.iter().all(Value::is_object) && !a.is_empty())) {
                    Some(a) if o.len() == 1 => a.as_array().cloned().unwrap_or_default(),
                    _ => vec![Value::Object(o)],
                }
            }
            _ => vec![],
        };
        let say = |v: &Value| match v { Value::String(s) => s.clone(), Value::Null => String::new(), Value::Bool(b) => if *b { "yes".into() } else { "no".into() }, v => v.to_string() };
        list.iter().map(|x| match x { Value::Object(o) => o.iter().map(|(k, v)| (k.clone(), say(v))).collect(), x => vec![("Text".to_string(), say(x))] }).collect()
    };
    let whole = text.trim();
    let json = BLOCK.captures_iter(text).filter_map(|c| serde_json::from_str(&c[1]).ok()).last().or_else(|| serde_json::from_str::<Value>(whole).ok().filter(|v| v.is_array() || v.is_object()));
    if let Some(v) = json {
        return from_json(v);
    }
    // A Markdown table, or the form in which Excel files are read.
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| l.contains('|')).collect();
    if lines.len() > 1 {
        let cut = |l: &str| l.trim().trim_start_matches('|').trim_end_matches('|').split('|').map(|c| c.trim().replace("**", "")).collect::<Vec<_>>();
        let head = cut(lines[0]);
        return lines[1..].iter().filter(|l| l.chars().any(|c| !"|-: ".contains(c))).map(|l| {
            let cells = cut(l);
            head.iter().enumerate().map(|(i, h)| (h.clone(), cells.get(i).cloned().unwrap_or_default())).collect()
        }).collect();
    }
    let items: Vec<String> = text.lines().filter_map(|l| {
        let l = l.trim();
        let rest = l.trim_start_matches(|c: char| c.is_ascii_digit() || ('০'..='৯').contains(&c));
        let item = l.strip_prefix("- ").or_else(|| l.strip_prefix("* ")).or_else(|| l.strip_prefix("• ")).or_else(|| (rest.len() < l.len()).then(|| rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") ")).or_else(|| rest.strip_prefix("। "))).flatten())?;
        Some(item.trim().to_string())
    }).collect();
    let lines = if items.is_empty() { text.lines().map(str::trim).filter(|l| !l.is_empty()).map(Into::into).collect() } else { items };
    lines.into_iter().map(|l| vec![("Text".to_string(), l)]).collect()
}

pub fn csv_rows(text: &str) -> Vec<Row> {
    let first = text.lines().next().unwrap_or("");
    let mark = [b',', b';', b'\t'].into_iter().max_by_key(|m| first.bytes().filter(|b| b == m).count()).unwrap_or(b',');
    let mut r = csv::ReaderBuilder::new().flexible(true).delimiter(mark).from_reader(text.trim_start_matches('\u{feff}').as_bytes());
    let Ok(head) = r.headers().cloned() else { return vec![] };
    r.records().flatten().map(|rec| head.iter().enumerate().map(|(i, h)| (h.trim().to_string(), rec.get(i).unwrap_or("").trim().to_string())).collect()).collect()
}

pub fn table(rows: &[Row]) -> String {
    let mut head: Vec<&str> = Vec::new();
    for r in rows {
        for (k, _) in r {
            if !head.contains(&k.as_str()) {
                head.push(k);
            }
        }
    }
    let clean = |s: &str| s.replace(['\n', '\r'], " ").replace('|', "/");
    let mut out = format!("| {} |\n|{}", head.iter().map(|h| clean(h)).collect::<Vec<_>>().join(" | "), " --- |".repeat(head.len()));
    for r in rows {
        out += &format!("\n| {} |", head.iter().map(|h| r.iter().find(|(k, _)| k == h).map_or(String::new(), |(_, v)| clean(v))).collect::<Vec<_>>().join(" | "));
    }
    out
}

/// When an agent runs next, in local time. A daylight-saving gap moves it to the next hour that exists.
pub fn next_run(s: &Start, after: NaiveDateTime) -> Option<NaiveDateTime> {
    match s.kind.as_str() {
        "every" => Some(after + Duration::minutes(i64::from(s.every.max(5)))),
        "time" => {
            let at = NaiveTime::parse_from_str(&s.at, "%H:%M").ok()?;
            (0..8).map(|i| (after.date() + Duration::days(i)).and_time(at)).find(|t| *t > after && (s.days.is_empty() || s.days.contains(&(t.weekday().num_days_from_sunday() as u8))))
        }
        _ => None,
    }
}

pub fn say_start(s: &Start) -> String {
    const DAYS: [&str; 7] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    match s.kind.as_str() {
        "time" => {
            let mut days = s.days.clone();
            days.sort_unstable();
            days.dedup();
            let d = match days.as_slice() {
                [] | [0, 1, 2, 3, 4, 5, 6] => "Every day".into(),
                [0, 1, 2, 3, 4] => "Sunday to Thursday".into(),
                [1, 2, 3, 4, 5] => "Monday to Friday".into(),
                d => format!("Every {}", d.iter().filter_map(|d| DAYS.get(*d as usize).copied()).collect::<Vec<_>>().join(", ")),
            };
            format!("{d} at {}", s.at)
        }
        "every" if s.every >= 60 && s.every % 60 == 0 => if s.every == 60 { "Every hour".into() } else { format!("Every {} hours", s.every / 60) },
        "every" => format!("Every {} minutes", s.every.max(5)),
        "folder" => {
            let place = std::path::Path::new(&s.path).file_name().map_or("the folder".into(), |n| n.to_string_lossy().into_owned());
            format!("When a new {}file comes into {place}", if s.ending.is_empty() { String::new() } else { format!("{} ", s.ending.trim_start_matches('.').to_uppercase()) })
        }
        _ => "When you start it, or call it with @ in a chat".into(),
    }
}

impl Node {
    /// How many ways lead out of a step.
    pub fn ways(&self) -> usize {
        match self.kind.as_str() {
            "end" => 0,
            "if" | "ask" | "each" => 2,
            "switch" => self.outs.len().max(1),
            _ => 1,
        }
    }
}

impl Flow {
    pub fn node(&self, id: &str) -> Option<&Node> {
        self.nodes.iter().find(|n| n.id == id)
    }

    pub fn after(&self, id: &str, way: usize) -> Vec<&Node> {
        self.edges.iter().filter(|e| e.0 == id && e.2 == way).filter_map(|e| self.node(&e.1)).collect()
    }

    /// Every step that can still come after this one.
    pub fn reach(&self, from: &str) -> HashSet<String> {
        let (mut seen, mut todo) = (HashSet::new(), VecDeque::from([from.to_string()]));
        while let Some(id) = todo.pop_front() {
            for e in self.edges.iter().filter(|e| e.0 == id) {
                if seen.insert(e.1.clone()) {
                    todo.push_back(e.1.clone());
                }
            }
        }
        seen
    }

    /// Make a flow that came from outside safe to run: one start, known steps, ways that exist, no double lines.
    pub fn tidy(&mut self) -> Result<(), String> {
        for n in &mut self.nodes {
            n.outs = match n.kind.as_str() {
                "if" => vec!["If yes".into(), "Else".into()],
                "ask" => vec!["Yes".into(), "No".into()],
                "each" => vec!["Each one".into(), "When done".into()],
                "switch" => {
                    let mut o: Vec<String> = n.outs.iter().map(|o| o.trim().to_string()).filter(|o| !o.is_empty() && !o.eq_ignore_ascii_case("else")).take(8).collect();
                    o.push("Else".into());
                    o
                }
                _ => vec![],
            };
            for c in &mut n.conds {
                if !OPS.contains(&c.op.as_str()) {
                    c.op = "is".into();
                }
            }
            if n.name.trim().is_empty() {
                n.name = "Step".into();
            }
            n.name = n.name.trim().chars().take(80).collect();
        }
        if self.nodes.iter().filter(|n| n.kind == "start").count() != 1 {
            return Err("A workflow needs exactly one start.".into());
        }
        if self.nodes.len() > 80 {
            return Err("A workflow can have at most 80 steps.".into());
        }
        if let Some(n) = self.nodes.iter().find(|n| !KINDS.contains(&n.kind.as_str())) {
            return Err(format!("The step “{}” is of a kind that this version does not know.", n.name));
        }
        let ids: HashMap<String, (String, usize)> = self.nodes.iter().map(|n| (n.id.clone(), (n.kind.clone(), n.ways()))).collect();
        if ids.len() != self.nodes.len() || self.nodes.iter().any(|n| !crate::store::good_id(&n.id)) {
            return Err("Two steps have the same name inside the file.".into());
        }
        let mut seen = HashSet::new();
        self.edges.retain(|(a, b, w)| a != b && ids.get(a).is_some_and(|x| *w < x.1) && ids.get(b).is_some_and(|x| x.0 != "start") && seen.insert((a.clone(), b.clone(), *w)));
        Ok(())
    }

    /// Place the steps from left to right.
    pub fn lay_out(&mut self) {
        let mut depth: BTreeMap<String, usize> = BTreeMap::new();
        let start = self.nodes.iter().find(|n| n.kind == "start").map(|n| n.id.clone()).unwrap_or_default();
        // The longest way decides the column. A loop is cut after as many turns as there are steps.
        let mut todo = VecDeque::from([(start, 0usize)]);
        let mut turns = 0;
        while let Some((id, d)) = todo.pop_front() {
            turns += 1;
            if d > self.nodes.len() || turns > 5000 || depth.get(&id).is_some_and(|x| *x >= d) {
                continue;
            }
            depth.insert(id.clone(), d);
            for w in 0..9 {
                todo.extend(self.after(&id, w).iter().map(|n| (n.id.clone(), d + 1)));
            }
        }
        let far = depth.values().max().copied().unwrap_or(0) + 1;
        let mut columns: BTreeMap<usize, Vec<String>> = BTreeMap::new();
        for n in &self.nodes {
            columns.entry(depth.get(&n.id).copied().unwrap_or(far)).or_default().push(n.id.clone());
        }
        let mut wide: HashMap<usize, f64> = HashMap::new();
        for (c, ids) in &columns {
            wide.insert(*c, if ids.iter().any(|i| self.node(i).is_some_and(|n| n.ways() > 1)) { 300.0 } else { 240.0 });
        }
        let most = columns.values().map(Vec::len).max().unwrap_or(1) as f64;
        let mut x = 20.0;
        for (c, ids) in &columns {
            let mut order = ids.clone();
            let place = |id: &String| {
                let from: Vec<f64> = self.edges.iter().filter(|e| &e.1 == id).filter_map(|e| Some(self.node(&e.0)?.y + e.2 as f64 * 40.0)).collect();
                if from.is_empty() { 0.0 } else { from.iter().sum::<f64>() / from.len() as f64 }
            };
            order.sort_by(|a, b| place(a).total_cmp(&place(b)));
            let top = 30.0 + (most - order.len() as f64) * 120.0 / 2.0;
            for (i, id) in order.iter().enumerate() {
                if let Some(n) = self.nodes.iter_mut().find(|n| &n.id == id) {
                    (n.x, n.y) = (x, top + i as f64 * 120.0);
                }
            }
            x += wide[c];
        }
    }
}

/// The workflow that an AI wrote down as a list of steps. Small models make mistakes, so nearly everything is optional.
pub fn from_draft(v: &Value) -> Result<(String, String, Start, Flow), String> {
    let t = |v: &Value, k: &str| match &v[k] { Value::String(s) => s.trim().to_string(), Value::Number(n) => n.to_string(), _ => String::new() };
    let s = &v["start"];
    let mut start = Start { kind: t(s, "when"), at: t(s, "at"), path: String::new(), every: s["every"].as_u64().unwrap_or(0) as u32, ending: t(s, "ending").trim_start_matches(['.', '*']).to_lowercase(), days: vec![] };
    let days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    start.days = s["days"].as_array().into_iter().flatten().filter_map(|d| { let d = d.as_str()?.to_lowercase(); days.iter().position(|x| d.starts_with(x)).map(|i| i as u8) }).collect();
    if start.kind == "time" && let Ok(at) = NaiveTime::parse_from_str(&start.at, "%H:%M") {
        start.at = at.format("%H:%M").to_string();
    } else if start.kind == "time" {
        start.at = "09:00".into();
    }
    if !["time", "every", "folder"].contains(&start.kind.as_str()) {
        start.kind = "manual".into();
    }
    let mut flow = Flow { nodes: vec![Node { id: "s0".into(), kind: "start".into(), name: "Start".into(), ..Default::default() }], edges: vec![] };
    let list = v["steps"].as_array().filter(|a| !a.is_empty()).ok_or("The plan has no steps.")?;
    let id = |raw: &str| format!("s{}", raw.chars().filter(char::is_ascii_alphanumeric).collect::<String>());
    for (i, s) in list.iter().enumerate().take(40) {
        let raw = Some(t(s, "id")).filter(|x| !x.is_empty()).unwrap_or_else(|| (i + 1).to_string());
        let mut n = Node { id: id(&raw), kind: t(s, "type").to_lowercase(), name: t(s, "name"), about: t(s, "do"), path: t(s, "path"), ..Default::default() };
        if n.kind == "start" {
            continue;
        }
        if !KINDS.contains(&n.kind.as_str()) {
            n.kind = "ai".into();
        }
        if n.name.is_empty() {
            n.name = n.about.chars().take(40).collect();
        }
        match n.kind.as_str() {
            "if" => {
                for r in s["rules"].as_array().into_iter().flatten() {
                    let part = |i: usize| r[i].as_str().map(Into::into).unwrap_or_else(|| if r[i].is_null() { String::new() } else { r[i].to_string() });
                    if OPS.contains(&part(1).as_str()) && !part(0).is_empty() {
                        n.conds.push(Cond { a: part(0), op: part(1), b: part(2) });
                    }
                }
                n.join = if t(s, "join") == "or" { "or".into() } else { "and".into() };
                if n.conds.is_empty() {
                    n.mode = "words".into();
                    n.q = Some(t(s, "question")).filter(|q| !q.is_empty()).unwrap_or_else(|| if n.about.is_empty() { n.name.clone() } else { n.about.clone() });
                } else {
                    n.mode = "rule".into();
                }
            }
            "switch" => {
                n.outs = s["ways"].as_array().into_iter().flatten().filter_map(|w| w.as_str().map(Into::into)).collect();
                n.q = Some(t(s, "question")).filter(|q| !q.is_empty()).unwrap_or_else(|| n.name.clone());
            }
            "wait" => {
                n.n = s["n"].as_u64().unwrap_or(1).clamp(1, 365) as u32;
                n.unit = Some(t(s, "unit")).filter(|u| ["minutes", "hours", "days"].contains(&u.as_str())).unwrap_or_else(|| "days".into());
            }
            "file" | "sheet" => n.mode = if n.path.is_empty() || n.path.contains('*') { "words".into() } else { "read".into() },
            _ => {}
        }
        for (w, x) in s["next"].as_array().into_iter().flatten().enumerate() {
            for to in match x { Value::Array(a) => a.clone(), x => vec![x.clone()] } {
                let to = to.as_str().map(Into::into).unwrap_or_else(|| if to.is_null() { String::new() } else { to.to_string() });
                if !to.is_empty() {
                    let way = if matches!(n.kind.as_str(), "if" | "switch" | "ask" | "each") { w } else { 0 };
                    flow.edges.push((n.id.clone(), id(&to), way));
                }
            }
        }
        // A model that leaves out "next" means: go on with the step below.
        if s["next"].is_null() && n.kind != "end" && let Some(after) = list.get(i + 1) {
            let raw = Some(t(after, "id")).filter(|x| !x.is_empty()).unwrap_or_else(|| (i + 2).to_string());
            flow.edges.push((n.id.clone(), id(&raw), 0));
        }
        flow.nodes.push(n);
    }
    let first: Vec<String> = flow.nodes.iter().skip(1).filter(|n| !flow.edges.iter().any(|e| e.1 == n.id)).map(|n| n.id.clone()).collect();
    let first = if first.is_empty() { flow.nodes.get(1).map(|n| n.id.clone()).into_iter().collect() } else { first };
    flow.edges.extend(first.into_iter().map(|b| ("s0".to_string(), b, 0)));
    flow.tidy()?;
    if flow.nodes.len() < 2 {
        return Err("The plan has no steps.".into());
    }
    flow.lay_out();
    Ok((t(v, "name").chars().take(60).collect(), t(v, "about").chars().take(300).collect(), start, flow))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn today() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 28).unwrap()
    }

    fn rule(a: &str, op: &str, b: &str) -> Cond {
        Cond { a: a.into(), op: op.into(), b: b.into() }
    }

    #[test]
    fn rules_read_what_people_write() {
        let row: Row = [("Amount", "৳ ১,২৫,০০০"), ("Due date", "20/12/2026"), ("Paid", "No"), ("Note", "")].iter().map(|(a, b)| (a.to_string(), b.to_string())).collect();
        let yes = |c: Cond| holds(&c, &row, "Status: rejected by Karim", today()).unwrap();
        assert!(yes(rule("amount", "is more than", "5000")) && !yes(rule("Amount", "is less than", "1,25,000")) && yes(rule("Amount", "is", "125000 Tk")));
        assert!(yes(rule("due_date", "is before", "today")) && !yes(rule("Due date", "is after", "today - 3")) && yes(rule("Due date", "is", "2026-12-20")));
        assert!(yes(rule("Paid", "is", "no")) && yes(rule("Note", "is empty", "")) && yes(rule("Missing", "is empty", "")) && !yes(rule("Paid", "is empty", "")));
        assert!(yes(rule("Status", "contains", "REJECTED")) && yes(rule("text", "does not contain", "Rahim")));
        assert!(holds(&rule("Colour", "is", "red"), &row, "", today()).unwrap_err().contains("Amount, Due date"));
        assert!(holds(&rule("Paid", "is more than", "5"), &row, "", today()).is_err());
        assert!(!yes(rule("Note", "is before", "today"))); // an empty cell is not late
    }

    #[test]
    fn rows_come_out_of_every_kind_of_text() {
        let two = |t: &str| { let r = rows(t); assert_eq!(r.len(), 2, "{t}"); r[1][0].1.clone() };
        assert_eq!(two("Here:\n```json\n[{\"Name\": \"A\", \"n\": 1}, {\"Name\": \"B\"}]\n```\nDone."), "B");
        assert_eq!(two("{\"jobs\": [{\"Name\": \"A\"}, {\"Name\": \"B\"}]}"), "B");
        assert_eq!(two("--- sheet One ---\nName | Due\nA | 1\nB | 2"), "B");
        assert_eq!(two("| Name | Due |\n|---|:-:|\n| A | 1 |\n| **B** | 2 |"), "B");
        assert_eq!(two("I found two:\n- one\n- two\n"), "two");
        assert_eq!(two("১. এক\n২. দুই"), "দুই");
        assert_eq!(csv_rows("\u{feff}Name;Due\nA;1\n\"B;C\";2")[1][0].1, "B;C");
        assert_eq!(rows(&table(&rows("- a|b\n- c"))).len(), 2);
    }

    #[test]
    fn the_next_run_is_in_the_future() {
        let now = today().and_hms_opt(9, 0, 0).unwrap(); // a Monday
        let s = |days: &[u8]| Start { kind: "time".into(), at: "09:00".into(), days: days.into(), ..Default::default() };
        assert_eq!(next_run(&s(&[]), now).unwrap(), now + Duration::days(1));
        assert_eq!(next_run(&s(&[0]), now).unwrap(), now + Duration::days(6));
        assert_eq!(next_run(&s(&[1]), now).unwrap(), now + Duration::days(7));
        assert_eq!(next_run(&s(&[1]), now - Duration::minutes(1)).unwrap(), now);
        assert!(next_run(&Start::default(), now).is_none());
        assert_eq!(say_start(&s(&[4, 0, 1, 2, 3])), "Sunday to Thursday at 09:00");
    }

    #[test]
    fn a_draft_becomes_a_flow() {
        let v = json!({"name": "Late invoices", "start": {"when": "time", "days": ["Sunday"], "at": "9:00"}, "steps": [
            {"id": 1, "type": "sheet", "name": "Read", "path": "invoices.xlsx", "next": [2]},
            {"id": 2, "type": "if", "name": "Late?", "rules": [["Due date", "is before", "today"]], "next": ["3", "4"]},
            {"id": 3, "type": "email", "name": "Write a letter"}, {"id": 4, "type": "end", "name": "Done"}]});
        let (name, _, start, f) = from_draft(&v).unwrap();
        assert_eq!((name.as_str(), start.at.as_str(), start.days.as_slice()), ("Late invoices", "09:00", &[0u8][..]));
        assert_eq!(f.node("s3").unwrap().kind, "ai");
        assert_eq!(f.after("s2", 1)[0].id, "s4");
        assert_eq!(f.after("s3", 0)[0].id, "s4");
        assert_eq!(f.after("s0", 0)[0].id, "s1");
        assert!(f.node("s4").unwrap().x > f.node("s3").unwrap().x);
        assert!(from_draft(&json!({"steps": []})).is_err());
        // a loop does not hang the drawing
        assert!(from_draft(&json!({"steps": [{"id": "a", "type": "ai", "next": ["b"]}, {"id": "b", "type": "ai", "next": ["a"]}]})).is_ok());
    }
}
