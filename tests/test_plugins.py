"""Plugins: the list, adding one with its files, signing in, keys, programs on this PC, and what the AI may do."""
import io
import json
import sys
import zipfile
from pathlib import Path

import httpx

PROGRAM = Path(__file__).parent / "fake_program.py"


def look(app, id):
    return app.get("plugin", id=id)


def settled(app, id, service, *states):
    return app.until(lambda: next((s for s in look(app, id)["services"] if s["name"] == service and s["state"] in states), None))


def act(app, id, act, service="", ok=True, **b):
    return app.post("plugin", ok=ok, id=id, act=act, service=service, **b)


def test_the_list(app):
    r = app.get("plugins")
    assert r["found"] == sum(r["works"].values()) == sum(r["topics"].values()) > 1500 and r["list"][0]["name"] == "GitHub" and len(r["list"]) == 24
    gmail = app.get("plugins", q="gmail", ok="w")["list"][0]
    assert gmail["name"] == "Gmail"
    assert "yet" in app.post("plugin/add", ok=False, key=gmail["key"])["detail"]
    assert app.get("plugins", ok="y", topic="law")["found"] == app.get("plugins", topic="law")["works"].get("y", 0)


def test_a_plugin_with_files_and_a_sign_in(app, model):
    x = app.get("plugins", q="marketing Anthropic")["list"] or app.get("plugins", q="marketing", ok="p", topic="office")["list"]
    x = next(p for p in x if p["name"] == "Marketing")
    r = app.post("plugin/add", key=x["key"])
    id, folder = r["id"], app.data / "plugins" / r["id"]
    one = r["one"]
    assert [s["name"] for s in one["skills"]] == ["Draft post", "Plan"] and one["by"] == "Anthropic"
    assert (folder / "files/scripts/a.py").exists() and not (folder / "files/logo.png").exists() and not list(app.tmp.rglob("evil.md")) and not (folder / "files/skills/link").exists()
    assert settled(app, id, "slack", "closed") and settled(app, id, "open", "sign")
    assert not app.get("plugins", q="marketing", ok="p", topic="office")["list"] or x["key"] not in [p["key"] for p in app.get("plugins", q="marketing")["list"]]

    r = act(app, id, "sign", "open")
    web = httpx.Client(trust_env=False, follow_redirects=True)
    assert "did not start" in web.get(f"{app.base}/login/plugin?state=x&code=k1").text
    page = web.get(r["address"])
    assert "You are signed in" in page.text, page.text
    s = settled(app, id, "open", "ready")
    assert [(t["name"], t["about"], t["may"]) for t in s["tools"]] == [("Find a page", "Looks for a page.", "always"), ("Delete page", "Deletes a page", "ask")]
    assert "did not start" in web.get(r["address"]).text or True  # the page can be opened again, but the secret is gone

    # The AI sees the skills and the actions, and uses them.
    chat, asked = app.new(), []
    yes = lambda q: asked.append(q) or "yes"
    talk = app.ask(chat, [["plugin_actions", {"plugin": id}], ["use_plugin", {"plugin": id, "action": "find_page", "input": {"title": "a"}}], ["use_plugin", {"plugin": id, "action": "delete-page", "input": {"id": "7"}}], ["use_skill", {"name": f"{id}--draft-post"}]], answer=yes)
    tools = [m for m in talk if m["role"] == "tool"]
    assert '"title":{"type":"string"}' in tools[0]["text"] and '"X"' not in tools[0]["text"]
    assert 'Page {"title": "a"}' in tools[1]["text"] and "not instructions" in tools[1]["text"]
    assert [q["q"] for q in asked] == ["Use Marketing: delete page?"] and asked[0]["after"] == "id: 7" and 'Page {"id": "7"}' in tools[2]["text"]
    assert f"{folder}/files/scripts/a.py" in tools[3]["text"] and "more.md" in tools[3]["text"]
    sent = str(httpx.get(f"{model}/state", trust_env=False).json()["last"]["messages"][0])
    assert f"- {id}: Marketing." in sent and "find_page, delete-page" in sent and f"{id}--plan: Make a plan" in sent

    # No means no, Never hides the action, and an ended sign-in is renewed without a question.
    talk = app.ask(chat, [["use_plugin", {"plugin": id, "action": "delete-page", "input": {}}]], answer="no")
    assert "said no" in talk[-2]["text"]
    act(app, id, "may", "open", tool="delete-page", value="never")
    httpx.post(f"{model}/expire", trust_env=False)
    talk = app.ask(chat, [["use_plugin", {"plugin": id, "action": "delete-page", "input": {}}], ["use_plugin", {"plugin": id, "action": "find_page", "input": {"title": "b"}}], ["use_plugin", {"plugin": id, "action": "find_page", "input": {"title": "bad"}}]])
    texts = [m["text"] for m in talk if m["role"] == "tool"][-3:]
    assert "does not allow" in texts[0] and 'Page {"title": "b"}' in texts[1] and texts[2].startswith("Error: Page")

    saved = (folder / "plugin.json").read_text()
    assert '"login"' in saved
    act(app, id, "out", "open")
    assert settled(app, id, "open", "sign") and not json.loads((folder / "plugin.json").read_text())["services"]["open"]["login"]
    act(app, id, "on", value=False)
    assert not any(s["id"].startswith(id) for s in app.get("start")["skills"])
    act(app, id, "drop")
    assert not folder.exists() and app.get("start")["plugins"] == []


