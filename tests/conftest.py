"""Starts a fake AI and the app itself, with its data in a new empty folder. Build the app first: cargo build in rust/.

Set NIJESHO_APP to test another copy, for example a release build.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parent.parent
APP = Path(os.environ.get("NIJESHO_APP", ROOT / "rust/target/debug/nijesho"))


@pytest.fixture(scope="session")
def model():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    p = subprocess.Popen([sys.executable, "-m", "uvicorn", "fake_model:app", "--port", str(port), "--log-level", "warning"], cwd=ROOT / "tests")
    url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            httpx.get(f"{url}/health", trust_env=False)
            break
        except httpx.HTTPError:
            time.sleep(0.1)
    yield url
    p.terminate()


class App:
    """The running app, spoken to in the same way as its own page does."""

    def __init__(self, tmp, model):
        self.tmp, self.model = tmp, model
        self.data, self.docs, self.office = tmp / "data", tmp / "docs/Nijesho", tmp / "office"
        self.office.mkdir(exist_ok=True)
        self.start()

    def start(self):
        env = {**os.environ, "NIJESHO_NO_WINDOW": "1", "NIJESHO_FAST": "1", "NIJESHO_DATA": str(self.data), "NIJESHO_DOCUMENTS": str(self.tmp / "docs"), "NIJESHO_PICK": str(self.office),
               "NIJESHO_PARTS": os.environ.get("NIJESHO_PARTS", str(ROOT / "rust/parts")), "NIJESHO_TEST_CLAUDE": f"{self.model}/claude", "NIJESHO_TEST_ROUTER": f"{self.model}/router", "NIJESHO_TEST_OLLAMA": self.model, "NIJESHO_TEST_GOOGLE": f"{self.model}/google", "NIJESHO_TEST_READY": f"{self.model}/ready", "NIJESHO_TEST_CLAUDEAPP": str(self.tmp / "claude.json"), "NIJESHO_TEST_CODE": str(ROOT / "tests/fake_code.sh"), "NO_PROXY": "ai.far.test", "no_proxy": "ai.far.test"}
        self.p = subprocess.Popen([str(APP)], env=env, stdout=subprocess.PIPE, text=True)
        self.link = self.p.stdout.readline().strip()
        self.base = self.link.split("/?")[0]
        self.web = httpx.Client(trust_env=False, timeout=30, base_url=self.base, follow_redirects=True)
        self.web.get(self.link)
        self.events = []
        threading.Thread(target=self.listen, daemon=True).start()
        self.until(lambda: self.heard)

    heard = False

    def listen(self):
        try:
            with httpx.Client(trust_env=False, timeout=None, cookies=self.web.cookies).stream("GET", f"{self.base}/api/events") as r:
                self.heard = True
                for line in r.iter_lines():
                    if line.startswith("data:"):
                        self.events.append(json.loads(line[5:]))
        except httpx.HTTPError:
            pass

    def stop(self):
        self.p.kill()
        self.p.wait()
        self.heard = False

    def until(self, f, seconds=20):
        for _ in range(int(seconds * 50)):
            if x := f():
                return x
            time.sleep(0.02)
        raise AssertionError("this did not happen in time")

    def get(self, path, /, **q):
        r = self.web.get("/api/" + path, params=q)
        assert r.status_code == 200, r.text
        return r.json()

    def post(self, path, /, ok=True, **b):
        r = self.web.post("/api/" + path, json=b)
        assert not ok or r.status_code in (200, 204), r.text
        return r.json() if r.content else None

    def connect(self, name="fake", **b):
        return self.post("ai", **{"kind": "own", "url": self.model, "model": name, **b})

    def new(self, folder=False):
        id = self.post("chat")["id"]
        if folder:
            self.post("folder", chat=id)
        return id

    def talk(self, id):
        return self.get("chat", id=id)["messages"]

    def live(self, id):
        return self.get("start")["live"].get(id)

    def ask(self, id, text, answer="yes", **b):
        """Send a message, answer every question, and wait for the end."""
        if not isinstance(text, str):
            text = "SCRIPT " + json.dumps(text)
        self.post("send", chat=id, text=text, **b)
        return self.finish(id, answer)

    def finish(self, id, answer="yes"):
        asked = []
        key = id

        def over():
            live = self.live(key)
            if live and (q := live.get("ask")) and q["reply"] not in asked:
                asked.append(q["reply"])
                value = answer(q) if callable(answer) else {"go": True, "steps": q["steps"]} if q["kind"] == "plan" else answer
                self.post("reply", id=q["reply"], value=value)
            return live is None

        self.until(over)
        return self.talk(id)

    def flow(self, *steps, lines, folder=True, **more):
        """An agent with these steps, given as (id, kind, {fields}), and these lines: "a>b" or "a>b:1" for the second way out."""
        if folder:
            more["folder"] = self.folder()
        nodes = [{"id": "s", "kind": "start", "name": "Start"}] + [{"id": i, "kind": k, "name": i, **(f[0] if f else {})} for i, k, *f in steps]
        edges = [[(a := x.split(">"))[0], a[1].split(":")[0], int(a[1].split(":")[1]) if ":" in a[1] else 0] for x in lines.split()]
        return self.post("agent", name="Test", nodes=nodes, edges=edges, **more)["id"]

    def folder(self):
        chat = self.new(folder=True)
        path = self.get("chat", id=chat)["folder"]
        self.post("chat", id=chat, remove=True)
        return path

    def run(self, agent, answer=None, states=("done", "problem", "stopped"), **b):
        """Start an agent and wait until it ends. answer(question) says what the user presses."""
        return self.follow(self.post("agent/run", id=agent, **b)["id"], answer, states)

    def follow(self, run, answer=None, states=("done", "problem", "stopped")):
        def over():
            r = self.get("run", id=run)
            for q in r["asks"]:
                if q["state"] == "ask" and answer:
                    a = answer(q)
                    self.post("run", ok=False, id=run, do="answer", token=q["token"], **(a if isinstance(a, dict) else {"yes": a}))
            return r if r["state"] in states and not (answer and any(q["state"] == "ask" for q in r["asks"])) else None

        return self.until(over)


@pytest.fixture(scope="module")
def app(model, tmp_path_factory):
    a = App(tmp_path_factory.mktemp("app"), model)
    a.connect()
    yield a
    a.stop()


@pytest.fixture(scope="session")
def browser():
    sync = pytest.importorskip("playwright.sync_api")
    with sync.sync_playwright() as p:
        b = p.chromium.launch(executable_path=shutil.which("google-chrome") or shutil.which("chromium"), args=["--no-sandbox"])
        yield b
        b.close()
