//! AI models on this PC: which ones it can run, and getting, using and removing them. Ollama keeps and runs them.
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::connect::{self, ollama};
use crate::endpoint::{CONTEXT, Endpoint, Model};
use crate::web::{Answer, App, Shared};

struct Known {
    id: &'static str,
    name: &'static str,
    maker: &'static str,
    gb: f64, // to download, as ollama.com says
    /// Only a small part of it works on each word, so it is also usable from the PC's memory.
    sparse: bool,
    about: &'static str,
    bangla: &'static str, // good, some, or "" when nobody has tested it for us
}

/// From small to large. Sizes are from ollama.com, 29 December 2026. The real size is shown while it loads.
const LIST: [Known; 11] = [
    Known { id: "qwen3.5:2b", name: "Qwen 3.5 2B", maker: "Alibaba", gb: 2.9, sparse: false, about: "Very small. For older PCs and short questions.", bangla: "some" },
    Known { id: "qwen3.5:4b", name: "Qwen 3.5 4B", maker: "Alibaba", gb: 3.4, sparse: false, about: "Good at using tools, such as finding things in your files.", bangla: "some" },
    Known { id: "nemotron-3.5-bolt:e2b", name: "Nemotron 3.5 Bolt E2B", maker: "NVIDIA", gb: 4.1, sparse: false, about: "New and quick. Made for jobs with several steps.", bangla: "" },
    Known { id: "gemma4:e2b", name: "Gemma 4 E2B", maker: "Google", gb: 4.6, sparse: false, about: "Letters, short questions and simple lists.", bangla: "good" },
    Known { id: "gemma4:e4b", name: "Gemma 4 E4B", maker: "Google", gb: 6.6, sparse: false, about: "A good all-rounder for writing, questions and files.", bangla: "good" },
    Known { id: "qwen3.5:9b", name: "Qwen 3.5 9B", maker: "Alibaba", gb: 6.6, sparse: false, about: "Stronger at tools, tables and program code.", bangla: "some" },
    Known { id: "nemotron-3.5-bolt:e4b", name: "Nemotron 3.5 Bolt E4B", maker: "NVIDIA", gb: 7.9, sparse: false, about: "New. Made for jobs with several steps and for following instructions exactly.", bangla: "" },
    Known { id: "gemma4:12b", name: "Gemma 4 12B", maker: "Google", gb: 8.0, sparse: false, about: "Better answers and longer texts than the E4B.", bangla: "good" },
    Known { id: "gpt-oss:20b", name: "GPT-OSS 20B", maker: "OpenAI", gb: 14.0, sparse: true, about: "Thinks before it answers. Good at sums, logic and program code.", bangla: "some" },
    Known { id: "gemma4:26b", name: "Gemma 4 26B", maker: "Google", gb: 18.0, sparse: true, about: "Strong answers for hard jobs and long documents.", bangla: "good" },
    Known { id: "qwen3.5:35b", name: "Qwen 3.5 35B", maker: "Alibaba", gb: 22.0, sparse: true, about: "The strongest one here for tools and program code.", bangla: "some" },
];

/// What to suggest, the best first. Gemma, because it is the one that is known to write Bangla well.
const BEST: [&str; 4] = ["gemma4:26b", "gemma4:12b", "gemma4:e4b", "gemma4:e2b"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Fit {
    No,
    Slow,
    Good,
    Fast,
}

/// `memory` and `card` in GB. A model needs its own size, and some room for the talk.
fn fit(gb: f64, sparse: bool, memory: f64, card: f64) -> Fit {
    let need = gb + 1.2;
    let room = memory - 4.0; // Windows and other programs keep working
    if need <= card {
        Fit::Fast
    } else if need > card.max(0.0) + room {
        Fit::No
    } else if sparse || need * 0.6 <= card {
        Fit::Good
    } else {
        Fit::Slow
    }
}

fn best(memory: f64, card: f64) -> &'static str {
    let get = |id: &str| LIST.iter().find(|k| k.id == id).unwrap();
    let pick = |least: Fit| BEST.iter().map(|id| get(id)).find(|k| fit(k.gb, k.sparse, memory, card) >= least).map(|k| k.id);
    // Something quick is better for daily work than something large that lets the user wait.
    pick(Fit::Fast).or_else(|| pick(Fit::Good).filter(|id| get(id).gb < 10.0)).or_else(|| fits("gemma4:e2b", memory, card)).or_else(|| fits("qwen3.5:2b", memory, card)).unwrap_or("")
}

