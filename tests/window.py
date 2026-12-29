"""The app's own window on a virtual screen, for looking at what only exists there: python3 tests/window.py script.py

Needs Xvfb, openbox, xdotool and ImageMagick. The script gets post, get, shot, keys, click and the folder of a small website.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
os.environ["DISPLAY"] = ":78"
tmp = Path(tempfile.mkdtemp())
site, office = tmp / "site", tmp / "office"
for d in (site, office, tmp / "docs", tmp / "data"):
    d.mkdir()
(site / "index.html").write_text("""<title>Paper shop</title><h1>Price list</h1><p>A4 paper, 1 box: 450 taka</p><a href="b.html">More prices</a>
<form action="/b.html"><label>How many boxes? <input name=q></label><input type=password placeholder="Your password"><button>Order now</button></form>""")
(site / "b.html").write_text("<title>Second page</title><h1>Envelopes</h1><p>500 envelopes: 90 taka</p>")
(tmp / "data/settings.json").write_text('{"setup": true}')
quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
run = []


def start(*cmd, **more):
    run.append(subprocess.Popen([str(c) for c in cmd], **{**quiet, **more}))


def shot(name):
    subprocess.run(["import", "-window", "root", f"/tmp/{name}.png"], check=True)


def keys(*k):
    subprocess.run(["xdotool", "key", "--delay", "40", *k], check=True)


def click(x, y):
    subprocess.run(["xdotool", "mousemove", str(x), str(y), "click", "1"], check=True)


try:
    start("Xvfb", ":78", "-screen", "0", "1400x900x24")
    time.sleep(0.7)
    start("openbox")
    start(sys.executable, "-m", "http.server", "8124", "--bind", "127.0.0.1", cwd=site)
    start(sys.executable, "-m", "uvicorn", "fake_model:app", "--port", "8125", "--log-level", "warning", cwd=ROOT / "tests")
    env = {**os.environ, "NIJESHO_DATA": str(tmp / "data"), "NIJESHO_DOCUMENTS": str(tmp / "docs"), "NIJESHO_PICK": str(office), "GDK_BACKEND": "x11", "WEBKIT_DISABLE_COMPOSITING_MODE": "1"}
    start(ROOT / "rust/target/debug/nijesho", env=env, stderr=open("/tmp/window.log", "w"))
    session = tmp / "data/session"
    for _ in range(100):
        if session.exists() and session.read_text():
            break
        time.sleep(0.1)
    base, token = session.read_text().split("/?k=")
    web = httpx.Client(base_url=base, cookies={f"nijesho{base.rsplit(':')[-1]}": token}, trust_env=False, timeout=60)

    def post(path, **b):
        r = web.post(f"/api/{path}", json=b)
        return r.json()

    def get(path, **q):
        return web.get(f"/api/{path}", params=q).json()

    def job(chat, *steps):
        """Give the fake AI a list of tool calls and wait for the end, or for a question."""
        post("send", chat=chat, text="SCRIPT " + json.dumps(steps))
        return wait(chat)

    def wait(chat):
        for _ in range(200):
            time.sleep(0.15)
            live = get("start")["live"].get(chat)
            if not live or live.get("ask"):
                return live
        raise SystemExit("too slow")

    time.sleep(2.5)
    print(str(post("ai", kind="own", url="http://127.0.0.1:8125", model="fake"))[:80])
    exec(compile(Path(sys.argv[1]).read_text(), sys.argv[1], "exec"))
finally:
    for p in reversed(run):
        p.terminate()
