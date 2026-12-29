"""The app without its screen: chats, jobs, files, undo, connections. The AI is a fake one that follows a script."""
import base64
import hashlib
import io
import json
import re
import zipfile

import httpx
import pytest


def told(model):
    """All that the AI was sent in the newest request, without the instructions."""
    return "\n".join(str(m["content"]) for m in httpx.get(f"{model}/state", trust_env=False).json()["last"]["messages"][1:])


def last(talk):
    return talk[-1]


def test_a_chat_is_saved(app):
    id = app.new()
    talk = app.ask(id, "hello there")
    assert [m["role"] for m in talk] == ["user", "assistant"] and talk[1]["text"] == "Hello there.Hello there."
    assert talk[1]["more"]["usage"]["read"] > 1000 and "fake" in talk[1]["more"]["by"]
    app.stop()
    app.start()
    assert app.talk(id) == talk
    assert app.get("search", q="hello THERE")[0]["id"] == id
    assert app.get("start")["chats"][0]["title"] == "hello there"


def test_titles(app):
    id = app.new()
    app.ask(id, "a first message that is long enough to need a title")
    app.until(lambda: app.get("chat", id=id)["title"] == "A fine title")
    app.post("chat", id=id, title="Mine")
    app.ask(id, "another long message that could change the title again")
    assert app.get("chat", id=id)["title"] == "Mine"
    app.post("chat", id=id, remove=True)
    assert app.web.get("/api/chat", params={"id": id}).status_code == 400


def test_files_need_a_yes_and_go_back(app):
    (app.office / "a.txt").write_text("one two")
    id = app.new(folder=True)
    asked = []
    script = [["read_file", {"path": "a.txt"}], ["edit_file", {"path": "a.txt", "old_text": "two", "new_text": "three"}], ["write_file", {"path": "sub/b.docx", "content": "# Hi"}]]
    more = last(app.ask(id, script, lambda q: asked.append(q["q"]) or "yes"))["more"]
    assert asked == ["Change a.txt?", "Create sub/b.docx?"]
    assert more["changes"] == [{"path": "a.txt", "what": "Changed"}, {"path": "sub/b.docx", "what": "Made"}]
    assert (app.office / "a.txt").read_text() == "one three" and (app.office / "sub/b.docx").exists()
    app.stop()
    app.start()  # undo works after a restart
    assert app.post("undo", job=more["job"]) == {"undone": True}
    assert (app.office / "a.txt").read_text() == "one two" and not (app.office / "sub/b.docx").exists()
    assert app.post("undo", job=more["job"]) == {"undone": False}
    (app.office / "a.txt").write_text("mine")
    assert app.post("undo", job=more["job"])["other"] == ["a.txt"]
    assert app.get("change", job=more["job"], path="a.txt") == {"before": "one two", "after": "one three"}
    kinds = [x["kind"] for x in app.get("log")]
    assert {"read", "file", "folder", "ai"} <= set(kinds)


def test_no_and_all(app):
    id = app.new(folder=True)
    talk = app.ask(id, [["write_file", {"path": "no.txt", "content": "x"}]], "no")
    assert not (app.office / "no.txt").exists() and "said no" in talk[-2]["text"] and talk[-2]["more"]["ok"] is False
    asked = []
    app.ask(id, [["write_file", {"path": "x1.txt", "content": "x"}], ["write_file", {"path": "x2.txt", "content": "x"}]], lambda q: asked.append(1) or "all")
    assert len(asked) == 1 and (app.office / "x2.txt").exists()


def test_own_folder_needs_no_question_for_new_files(app):
    id = app.new()
    asked = []
    app.ask(id, [["write_file", {"path": "note.txt", "content": "x"}], ["write_file", {"path": "note.txt", "content": "y"}]], lambda q: asked.append(q["q"]) or "yes")
    assert asked == ["Replace note.txt?"] and next(app.docs.glob("*/note.txt")).read_text() == "y"


