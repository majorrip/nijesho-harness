"""Workflows: every kind of step, questions, mistakes, restarts, and starting by themselves."""
import json
import time

import httpx
import openpyxl


def book(app, name, rows):
    wb = openpyxl.Workbook()
    for r in rows:
        wb.active.append(r)
    wb.save(app.office / name)


def states(run):
    return {e["name"]: e["state"] for e in run["log"]}


def test_a_table_is_split_by_rules_and_written_one_by_one(app):
    book(app, "due.xlsx", [["Name", "Due date", "Paid", "Amount"], ["Karim", "2020-01-05", "no", 5000], ["Rahim", "2090-01-05", "no", 70], ["Salma", "2020-02-01", "yes", 900], ["Jamal", "2021-02-01", "No", 300]])
    a = app.flow(("read", "sheet", {"path": "due.xlsx"}), ("late", "if", {"conds": [{"a": "due date", "op": "is before", "b": "today"}, {"a": "Paid", "op": "is", "b": "no"}]}),
                 ("each", "each"), ("letter", "ai", {"about": "SAY Dear {Name}, please pay {Amount}."}), ("ask", "ask", {"about": "Is this right?"}), ("end", "end"), ("rest", "ai", {"about": "SAY {Name}"}),
                 lines="s>read read>late late>each:0 each>letter:0 each>ask:1 ask>end:0")
    seen = []
    r = app.run(a, lambda q: seen.append(q) or True)
    assert r["state"] == "done", r
    assert [x["name"] for x in r["log"]] == ["read", "late", "each", "letter", "letter", "ask", "end"]
    assert r["log"][1]["note"] == "2 yes, 2 else"
    assert seen[0]["text"] == "Dear Karim, please pay 5000.\n\nDear Jamal, please pay 300." and seen[0]["q"] == "Is this right?"
    assert r["result"] == seen[0]["text"]
    assert app.get("agents")[0]["last"]["state"] == "done"


def test_the_ai_gives_columns_that_the_rules_use(app, model):
    answer = 'SAY Two jobs.\n```json\n[{"Job": "Driver", "Pay": 9000}, {"Job": "Cook", "Pay": 100}]\n```'
    a = app.flow(("find", "ai", {"about": answer}), ("each", "each"), ("pay", "if", {"conds": [{"a": "Pay", "op": "is more than", "b": "5000"}]}), ("yes", "ai", {"about": "SAY {Job} is good"}), ("no", "end"),
                 lines="s>find find>each each>pay:0 pay>yes:0 pay>no:1")
    r = app.run(a)
    assert r["state"] == "done", r
    assert [(e["name"], e["about"]) for e in r["log"]][2:] == [("pay", "Driver"), ("yes", "Driver"), ("pay", "Cook"), ("no", "Cook")]
    talk = app.get("chat", id=r["chat"])["threads"][0]["messages"]
    assert talk[0]["text"] == answer and "hint" not in talk[0]["more"]
    assert all(c["id"] != r["chat"] for c in app.get("start")["chats"])  # not in the list of chats


def test_own_words_and_several_ways(app):
    a = app.flow(("sort", "switch", {"q": "What does it say?", "outs": ["Interview", "Rejected"]}), ("i", "ai", {"about": "SAY get ready"}), ("r", "ai", {"about": "SAY note it"}), ("o", "ai", {"about": "SAY wait"}), ("all", "merge"), ("last", "end"),
                 lines="s>sort sort>i:0 sort>r:1 sort>o:2 i>all r>all o>all all>last")
    assert app.run(a, text="We invite you to an interview")["result"] == "get ready"
    assert app.run(a, text="Your application was rejected")["result"] == "note it"
    assert app.run(a, text="Thank you")["result"] == "wait"
    b = app.flow(("q", "if", {"mode": "words", "q": "Good?"}), ("y", "ai", {"about": "SAY good"}), ("n", "ai", {"about": "SAY bad"}), lines="s>q q>y:0 q>n:1")
    assert app.run(b, text="yes it is")["result"] == "good" and app.run(b, text="hm")["result"] == "bad"


def test_ways_come_together_only_when_all_have_arrived(app):
    a = app.flow(("a", "ai", {"about": "SAY one"}), ("b", "ai", {"about": "SAY two"}), ("c", "ai", {"about": "SAY three"}), ("m", "merge"), ("end", "end"), lines="s>a s>b b>c a>m c>m m>end")
    r = app.run(a)
    assert r["result"] == "one\n\nthree" and sum(e["kind"] == "end" for e in r["log"]) == 1


