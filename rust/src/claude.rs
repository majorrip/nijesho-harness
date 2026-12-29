//! Claude's own format (the Messages API). It is used instead of the OpenAI format because Anthropic recommends it, and
//! because only it can reuse earlier reading, which makes long jobs cheaper.
use std::sync::atomic::Ordering;
use std::time::Instant;

use futures_util::StreamExt;
use serde_json::{Value, json};

use crate::endpoint::{Answer, Call, Endpoint, Event, FALLBACK};
use crate::store::Message;

pub const VERSION: &str = "2026-10-21";
pub const ADDRESS: &str = "https://api.anthropic.com/v1";

fn blocks(end: &Endpoint, m: &Message) -> Vec<Value> {
    // Claude's own blocks go back exactly as they came, but only to the model that wrote them.
    if m.raw["model"] == json!(end.model) && let Some(own) = m.raw["blocks"].as_array() {
        return own.clone();
    }
    let mut out = Vec::new();
    let text = m.text();
    if m.role == "tool" {
        out.push(json!({"type": "tool_result", "tool_use_id": m.call_id, "content": text, "is_error": text.starts_with("Error: ")}));
        return out;
    }
    if !text.trim().is_empty() {
        out.push(json!({"type": "text", "text": text}));
    }
    out.extend(m.calls.iter().map(|c| json!({"type": "tool_use", "id": c.id, "name": c.name, "input": serde_json::from_str::<Value>(&c.arguments).unwrap_or(json!({}))})));
    out
}

pub fn body(end: &Endpoint, system: &str, messages: &[Message], tools: &Value) -> Value {
    // All results of one step belong in one message, so neighbours with the same role are put together.
    let mut all: Vec<Value> = Vec::new();
    for m in messages {
        let role = if m.role == "assistant" { "assistant" } else { "user" };
        let mut list = blocks(end, m);
        if list.is_empty() {
            list.push(json!({"type": "text", "text": "(no text)"}));
        }
        match all.last_mut().filter(|l| l["role"] == role) {
            Some(last) => last["content"].as_array_mut().unwrap().extend(list),
            None => all.push(json!({"role": role, "content": list})),
        }
    }
    let tools: Vec<Value> = tools.as_array().into_iter().flatten().map(|t| {
        let f = &t["function"];
        json!({"name": f["name"], "description": f["description"], "input_schema": f["parameters"], "eager_input_streaming": true})
    }).collect();
    let mut body = json!({"model": end.model, "max_tokens": end.answer_size().max(16_000).min(if end.most > 0 { end.most } else { 64_000 }), "stream": true,
        "system": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}], "messages": all, "cache_control": {"type": "ephemeral"}});
    if !tools.is_empty() {
        body["tools"] = json!(tools);
    }
    if !end.effort.is_empty() {
        // Models with levels of effort think by themselves. When old results are cleared from the talk, thoughts that were
        // tied to them are left out instead of refusing the whole request.
        body["output_config"] = json!({"effort": end.effort});
        body["thinking"] = json!({"type": "adaptive", "block_binding": {"prefix_mismatch_behavior": "drop_block"}});
    }
    if end.refused.load(Ordering::Relaxed) & FALLBACK == 0 {
        body["fallbacks"] = json!("default");
    }
    body
}

pub async fn think(end: &Endpoint, system: &str, messages: &[Message], tools: &Value, tell: &mut impl FnMut(Event)) -> Result<Answer, String> {
    for _ in 0..2 {
        let body = body(end, system, messages, tools);
        let mut beta = vec![];
        if body.get("thinking").is_some() {
            beta.push("thinking-binding-controls-2026-08-01");
        }
        if body.get("fallbacks").is_some() {
            beta.push("server-side-fallback-2026-07-01");
        }
        let mut req = end.request(reqwest::Method::POST, "/messages")?.header("anthropic-version", VERSION);
        if !beta.is_empty() {
            req = req.header("anthropic-beta", beta.join(","));
        }
        let res = req.json(&body).send().await.map_err(|_| end.silent())?;
        let status = res.status().as_u16();
        if status == 200 {
            return read(end, res, tell).await;
        }
        let raw = res.text().await.unwrap_or_default();
        if status == 400 && raw.contains("fallback") && body.get("fallbacks").is_some() {
            end.refused.fetch_or(FALLBACK, Ordering::Relaxed); // this model has no stand-in
            continue;
        }
        return Err(end.explain(status, &raw));
    }
    Err("Claude did not accept the request.".into())
}