def test_every_chat_has_its_own_files(app, model):
    files = lambda id: [f["path"] for f in app.get("files", chat=id)["files"]]
    before = set(app.docs.glob("*")) if app.docs.exists() else set()
    one, two = app.new(), app.new()
    assert files(one) == [] and not (set(app.docs.glob("*")) - before)  # looking makes no folder
    app.ask(one, "SCRIPT " + json.dumps([["write_file", {"path": "only here.txt", "content": "x"}]]))
    assert files(one) == ["only here.txt"] and files(two) == []
    app.ask(two, "hello")
    assert "The folder is empty." in told(model) and "only here" not in told(model)
    out = [m["text"] for m in app.ask(two, [["search_files", {"query": "x"}], ["read_file", {"path": "only here.txt"}]]) if m["role"] == "tool"]
    assert "only here" not in out[0] and "There is no file" in out[1] and files(two) == []
    app.ask(two, [["write_file", {"path": "only here.txt", "content": "y"}]])
    made = sorted(p.read_text() for p in app.docs.glob("*/only here.txt"))
    assert made == ["x", "y"]
    third = app.new()
    app.ask(third, "Prices: for/paper?")
    assert not list(app.docs.glob("*Prices*"))  # nothing was saved, so no empty folder stays behind
    # The folder of the first setup does not come back in every new chat.
    app.post("folder")
    assert files(app.new()) == []


def test_pointing_to_an_older_chat(app, model):
    old = app.new()
    app.ask(old, "SCRIPT " + json.dumps([["write_file", {"path": "zebra.txt", "content": "stripes"}]]))
    title = app.get("chat", id=old)["title"]
    kept = next(app.docs.glob("*/zebra.txt"))
    tools = lambda talk: [m["text"] for m in talk if m["role"] == "tool"]
    # The user picks it.
    new = app.new()
    ref = app.post("refer", chat=new, old=old)
    copy = f"attached/{ref['name']}/zebra.txt"
    assert ref["title"] == title and [f["name"] for f in ref["files"]] == ["zebra.txt"]
    app.ask(new, "hello")
    assert copy in told(model) and f'older chat "{title}"' in told(model)
    out = tools(app.ask(new, [["search_files", {"query": "stripes"}], ["read_file", {"path": copy}], ["read_file", {"path": f"attached/{ref['name']}/Chat.md"}]]))
    assert copy in out[0] and "stripes" in out[1] and "User: SCRIPT" in out[2]
    assert app.get("files", chat=new)["files"] == [] and kept.read_text() == "stripes"
    # A later change in the older chat arrives with the next question.
    kept.write_text("spots and stripes")
    assert "spots" in tools(app.ask(new, [["read_file", {"path": copy}]]))[-1]
    # Taking it out removes the copies only.
    app.post("refer", chat=new, old=old, remove=True)
    assert "There is no file" in tools(app.ask(new, [["read_file", {"path": copy}]]))[-1]
    assert kept.exists() and not app.get("chat", id=new)["refs"]
    # The AI finds it, and a no brings nothing.
    third, asked = app.new(), []
    out = tools(app.ask(third, [["older_chats", {"words": "zebra"}], ["older_chats", {"id": old}], ["read_file", {"path": copy}]], lambda q: asked.append(q["q"]) or "no"))
    assert f"id {old}" in out[0] and asked == [f"Bring in the older chat “{title}”?"] and "no file" in out[2]
    assert not app.get("chat", id=third)["refs"]
    out = tools(app.ask(third, [["older_chats", {"id": old}], ["read_file", {"path": copy}]], lambda q: "yes"))
    assert "spots" in out[-1]
    assert app.web.post("/api/refer", json={"chat": third, "old": "../x"}).status_code >= 400


def test_older_chats_keep_their_files(app):
    app.stop()
    app.docs.mkdir(parents=True, exist_ok=True)
    for n in ["mine.txt", "other.txt"]:
        (app.docs / n).write_text(n)
    (app.docs / "nijesho-rules.txt").write_text("Always say hello")
    old = {"id": "cold1", "title": "Old", "used": 1, "messages": [{"role": "user", "content": "make it"}, {"role": "tool", "content": "mine.txt other.txt"}, {"role": "assistant", "content": "Done", "more": {"changes": [{"path": "mine.txt", "what": "Made"}]}}]}
    (app.data / "chats").mkdir(parents=True, exist_ok=True)
    (app.data / "chats/cold1.json").write_text(json.dumps(old))
    app.start()
    try:
        assert [f["path"] for f in app.get("files", chat="cold1")["files"]] == ["mine.txt"]
        asked = []
        app.ask("cold1", [["read_file", {"path": "mine.txt"}], ["write_file", {"path": "other.txt", "content": "z"}]], lambda q: asked.append(q["q"]) or "no")
        assert asked == ["Replace other.txt?"] and (app.docs / "other.txt").read_text() == "other.txt"
    finally:
        for n in ["mine.txt", "other.txt", "nijesho-rules.txt"]:
            (app.docs / n).unlink()


