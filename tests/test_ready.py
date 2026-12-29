"""Ready-made agents and skills: finding one, adding it, and giving it a job."""
import httpx


def test_search_add_and_use_a_ready_made_agent(app, model):
    full = app.get("ready", kind="agent", group="day")
    assert full["groups"]["all"] == full["groups"]["day"] + full["groups"]["dev"] and full["found"] == full["groups"]["day"] == sum(full["topics"].values())
    x = app.get("ready", kind="agent", q="project planner")["list"][0]
    assert x["name"] == "Project planner" and not x["have"]
    made = app.post("ready/add", kind="agent", path=x["path"])
    assert app.get("ready", kind="agent", q="project planner")["list"][0]["have"]
    a = app.get("agent", id=made["id"])
    assert a["role"] == "You are an EXPERT planner." and "MIT" in a["from"] and not a["on"]
    chat = app.post("chat")["id"]
    run = app.post("agent/run", id=a["id"], text="Plan my shop", chat=chat)["id"]
    r = app.follow(run)
    assert r["state"] == "done", r
    sent = str(httpx.get(f"{model}/state", trust_env=False).json()["last"])
    assert "EXPERT planner" in sent and "The person asked for this" in sent and "Plan my shop" in sent


def test_a_ready_made_skill_comes_with_its_files_or_not_at_all(app):
    x = app.get("ready", kind="skill", q="PDF files Anthropic")["list"][0]
    made = app.post("ready/add", kind="skill", path=x["path"])
    s = next(s for s in made["skills"] if s["id"] == made["id"])
    assert s["name"] == "PDF files" and s["about"] == x["about"] and "Apache" in s["from"]
    folder = app.data / "skills" / made["id"]
    assert (folder / "LICENSE.txt").read_text().startswith("file anthropics/skills/") and any((folder / "scripts").iterdir())
    assert "Use for cover letters" in (folder / "SKILL.md").read_text()
    assert app.web.post("/api/ready/add", json={"kind": "skill", "path": "../../etc"}).status_code == 400
    assert app.get("ready", kind="skill", q="zzzz nothing")["found"] == 0