def test_files_change_only_after_a_yes_unless_the_agent_is_free(app):
    write = {"about": "SCRIPT " + json.dumps([["write_file", {"path": "note.txt", "content": "hi"}]])}
    a = app.flow(("w", "ai", write), lines="s>w")
    run = app.post("agent/run", id=a)["id"]
    r = app.get("run", id=run)
    key = f"{r['chat']}/{app.until(lambda: (app.get('run', id=run)['log'] or [{'thread': 0}])[0]['thread'])}"
    q = app.until(lambda: (app.live(key) or {}).get("ask"))
    assert q["q"] == "Create note.txt?" and not (app.office / "note.txt").exists()
    app.post("reply", id=q["reply"], value="yes")
    assert app.follow(run)["state"] == "done" and (app.office / "note.txt").read_text() == "hi"
    (app.office / "note.txt").unlink()
    app.post("agent", id=a, free=True)
    assert app.run(a)["state"] == "done" and (app.office / "note.txt").exists()


def test_commands_are_shown_first(app):
    a = app.flow(("c", "cmd", {"about": "echo hello"}), lines="s>c")
    asked = []
    r = app.run(a, lambda q: asked.append(q["q"]) or True)
    assert "echo hello" in asked[0] and r["result"] == "hello"
    assert app.run(a, lambda q: False)["result"] == ""
    full = app.get("agent", id=a)
    full["nodes"][1]["okay"] = "echo hello"
    app.post("agent", id=a, nodes=full["nodes"])
    assert app.run(a, lambda q: asked.append("again") or True)["result"] == "hello" and "again" not in asked
    full["nodes"][1].update(about="echo {text}", okay="echo {text}")  # words from outside in a command are always shown
    app.post("agent", id=a, nodes=full["nodes"])
    app.run(a, lambda q: asked.append(q["q"]) or False, text="x; rm y")
    assert "echo x; rm y" in asked[-1]
    nowhere = app.flow(("c", "cmd", {"about": "echo hello"}), lines="s>c", folder=False)
    assert "Choose a folder" in app.run(nowhere)["log"][0]["note"]


def test_a_mistake_can_be_tried_again_or_skipped(app):
    a = app.flow(("read", "sheet", {"path": "later.csv"}), ("end", "end"), lines="s>read read>end")
    run = app.run(a)
    assert run["state"] == "problem" and app.get("agent", id=a)["last"]["state"] == "problem"
    (app.office / "later.csv").write_text("Name,n\nA,1\n")
    app.post("run", id=run["id"], do="retry", token=run["asks"][0]["token"])
    run = app.follow(run["id"])
    assert run["state"] == "done" and "| A | 1 |" in run["result"]
    b = app.flow(("i", "if", {"conds": [{"a": "Colour", "op": "is", "b": "red"}]}), lines="s>i")
    run = app.run(b, text="nothing here")
    assert "Colour" in run["log"][0]["note"]
    app.post("run", id=run["id"], do="skip", token=run["asks"][0]["token"])
    assert app.follow(run["id"])["state"] == "done"


def test_a_question_survives_a_restart(app):
    a = app.flow(("ask", "ask", {"about": "Go on?"}), ("w", "wait", {"n": 5, "unit": "days"}), ("end", "end"), lines="s>ask ask>w:0 w>end")
    run = app.run(a, states=("ask",), text="Hello")["id"]
    app.stop()
    app.start()
    r = app.until(lambda: (x := app.get("run", id=run))["state"] == "ask" and x)
    app.post("run", id=run, do="answer", token=r["asks"][0]["token"], yes=True, text="Hello again")
    r = app.until(lambda: (x := app.get("run", id=run))["state"] == "wait" and x)
    assert "Goes on" in r["log"][-1]["note"]
    assert app.get("agents")[0]["run"]["state"] == "wait"
    app.post("run", id=run, do="stop")
    assert app.follow(run)["state"] == "stopped"


def test_a_step_that_was_cut_off_is_not_simply_done_again(app):
    a = app.flow(("slow", "ai", {"about": "slow please"}), lines="s>slow")
    run = app.post("agent/run", id=a)["id"]
    app.until(lambda: app.get("run", id=run)["log"])
    app.stop()
    app.start()
    r = app.follow(run)
    assert r["state"] == "problem" and "closed during this step" in r["log"][0]["note"]