def test_commands(app):
    id = app.new()
    assert "no tool" in app.ask(id, [["run_command", {"command": "echo hi"}]])[-2]["text"]
    id = app.new(folder=True)
    asked = []
    talk = app.ask(id, [["run_command", {"command": "echo hi; pwd"}], ["run_command", {"command": "exit 3"}]], lambda q: asked.append(q["after"]) or "all")
    assert asked == ["echo hi; pwd", "exit 3"]  # a yes for one is not a yes for the next
    assert talk[-4]["text"] == f"hi\n{app.office.resolve()}" and "code 3" in talk[-2]["text"]


def test_plan(app):
    id = app.new()
    talk = app.ask(id, [["make_plan", {"steps": ["a", "b"]}]], lambda q: {"go": True, "steps": ["a", "c"]})
    assert "2. c" in talk[-2]["text"]
    talk = app.ask(id, [["make_plan", {"steps": ["a", "b"]}]], lambda q: {"go": False})
    assert last(talk)["more"]["stopped"]


def test_stop_and_correct(app):
    id = app.new()
    app.post("send", chat=id, text="slow please")
    app.until(lambda: (app.live(id) or {}).get("text"))
    app.post("stop", chat=id)
    talk = app.finish(id)
    assert last(talk)["more"]["stopped"] and last(talk)["text"].startswith("Hello")
    app.post("send", chat=id, text="slow again")
    app.until(lambda: (app.live(id) or {}).get("text"))
    app.post("send", chat=id, text="shorter")
    talk = app.finish(id)
    assert [m["text"] for m in talk if m["role"] == "user"] == ["slow please", "slow again", "shorter"] and talk[-2]["more"]["steer"]


def test_versions_and_threads(app):
    id = app.new()
    app.ask(id, "first")
    app.ask(id, "second")
    talk = app.ask(id, "first, better", at=0)
    assert len(talk) == 2 and talk[0]["more"] == {"version": 1, "versions": 2}
    app.post("version", chat=id, at=0, to=0)
    assert [m["text"] for m in app.talk(id)][::2] == ["first", "second"]
    t = app.post("thread", chat=id, name="New thread", start=1)["id"]
    app.post("send", chat=id, thread=t, text="about this")
    app.until(lambda: app.live(f"{id}/{t}") is None)
    c = app.get("chat", id=id)["threads"][0]
    assert c["name"] == "about this" and [m["role"] for m in c["messages"]] == ["user", "assistant"] * 2
    app.post("thread", chat=id, id=t, name="Named")
    app.post("thread", chat=id, id=t, state="closed")
    assert app.get("chat", id=id)["threads"][0] | {"messages": 0} == {"id": t, "name": "Named", "named": True, "from": "", "state": "closed", "messages": 0}


def test_memory_and_rules_reach_the_ai(app, model):
    id = app.new(folder=True)
    assert "I will remember" in last(app.ask(id, "Remember that our year starts in July"))["text"]
    assert "never remembered" in last(app.ask(id, "remember that my password is x1234"))["text"]
    app.post("settings", profile={"name": "Rina"})
    app.post("rules", folder=str(app.office.resolve()), sub="letters", text="Write politely")
    app.ask(id, "hello")
    body = httpx.get(f"{model}/state", trust_env=False).json()["last"]
    system = body["messages"][0]["content"]
    assert all(x in system for x in ["our year starts in July", "Rina", "[letters]\nWrite politely"])
    note = next(m["content"] for m in reversed(body["messages"]) if m["role"] == "user")
    assert "a.txt" in note and "Today is" in note
    app.ask(id, "again")  # the same files are not listed twice
    body = httpx.get(f"{model}/state", trust_env=False).json()["last"]
    assert sum("Today is" in m["content"] for m in body["messages"]) == 1
    assert app.post("settings", ok=False, folders=["/"])["detail"].startswith("There is no setting")


def test_skills(app):
    app.post("skill", name="Polite letters", about="Letters to customers", body="Always thank them.")
    z = io.BytesIO()
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("pdf-tool/SKILL.md", "---\nname: pdf-tool\ndescription: d\n---\nDo it")
    assert app.web.post("/api/skill/import", params={"q": "p.zip"}, content=z.getvalue()).json()["made"] == ["pdf-tool"]
    assert [s["id"] for s in app.get("start")["skills"]] == ["pdf-tool", "polite-letters"]
    id = app.new()
    talk = app.ask(id, [["use_skill", {"name": "polite-letters"}]])
    assert "Always thank them." in talk[-2]["text"]
    talk = app.ask(app.new(), "hi", use=["polite-letters"])
    assert talk[0]["more"]["useNames"] == ["Polite letters"]
    app.post("settings", skillsOff={"polite-letters": True})
    assert "no such skill" in app.ask(id, [["use_skill", {"name": "polite-letters"}]])[-2]["text"]


