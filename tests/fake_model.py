"""Stands in for the language model, so that the tests need no graphics card."""
import asyncio
import json

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse, Response, StreamingResponse

from fake_google import google
from fake_service import packed, service

app = FastAPI()
app.include_router(service)
app.include_router(google)
state = {"running": 0, "most": 0, "finished": 0, "stopped": 0, "last": None}


@app.get("/health")
def health():
    return {}


@app.get("/state")
def read():
    return state


@app.post("/plan")
async def plan(request: Request):
    state["plan"] = (await request.body()).decode()
    return {}


@app.get("/v1/models")
def models():
    return {"data": [{"id": m} for m in ("fake", "locked", "strict", "no-tools", "all-zero", "an-embedding", "echo", "promise", "half")]}


@app.post("/tokenize")
async def tokenize(request: Request):
    return {"tokens": [0] * (len((await request.json())["content"]) // 4)}


@app.post("/v1/chat/completions")
async def chat(request: Request):
    body = await request.json()
    state["key"] = request.headers.get("authorization")
    model = body.get("model", "")
    if model == "locked" and state["key"] != "Bearer sk-right":
        return JSONResponse({"error": {"message": f"Bad key {state['key']}"}}, 401)
    if body["messages"][0]["content"].startswith("You write short titles"):
        return StreamingResponse(iter(["data: " + json.dumps({"choices": [{"delta": {"content": '"A fine title"'}, "finish_reason": "stop"}]}) + "\n\n"]))
    say = lambda text: StreamingResponse(iter(["data: " + json.dumps({"choices": [{"delta": {"content": text}, "finish_reason": "stop"}]}) + "\n\n"]))
    if body["messages"][0]["content"].startswith("You turn the description"):
        state["draft"] = body["messages"][-1]["content"]
        return say(state.get("plan") or "I cannot do that.")
    if body["messages"][0]["content"].startswith(("You edit ", "You write the notes", "You read one part")):  # a change to an open paper
        state["paper"] = body["messages"][-1]["content"]
        return say(state.get("plan") or '{"say": "Nothing to change.", "changes": []}')
    if body["messages"][0]["content"].startswith("You sort items"):  # the first possible answer that the item itself contains, else the last
        text = body["messages"][-1]["content"]
        words = text.split("Possible answers: ")[1].split("\n")[0].split(" / ")
        items = [i.split("]\n", 1)[1].lower() for i in text.split("\n\n[")[1:]]
        return say("\n".join(f"{n}: {next((w for w in words if w.lower() in i), words[-1])}" for n, i in enumerate(items, 1)))
    state["asks"] = state.get("asks", 0) + 1
    state["last"] = body
    if model == "echo":  # says back the last line of the user, for the private data guard
        text = body["messages"][-1]["content"].split("\n\n<context>")[0]
        return StreamingResponse(iter("data: " + json.dumps({"choices": [{"delta": {"content": c}}]}) + "\n\n" for c in text))
    if model == "strict" and ("max_tokens" in body or "temperature" in body):  # like newer hosted models
        name = "max_tokens" if "max_tokens" in body else "temperature"
        return JSONResponse({"error": {"message": f"Unsupported parameter: '{name}'"}}, 400)
    if model == "no-tools":
        return JSONResponse({"error": {"message": "no-tools does not support tools"}}, 400)
    if model == "promise":  # says what it will do, and stops
        text = "I will open the file." if sum(m["role"] == "user" for m in body["messages"]) == 1 else "Done: 20 days."
        return StreamingResponse(iter(["data: " + json.dumps({"choices": [{"delta": {"content": text}, "finish_reason": "stop"}]}) + "\n\n"]))
    if model == "half" and body["messages"][-1]["role"] == "user":  # a call that is cut off in the middle
        part = {"index": 0, "id": "h", "function": {"name": "run_python", "arguments": '{"code": "x'}}
        return StreamingResponse(iter(["data: " + json.dumps({"choices": [{"delta": {"tool_calls": [part]}, "finish_reason": "length"}]}) + "\n\n"]))
    if model == "all-zero":  # two whole calls, both with the number 0
        parts = [{"index": 0, "id": f"x{i}", "function": {"name": "read_file", "arguments": json.dumps({"path": p})}} for i, p in enumerate("ab")]
        return StreamingResponse(iter("data: " + json.dumps({"choices": [{"delta": {"tool_calls": [p]}}]}) + "\n\n" for p in parts))
    slow = "slow" in body["messages"][-1]["content"]

    # "SCRIPT [[tool, arguments], ...]" as the task makes the fake model ask for those tools one by one.
    task = max((i for i, m in enumerate(body["messages"]) if m["role"] == "user"), default=0)
    text = body["messages"][task]["content"].split("\n\n<context>")[0]
    if text.startswith("SAY "):
        return say(text[4:])
    if text.startswith("SCRIPT "):
        calls, step = json.loads(text[7:]), sum(m["role"] == "tool" for m in body["messages"][task:])
        if step < len(calls):
            name, args = calls[step]
            delta = {"tool_calls": [{"index": 0, "id": f"c{step}", "function": {"name": name, "arguments": json.dumps(args)}}]}
            return StreamingResponse(iter(["data: " + json.dumps({"choices": [{"delta": delta, "finish_reason": "tool_calls"}]}) + "\n\n"]))

    async def stream():
        state["running"] += 1
        state["most"] = max(state["most"], state["running"])
        done = False
        try:
            for word in ["Hello ", "there."] * (30 if slow else 2):
                yield "data: " + json.dumps({"choices": [{"delta": {"content": word}}]}) + "\n\n"
                await asyncio.sleep(0.1)
            yield "data: " + json.dumps({"choices": [], "usage": {"prompt_tokens": len(json.dumps(body)) // 3, "completion_tokens": 20}}) + "\n\n"
            yield "data: " + json.dumps({"choices": [{"delta": {}, "finish_reason": "stop"}]}) + "\n\ndata: [DONE]\n\n"
            done = True
        finally:
            state["running"] -= 1
            state["finished" if done else "stopped"] += 1

    return StreamingResponse(stream(), media_type="text/event-stream")


@app.get("/claude/models")
def claude_models(request: Request):
    if request.headers.get("x-api-key") != "sk-ant":
        return JSONResponse({"error": {"message": "invalid x-api-key"}}, 401)
    yes = {"supported": True}
    return {"data": [{"id": "claude-opus-5-6", "display_name": "Claude Opus 5.6", "max_input_tokens": 1000000, "max_tokens": 128000, "capabilities": {"effort": {"supported": True, "low": yes, "medium": yes, "high": yes, "xhigh": {"supported": False}}}},
                     {"id": "claude-haiku-4-5", "display_name": "Claude Haiku 4.5", "max_input_tokens": 200000, "max_tokens": 64000}]}


@app.post("/claude/messages")
async def claude(request: Request):
    body = await request.json()
    state["claude"], state["beta"] = body, request.headers.get("anthropic-beta")
    last = body["messages"][-1]["content"]
    if body["model"] == "claude-haiku-4-5" and "fallbacks" in body:
        return JSONResponse({"type": "error", "error": {"type": "invalid_request_error", "message": "fallbacks: not supported"}}, 400)
    events = [{"type": "message_start", "message": {"usage": {"input_tokens": 10, "cache_read_input_tokens": 90}}}]
    if last[-1]["type"] == "text" and last[-1]["text"].startswith("read"):
        events += [{"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": "", "signature": ""}},
                   {"type": "content_block_delta", "index": 0, "delta": {"type": "signature_delta", "signature": "SIG"}},
                   {"type": "content_block_stop", "index": 0},
                   {"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "toolu_1", "name": "read_file", "input": {}}},
                   {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "{\"path\": \"no"}},
                   {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": "te.txt\"}"}},
                   {"type": "content_block_stop", "index": 1}, {"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 12}}]
    else:
        events += [{"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
                   {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Done by Claude."}},
                   {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 5}}]
    return StreamingResponse(iter(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events + [{"type": "message_stop"}]))


@app.post("/router/auth/keys")
async def router_key(request: Request):
    import base64
    import hashlib
    b = await request.json()
    mark = base64.urlsafe_b64encode(hashlib.sha256(b["code_verifier"].encode()).digest()).decode().rstrip("=")
    return {"key": "sk-or-1"} if b["code"] == mark else JSONResponse({"error": "bad"}, 403)


@app.get("/router/models")
def router_models():
    return {"data": [{"id": "openrouter/free", "name": "Free models", "context_length": 200000, "supported_parameters": ["tools", "reasoning"], "pricing": {"prompt": "0", "completion": "0"}},
                     {"id": "no/tools", "supported_parameters": ["temperature"]}]}


@app.post("/router/chat/completions")
async def router_chat(request: Request):
    return await chat(request)


ollama = {"models": [], "context": 0}


@app.get("/api/version")
def ollama_version():
    return {"version": "1"}


@app.post("/api/pull")
async def pull(request: Request):
    name = (await request.json())["model"]

    async def go():
        for n in range(0, 101, 20):
            yield json.dumps({"status": "pulling", "digest": "a", "total": 1000, "completed": n * 10}) + "\n"
            await asyncio.sleep(0.1)
        ollama["models"].append(name)
        yield json.dumps({"status": "success"}) + "\n"

    return StreamingResponse(go())


@app.get("/api/tags")
def tags():
    return {"models": [{"name": n if ":" in n else f"{n}:latest", "size": 6_600_000_000} for n in ollama["models"]] + [{"name": "far:cloud", "size": 300}]}


@app.delete("/api/delete")
async def delete(request: Request):
    name = (await request.json())["model"].removesuffix(":latest")
    if name not in ollama["models"]:
        return JSONResponse({"error": "not found"}, 404)
    ollama["models"].remove(name)


@app.post("/api/create")
async def create(request: Request):
    b = await request.json()
    ollama["context"] = b["parameters"]["num_ctx"]
    if b["model"] not in ollama["models"]:
        ollama["models"].append(b["model"])
    state["ollama"] = b
    return {"status": "success"}


@app.get("/ready/{path:path}")
def ready(path: str, request: Request):
    """The files of the makers of ready-made agents and skills."""
    if "/tar.gz/" in path:
        return Response(packed(path, str(request.base_url).rstrip("/")))
    if path.endswith("SKILL.md"):
        return PlainTextResponse("---\nname: x\ndescription: Use for cover letters\n---\n# Write\nBe polite.")
    if path.endswith(".md") and "/agents/" in path:
        return PlainTextResponse("---\nname: y\ndescription: d\ntools: Read\n---\nYou are an EXPERT planner.")
    return PlainTextResponse("no", 404) if "broken" in path else PlainTextResponse("file " + path)