async fn read(end: &Endpoint, res: reqwest::Response, tell: &mut impl FnMut(Event)) -> Result<Answer, String> {
    let (mut stream, mut buffer) = (res.bytes_stream(), Vec::<u8>::new());
    let (mut blocks, mut inputs): (Vec<Value>, Vec<String>) = (vec![], vec![]);
    let (mut out, mut reason, mut last) = (Answer::default(), String::new(), Instant::now());
    while let Some(chunk) = stream.next().await {
        buffer.extend_from_slice(&chunk.map_err(|_| "The connection to Claude was lost.")?);
        while let Some(at) = buffer.iter().position(|b| *b == b'\n') {
            let line: Vec<u8> = buffer.drain(..=at).collect();
            let line = String::from_utf8_lossy(&line);
            let Some(data) = line.trim().strip_prefix("data:") else { continue };
            let data: Value = serde_json::from_str(data.trim()).map_err(|_| "Claude sent an answer that cannot be read.")?;
            let at = data["index"].as_u64().unwrap_or(0) as usize;
            match data["type"].as_str().unwrap_or("") {
                "message_start" => {
                    let u = &data["message"]["usage"];
                    out.read = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"].iter().filter_map(|k| u[*k].as_u64()).sum();
                }
                "content_block_start" => {
                    blocks.resize(blocks.len().max(at + 1), Value::Null);
                    inputs.resize(blocks.len(), String::new());
                    blocks[at] = data["content_block"].clone();
                }
                "content_block_delta" if at < blocks.len() => {
                    let (block, d) = (&mut blocks[at], &data["delta"]);
                    let mut add = |key: &str| {
                        let more = d[key].as_str().unwrap_or("");
                        block[key] = json!(block[key].as_str().unwrap_or("").to_string() + more);
                    };
                    match d["type"].as_str().unwrap_or("") {
                        "text_delta" => {
                            add("text");
                            tell(Event::Text(d["text"].as_str().unwrap_or("").into()));
                        }
                        "thinking_delta" => add("thinking"),
                        "signature_delta" => add("signature"),
                        "input_json_delta" => inputs[at].push_str(d["partial_json"].as_str().unwrap_or("")),
                        _ => {}
                    }
                    if last.elapsed().as_millis() > 700 && d["type"] != "text_delta" {
                        last = Instant::now();
                        tell(if d["type"] == "input_json_delta" { Event::Preparing(blocks[at]["name"].as_str().unwrap_or("").into(), inputs[at].len()) } else { Event::Thinking });
                    }
                }
                "message_delta" => {
                    if let Some(r) = data["delta"]["stop_reason"].as_str() {
                        reason = r.into();
                    }
                    out.wrote = data["usage"]["output_tokens"].as_u64().unwrap_or(out.wrote);
                }
                "error" => return Err(end.explain(if data["error"]["type"] == "overloaded_error" { 529 } else { 500 }, &data.to_string())),
                _ => {}
            }
        }
    }
    if reason.is_empty() {
        return Err("The connection to Claude was lost.".into());
    }
    // After a stand-in took over, thoughts and calls of the first model must not go back.
    if let Some(cut) = blocks.iter().rposition(|b| b["type"] == "fallback") {
        let mut n = 0;
        let keep: Vec<bool> = blocks.iter().map(|b| { n += 1; n > cut || matches!(b["type"].as_str(), Some("text" | "fallback")) }).collect();
        let mut k = keep.iter();
        blocks.retain(|_| *k.next().unwrap());
        let mut k = keep.iter();
        inputs.retain(|_| *k.next().unwrap());
    }
    let run = matches!(reason.as_str(), "tool_use" | "max_tokens");
    for (b, input) in blocks.iter_mut().zip(&inputs) {
        match b["type"].as_str().unwrap_or("") {
            "text" => out.content.push_str(b["text"].as_str().unwrap_or("")),
            "tool_use" => {
                if !input.trim().is_empty() {
                    b["input"] = serde_json::from_str::<Value>(input).ok().filter(Value::is_object).unwrap_or(json!({}));
                }
                if run {
                    out.calls.push(Call { id: b["id"].as_str().unwrap_or("").into(), name: b["name"].as_str().unwrap_or("").into(), arguments: input.clone(), extra: Value::Null });
                }
            }
            _ => {}
        }
    }
    if !run {
        blocks.retain(|b| b["type"] != "tool_use");
    }
    blocks.retain(|b| !b.is_null() && !(b["type"] == "text" && b["text"].as_str().unwrap_or("").trim().is_empty()));
    out.cut = reason == "max_tokens" || reason == "model_context_window_exceeded";
    out.refused = reason == "refusal";
    out.raw = if blocks.is_empty() { Value::Null } else { json!({"model": end.model, "blocks": blocks}) };
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn results_of_one_step_go_back_together() {
        let end = Endpoint { model: "claude-opus-5-6".into(), context: 200_000, effort: "medium".into(), api: "claude".into(), ..Default::default() };
        let call = |id: &str| Call { id: id.into(), name: "read_file".into(), arguments: "{\"path\":\"a\"}".into(), extra: Value::Null };
        let own = json!([{"type": "thinking", "thinking": "", "signature": "s"}, {"type": "tool_use", "id": "1", "name": "read_file", "input": {}}]);
        let talk = [
            Message::new("user", "Hi"),
            Message { calls: vec![call("1")], raw: json!({"model": "claude-opus-5-6", "blocks": own}), ..Message::new("assistant", "") },
            Message { call_id: "1".into(), ..Message::new("tool", "one") },
            Message { call_id: "2".into(), ..Message::new("tool", "Error: two") },
        ];
        let b = body(&end, "S", &talk, &json!([]));
        assert_eq!(b["messages"].as_array().unwrap().len(), 3);
        assert_eq!(b["messages"][1]["content"], own);
        assert_eq!(b["messages"][2]["content"][1]["is_error"], true);
        // Another model does not get these thoughts.
        let b = body(&Endpoint { model: "claude-sonnet-5-6".into(), ..end }, "S", &talk, &json!([]));
        assert_eq!(b["messages"][1]["content"], json!([{"type": "tool_use", "id": "1", "name": "read_file", "input": {"path": "a"}}]));
    }
}