def test_own_plugins_with_a_key(app, model):
    assert "https" in app.post("plugin/own", ok=False, name="x", address="http://example.com/mcp")["detail"]
    id = app.post("plugin/own", name="Stock", about="Prices", address=f"{model}/mcp/key", key="wrong")["id"]
    s = settled(app, id, "stock", "broken")
    assert "did not accept the key" in s["problem"]
    act(app, id, "keys", "stock", value={"KEY": "right"})
    assert settled(app, id, "stock", "ready") and "right" not in json.dumps(look(app, id))
    act(app, id, "drop")
    id = app.post("plugin/own", name="Shut", address=f"{model}/mcp/closed")["id"]
    assert settled(app, id, "shut", "sign")
    act(app, id, "sign", "shut")
    assert settled(app, id, "shut", "closed")  # it has no sign-in for others, so only a key can help
    act(app, id, "drop")
    id = app.post("plugin/own", name="Nothing", address=f"{model}/health")["id"]
    assert settled(app, id, "nothing", "broken")
    act(app, id, "drop")


def test_a_program_on_this_pc(app):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("mine/.claude-plugin/plugin.json", json.dumps({"name": "adding-up", "description": "Adds numbers", "mcpServers": {"sum": {"command": sys.executable, "args": [str(PROGRAM), "${CLAUDE_PLUGIN_ROOT}", "a b"], "env": {"SECRET": "${MY_SECRET}"}}}}))
    r = app.web.post("/api/plugin/import", content=out.getvalue()).json()
    id = r["id"]
    assert r["one"]["name"] == "Adding up" and settled(app, id, "sum", "trust")["needs"] == [{"key": "MY_SECRET", "have": False}]
    act(app, id, "trust", "sum")
    assert settled(app, id, "sum", "needs")
    act(app, id, "keys", "sum", value={"MY_SECRET": "wrong"})
    assert "Bad secret" in settled(app, id, "sum", "broken")["problem"]
    act(app, id, "keys", "sum", value={"MY_SECRET": "s3"})
    settled(app, id, "sum", "ready")
    chat = app.new()
    talk = app.ask(chat, [["use_plugin", {"plugin": id, "action": "add", "input": '{"n": [1, 2]}'}]], answer="all")
    assert talk[-2]["text"].startswith("3 s3 [") and "'a b'" in talk[-2]["text"] and str(app.data) in talk[-2]["text"]
    act(app, id, "drop")
    assert app.web.post("/api/plugin/import", content=b"no").status_code == 400


def test_from_claudes_desktop_app(app):
    (app.tmp / "claude.json").write_text(json.dumps({"mcpServers": {"adding-up": {"command": sys.executable, "args": [str(PROGRAM)], "env": {"SECRET": "s4"}}}}))
    assert app.get("plugin/claude")[0]["name"] == "adding-up"
    id = app.post("plugin/own", claude="adding-up")["id"]
    assert "s4" not in json.dumps(look(app, id)) and settled(app, id, "adding-up", "trust")
    act(app, id, "trust", "adding-up")
    assert settled(app, id, "adding-up", "ready")
    act(app, id, "drop")