def test_attached_files(app):
    id = app.new()
    assert app.web.post("/api/attach", params={"chat": id, "name": "../../list.csv"}, content=b"name,sum\na,1").json() == {"name": "list.csv"}
    assert app.web.post("/api/attach", params={"chat": id, "name": "x.exe"}, content=b"x").status_code == 400
    talk = app.ask(id, [["read_file", {"path": "attached/list.csv"}], ["search_files", {"query": "sum"}]], files=["list.csv"])
    assert "name,sum" in talk[1 + 1]["text"] and "attached/list.csv:1" in talk[-2]["text"]


def test_problems_with_the_ai(app):
    app.connect("strict")
    assert last(app.ask(app.new(), "hi"))["text"].startswith("Hello")
    r = app.post("ai", ok=False, kind="own", url=app.model, model="no-tools")
    assert "cannot use tools" in r["detail"]
    r = app.post("ai", ok=False, kind="own", url=app.model, model="locked", key="sk-wrong-one")
    assert "refused the key" in r["detail"] and "sk-wrong" not in str(r)
    app.connect("locked", key="sk-right")
    assert "sk-right" not in str(app.get("start")) + str(app.events)
    app.connect("half")
    assert "cut off" in str(app.ask(app.new(), "hi"))
    app.connect("promise")
    assert last(app.ask(app.new(), "How many days?"))["text"] == "Done: 20 days."
    app.connect()


def test_claude(app, model):
    assert "refused the key" in app.post("ai", ok=False, kind="claude", key="bad")["detail"]
    app.post("ai", kind="claude", key="sk-ant")
    ai = app.get("start")["ai"]
    me = next(a for a in ai["list"] if a["id"] == ai["usual"])
    assert me["model"] == "claude-opus-5-6" and me["models"][0]["effort"] == ["low", "medium", "high"]
    id = app.new(folder=True)
    (app.office / "note.txt").write_text("hi")
    app.post("chat", id=id, picks={me["id"]: {"m": "claude-opus-5-6", "e": "high"}})
    talk = app.ask(id, "read it")
    assert last(talk)["text"] == "Done by Claude." and "high effort" in last(talk)["more"]["by"] and talk[2]["more"]["say"] == "Read note.txt"
    s = httpx.get(f"{model}/state", trust_env=False).json()
    assert s["claude"]["messages"][1]["content"] == [{"type": "thinking", "thinking": "", "signature": "SIG"}, {"type": "tool_use", "id": "toolu_1", "name": "read_file", "input": {"path": "note.txt"}}]
    assert s["claude"]["messages"][2]["content"][0]["type"] == "tool_result" and s["claude"]["output_config"] == {"effort": "high"} and "temperature" not in s["claude"]
    app.post("chat", id=id, picks={me["id"]: {"m": "claude-haiku-4-5"}})
    assert last(app.ask(id, "hi"))["text"] == "Done by Claude."  # without thinking and without a stand-in
    s = httpx.get(f"{model}/state", trust_env=False).json()["claude"]
    assert "thinking" not in s and "fallbacks" not in s
    app.connect()


def test_openrouter_sign_in(app):
    address = app.post("ai/login")["address"]
    mark = re.search("code_challenge=([^&]+)", address)[1]
    back = httpx.URL(address).params["callback_url"]
    with httpx.Client(trust_env=False) as stranger:  # the user's own browser has no cookie of the app
        assert "did not start" in stranger.get(f"{app.base}/login/openrouter?state=x&code=y").text
        assert "signed in" in stranger.get(f"{back}&code={mark}").text
        assert "did not start" in stranger.get(f"{back}&code={mark}").text  # only once
    ai = app.get("start")["ai"]
    assert [m["id"] for m in ai["list"][-1]["models"]] == ["openrouter/free"] and ai["usual"] == ai["list"][-1]["id"]
    app.connect()


def test_small_ai(app, model):
    app.post("small", model="gemma4:e4b")
    s = app.until(lambda: (x := app.get("start")["small"]) and x["at"] in ("ready", "failed") and x)
    assert s["at"] == "ready", s
    b = httpx.get(f"{model}/state", trust_env=False).json()["ollama"]
    assert b["parameters"] == {"num_ctx": 16384} and b["from"] == "gemma4:e4b"
    assert {e["small"]["pct"] for e in app.events if e["t"] == "small"} >= {20, 100}
    assert "not the name" in app.post("small", ok=False, model="a b")["detail"]