fn fits(id: &'static str, memory: f64, card: f64) -> Option<&'static str> {
    LIST.iter().find(|k| k.id == id && fit(k.gb, k.sparse, memory, card) > Fit::No).map(|k| k.id)
}

/// The right one for this PC, for people who do not want to choose.
pub fn suggestion(memory: u64, card: u64) -> &'static str {
    let id = best(gb(memory), gb(card));
    if id.is_empty() { "qwen3.5:2b" } else { id }
}

fn gb(mb: u64) -> f64 {
    mb as f64 * 1_048_576.0 / 1e9
}

/// The app keeps its own settings for a model under this name (see `connect::roomy`).
pub fn copy_of(model: &str) -> String {
    if model.starts_with("nijesho-") { model.into() } else { format!("nijesho-{}", model.replace(['/', ':'], "-")) }
}

fn plain(name: &str) -> &str {
    name.strip_suffix(":latest").unwrap_or(name)
}

fn title(id: &str) -> String {
    let copy = copy_of(id);
    LIST.iter().find(|k| copy_of(k.id) == copy).map_or_else(|| id.trim_start_matches("nijesho-").into(), |k| k.name.into())
}

struct Here {
    id: String,        // as the user knows it
    names: Vec<String>, // every name it has in Ollama
    size: u64,
}

/// What Ollama has on the disk. `None`: it is not running.
async fn here() -> Option<Vec<Here>> {
    let c = connect::near().ok()?;
    let v: Value = c.get(format!("{}/api/tags", ollama())).timeout(Duration::from_secs(4)).send().await.ok()?.json().await.ok()?;
    let mut out: Vec<Here> = vec![];
    let mut all: Vec<(String, u64)> = v["models"].as_array()?.iter().filter_map(|m| Some((m["name"].as_str()?.to_string(), m["size"].as_u64().unwrap_or(0)))).filter(|(_, s)| *s > 1_000_000).collect();
    all.sort_by_key(|(n, _)| n.starts_with("nijesho-")); // the originals first
    for (name, size) in all {
        let short = plain(&name).to_string();
        match out.iter_mut().find(|h| copy_of(&h.id) == copy_of(&short)) {
            Some(h) => h.names.push(name),
            None => out.push(Here { id: LIST.iter().find(|k| copy_of(k.id) == short).map_or(short, |k| k.id.into()), names: vec![name], size }),
        }
    }
    Some(out)
}

/// The models of the small AI, for the menu in a chat.
pub async fn choices() -> Vec<Model> {
    here().await.unwrap_or_default().iter().filter(|h| h.names.iter().any(|n| n.starts_with("nijesho-"))).map(|h| Model { id: copy_of(&h.id), name: title(&h.id), ..Default::default() }).collect()
}

pub async fn list(State(app): State<Shared>) -> Json<Value> {
    Json(describe(&app).await)
}

async fn describe(app: &App) -> Value {
    let pc = connect::parts().await;
    let (memory, card) = (gb(pc.memory), gb(pc.card));
    let have = here().await;
    let running = have.is_some();
    let have = have.unwrap_or_default();
    let ais = app.store.ais();
    let used = ais.1.iter().find(|a| a.kind == "small");
    let now = used.map(|a| a.end.model.clone()).unwrap_or_default();
    let usual = used.is_some_and(|a| a.id == ais.0);
    let first = best(memory, card);
    let mine: Vec<Value> = have.iter().map(|h| {
        let k = LIST.iter().find(|k| k.id == h.id);
        json!({"id": h.id, "name": title(&h.id), "size": h.size, "about": k.map_or("", |k| k.about), "maker": k.map_or("", |k| k.maker), "on": copy_of(&h.id) == now, "usual": usual && copy_of(&h.id) == now, "own": k.is_none()})
    }).collect();
    let more: Vec<Value> = LIST.iter().filter(|k| !have.iter().any(|h| h.id == k.id)).map(|k| {
        let f = fit(k.gb, k.sparse, memory, card);
        json!({"id": k.id, "name": k.name, "maker": k.maker, "gb": k.gb, "about": k.about, "bangla": k.bangla, "best": k.id == first,
            "fit": match f { Fit::Fast => "fast", Fit::Good => "good", Fit::Slow => "slow", Fit::No => "no" }, "full": pc.free > 0 && gb(pc.free) < k.gb + 3.0})
    }).collect();
    json!({"running": running, "windows": cfg!(windows), "memory": pc.memory, "card": pc.name, "cardMemory": pc.card, "free": pc.free, "mine": mine, "more": more})
}