def test_agents_start_by_themselves(app):
    watched = app.office / "bills"
    watched.mkdir()
    (watched / "old.bill").write_bytes(b"x")
    chat = app.new()
    a = app.flow(("say", "ai", {"about": "SAY got {File}"}), lines="s>say")
    assert app.web.post("/api/agent", json={"id": a, "on": True}).status_code == 400  # it has no time to start
    assert app.web.post("/api/agent", json={"id": a, "start": {"kind": "folder", "path": "/etc"}}).status_code == 400
    app.post("agent", id=a, on=True, start={"kind": "folder", "path": str(watched), "ending": "bill"})
    time.sleep(1)
    assert not app.get("agent", id=a)["runs"]
    (watched / "new.bill").write_bytes(b"y")
    (watched / "new.txt").write_bytes(b"y")
    (watched / "half.bill.part").write_bytes(b"y")
    runs = app.until(lambda: app.get("agent", id=a)["runs"])
    assert app.follow(runs[0]["id"])["result"] == "got bills/new.bill"
    time.sleep(1)
    assert len(app.get("agent", id=a)["runs"]) == 1
    app.post("agent", id=a, on=False)
    # a time that passed while the app was closed is made up for once
    app.post("agent", id=a, on=True, start={"kind": "time", "at": "09:00", "days": []})
    app.stop()
    f = app.data / "agents" / f"{a}.json"
    saved = json.loads(f.read_text())
    assert saved["next"] > time.time() * 1000
    f.write_text(json.dumps({**saved, "next": 1000}))
    app.start()
    app.until(lambda: len(app.get("agent", id=a)["runs"]) == 2)
    time.sleep(1)
    x = app.get("agent", id=a)
    assert len(x["runs"]) == 2 and "late" in x["runs"][0]["why"] and x["next"] > time.time() * 1000
    app.post("agent", id=a, remove=True)
    assert not f.exists() and app.web.get("/api/run", params={"id": x["runs"][0]["id"]}).status_code == 400
    app.post("chat", id=chat, remove=True)


PLAN = {"name": "Late invoices", "about": "Finds late ones.", "start": {"when": "time", "days": ["sun"], "at": "09:00"},
        "steps": [{"id": "1", "type": "sheet", "name": "Read", "path": "due.xlsx", "next": ["2"]}, {"id": "2", "type": "end", "name": "Done"}]}


def test_an_agent_from_a_description_and_from_a_chat(app, model):
    httpx.post(f"{model}/plan", content="Here it is:\n```json\n" + json.dumps(PLAN) + "\n```", trust_env=False)
    a = app.get("agent", id=app.post("agent/draft", text="Every Sunday look who is late")["id"])
    assert (a["name"], a["when"], a["on"], len(a["nodes"])) == ("Late invoices", "Every Sunday at 09:00", False, 3)
    httpx.post(f"{model}/plan", content="No idea", trust_env=False)
    b = app.get("agent", id=app.post("agent/draft", text="Tidy my desk")["id"])
    assert [n["kind"] for n in b["nodes"]] == ["start", "ai", "end"] and b["nodes"][1]["about"] == "Tidy my desk"
    chat = app.new()
    talk = app.ask(chat, [["make_agent", {"job": "Tell me the news"}]])
    assert app.get("agent", id=talk[-1]["more"]["made"])["on"] is False
    # called with @ in a chat
    c = app.flow(("say", "ai", {"about": "SAY I did {text}"}), lines="s>say")
    app.follow(app.post("agent/run", id=c, chat=chat, text="the work")["id"])
    last = app.until(lambda: (m := app.talk(chat)[-1])["more"].get("over") and m)
    assert last["text"] == "I did the work"


def test_a_job_that_comes_back_makes_an_agent_once(app, model):
    httpx.post(f"{model}/plan", content=json.dumps(PLAN), trust_env=False)
    before = len(app.get("agents"))
    for i in range(3):
        chat = app.new()
        app.ask(chat, f"Compare the electricity bills of shop number {i} with last month")
    last = app.until(lambda: (m := app.talk(chat)[-1])["more"].get("made") and m)
    assert "few times" in last["more"]["madeWhy"]
    chat = app.new()
    app.ask(chat, "Compare the electricity bills of shop number 9 with last month")
    time.sleep(0.5)
    assert len(app.get("agents")) == before + 1