def test_models_on_this_pc(app):
    def get(name):
        app.post("small", model=name)
        app.until(lambda: app.get("start")["small"]["at"] == "ready")

    get("gemma4:e4b")
    get("tiny:1b")
    m = app.get("models")
    assert [(x["id"], x["name"], x["usual"]) for x in m["mine"]] == [("gemma4:e4b", "Gemma 4 E4B", False), ("tiny:1b", "tiny:1b", True)]
    assert "gemma4:e4b" not in [x["id"] for x in m["more"]] and len(m["more"]) == 10
    ai = next(a for a in app.get("start")["ai"]["list"] if a["kind"] == "small")
    assert [x["id"] for x in ai["models"]] == ["nijesho-gemma4-e4b", "nijesho-tiny-1b"] and ai["model"] == "nijesho-tiny-1b"
    # A chat with its own choice goes on when that model is removed.
    chat = app.new()
    app.post("chat", id=chat, ai=ai["id"], picks={ai["id"]: {"m": "nijesho-tiny-1b", "e": ""}})
    m = app.post("models", id="tiny:1b", do="remove")
    assert [x["id"] for x in m["mine"]] == ["gemma4:e4b"]
    ai = next(a for a in app.get("start")["ai"]["list"] if a["kind"] == "small")
    assert ai["model"] == "nijesho-gemma4-e4b" and "error" not in app.ask(chat, "hello")[-1]["more"]
    assert next(x for x in app.post("models", id="gemma4:e4b", do="use")["mine"])["usual"]
    assert not app.post("models", id="gemma4:e4b", do="remove")["mine"]
    assert not [a for a in app.get("start")["ai"]["list"] if a["kind"] == "small"]
    app.connect()


def test_a_download_can_be_paused(app):
    app.post("small", model="slow:1b")
    assert "Another model" in app.post("small", ok=False, model="gemma4:e2b")["detail"]
    app.post("small", stop=True)
    assert app.get("start")["small"]["at"] == "stopped"
    assert app.post("small")["model"] == "slow:1b"  # goes on with the same one
    app.until(lambda: app.get("start")["small"]["at"] == "ready")
    app.post("models", id="slow:1b", do="remove")
    app.connect()


def test_the_guard(app, model):
    import socket
    app.post("settings", hide=["Karim Traders"])
    text = "Call Karim Traders on 01700-000000"
    app.connect("echo")
    assert last(app.ask(app.new(), text))["text"].startswith(text)
    assert "Karim Traders" in str(httpx.get(f"{model}/state", trust_env=False).json()["last"])  # nothing is hidden from an AI on this computer
    try:
        socket.gethostbyname("ai.far.test")
    except OSError:
        pytest.skip("needs a line for ai.far.test in the hosts file")
    app.connect("echo", url=model.replace("127.0.0.1", "ai.far.test"), kind="other")
    talk = app.ask(app.new(), text)
    sent = str(httpx.get(f"{model}/state", trust_env=False).json()["last"])
    assert last(talk)["text"].startswith(text) and last(talk)["more"]["hidden"] == 2
    assert "Call [name 1] on [phone 1]" in sent and "Karim" not in sent and "01700" not in sent
    app.connect()


def test_strangers_are_kept_out(app):
    with httpx.Client(trust_env=False) as c:
        assert c.get(f"{app.base}/api/start").status_code == 401
        assert c.get(f"{app.base}/", params={"k": "wrong"}).status_code == 401
    r = app.web.post("/api/chat", json={}, headers={"origin": "https://evil.example"})
    assert r.status_code == 403
    assert app.web.get("/api/start", headers={"host": "evil.example"}).status_code == 403
    assert app.web.get("/api/raw", params={"chat": "../x", "path": "attached/../../ai.json"}).status_code == 400


def test_long_talks_make_room(app, model):
    app.connect(context=4096)
    id = app.new()
    for n in range(4):
        app.ask(id, f"{n} " + "long words " * 330)
    talk = app.ask(id, "short")
    assert last(talk)["text"].startswith("Hello") and sum(m["role"] == "user" for m in talk) == 5
    body = httpx.get(f"{model}/state", trust_env=False).json()["last"]
    assert len(body["messages"]) < 9 and "Notes about the earlier part" in str(body)
    app.connect()