#[derive(Deserialize)]
pub struct Act {
    id: String,
    #[serde(rename = "do")]
    act: String,
}

/// Names that Ollama knows, such as gemma4:e4b or hf.co/maker/model:Q4.
pub fn good_name(id: &str) -> bool {
    !id.is_empty() && id.len() < 160 && !id.contains("..") && id.starts_with(|c: char| c.is_ascii_alphanumeric()) && id.chars().all(|c| c.is_ascii_alphanumeric() || "._-/:".contains(c))
}

pub async fn change(State(app): State<Shared>, Json(b): Json<Act>) -> Answer {
    let have = here().await.ok_or("Ollama is not running. Start it from the Start menu and try again.")?;
    let one = have.iter().find(|h| h.id == b.id).ok_or("This model is no longer on this PC.")?;
    match b.act.as_str() {
        "use" => connect::use_small(&app, one.names.iter().find(|n| !n.starts_with("nijesho-")).map_or(one.id.as_str(), |n| plain(n))).await?,
        "remove" => {
            let s = app.small.lock().unwrap().clone();
            if s["model"] == json!(b.id) && matches!(s["at"].as_str(), Some("load" | "install")) {
                return Err("This model is still being downloaded. Stop the download first.".into());
            }
            let c = connect::near()?;
            // The copy with our settings shares the files, so the space is free only when both are gone.
            for name in &one.names {
                let r = c.delete(format!("{}/api/delete", ollama())).json(&json!({"model": name})).timeout(Duration::from_secs(60)).send().await.map_err(|_| "Ollama did not answer.")?;
                if !r.status().is_success() && r.status().as_u16() != 404 {
                    return Err("Ollama could not remove this model.".into());
                }
            }
            gone(&app, &b.id).await?;
            app.store.log("ai", &format!("Removed the model {} from this PC", title(&b.id)), "You");
        }
        _ => return Err("Unknown.".into()),
    }
    Ok(Json(describe(&app).await))
}

/// Chats that used a removed model go on with another one of this PC, or with the user's usual AI.
async fn gone(app: &App, id: &str) -> Result<(), String> {
    let (copy, left) = (copy_of(id), choices().await);
    app.store.change_ais(|_, list| {
        list.retain_mut(|a| {
            if a.kind != "small" || !a.models.iter().any(|m| m.id == copy) && a.end.model != copy {
                return true;
            }
            a.models = left.clone();
            if a.end.model == copy {
                a.end.model = left.first().map(|m| m.id.clone()).unwrap_or_default();
            }
            !left.is_empty()
        });
    })?;
    connect::tell(app);
    Ok(())
}

/// The connection for a model that is on this PC.
pub fn endpoint(model: &str) -> Endpoint {
    Endpoint { url: format!("{}/v1", ollama()), model: model.into(), context: CONTEXT, ..Default::default() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_right_model_for_a_pc() {
        // (memory, graphics card) in MB, as Windows and NVIDIA say
        assert_eq!(suggestion(32_600, 8192), "gemma4:e4b"); // RTX 3070 Ti
        assert_eq!(suggestion(65_000, 24_576), "gemma4:26b");
        assert_eq!(suggestion(32_600, 12_288), "gemma4:12b");
        assert_eq!(suggestion(16_200, 6144), "gemma4:e2b");
        assert_eq!(suggestion(16_200, 0), "gemma4:e2b");
        assert_eq!(suggestion(8_000, 0), "qwen3.5:2b");
        assert_eq!(fit(22.0, true, gb(32_600), gb(8192)), Fit::Good);
        assert_eq!(fit(22.0, true, gb(16_200), 0.0), Fit::No);
        assert_eq!(fit(8.0, false, gb(32_600), 0.0), Fit::Slow);
    }

    #[test]
    fn names() {
        assert!(good_name("gemma4:e4b") && good_name("hf.co/a/b-GGUF:Q4_K_M") && !good_name("a b") && !good_name("../x") && !good_name(""));
        assert_eq!(copy_of("hf.co/a/b:c"), "nijesho-hf.co-a-b-c");
        assert_eq!((title("nijesho-gemma4-e4b"), title("own:1b")), ("Gemma 4 E4B".into(), "own:1b".into()));
    }
}
