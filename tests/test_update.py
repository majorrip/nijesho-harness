"""Updates: found, downloaded, checked, and refused when anything about them is wrong. The installer itself runs only on Windows."""
import base64
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from conftest import ROOT, App

sys.path.insert(0, str(ROOT / "packaging"))
import sign  # noqa: E402

OURS, OTHER = (Ed25519PrivateKey.generate() for _ in range(2))
SETUP = b"MZ not a real installer " * 60_000


@pytest.fixture()
def place(tmp_path, model, monkeypatch):
    out = tmp_path / "web"
    out.mkdir()

    class Quiet(SimpleHTTPRequestHandler):
        def __init__(self, *a):
            super().__init__(*a, directory=str(out))

        def log_message(self, *_):
            asked.append((self.path, str(self.headers)))

    asked = []
    server = ThreadingHTTPServer(("127.0.0.1", 0), Quiet)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("NIJESHO_TEST_UPDATE", f"http://127.0.0.1:{server.server_port}")
    monkeypatch.setenv("NIJESHO_TEST_UPDATE_KEY", base64.b64encode(OURS.public_key().public_bytes_raw()).decode())
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    app = App(tmp_path, model)
    app.out, app.asked = out, asked
    yield app
    app.stop()
    server.shutdown()


def make(app, version="99.0.0", key=OURS, news=("Reads old pages faster",)):
    return sign.update(key.private_bytes_raw(), version, SETUP, list(news), app.out)


def send(app, data):
    return app.web.post("/api/update/file", content=data)


def test_from_the_internet(place):
    app = place
    make(app, app.get("start")["version"])
    assert app.post("update", does="look")["at"] == ""  # the same version is not new
    make(app)
    up = app.post("update", does="look")
    assert (up["at"], up["to"], up["news"]) == ("found", "99.0.0", ["Reads old pages faster"])
    assert app.post("update", does="get")["at"] == "ready"
    assert any(e.get("update", {}).get("at") == "load" for e in app.events)
    assert all("nijesho" not in h.lower() for _, h in app.asked)  # nothing about the app or its user is sent
    app.stop()
    app.start()
    assert app.until(lambda: app.get("start")["update"]["at"] == "ready")
    # A copy that no installer put here cannot replace itself, and says so.
    r = app.web.post("/api/update", json={"does": "install"})
    assert r.status_code == 400 and "installer" in r.json()["detail"]
    assert app.post("update", does="drop")["at"] == ""


def test_only_good_ones(place):
    app = place
    good = make(app).read_bytes()
    for bad, why in [(make(app, key=OTHER).read_bytes(), "does not come from"), (good.replace(b"99.0.0", b"99.0.1", 1), "does not come from"), (good[:-1] + b"!", "damaged"), (good[:-500], "damaged"),
                     (good + b"x", "damaged"), (b"MZ" + b"\0" * 5000, "not an update"), (make(app, "0.0.1").read_bytes(), "already have")]:
        r = send(app, bad)
        assert r.status_code == 400 and why in r.json()["detail"], why
    assert app.get("start")["update"]["at"] == "" and not list((app.data / "updates").glob("*part"))
    assert send(app, good).json()["at"] == "ready"
    make(app, key=OTHER)
    r = app.web.post("/api/update", json={"does": "look"})
    assert r.status_code == 400 and app.get("start")["update"]["at"] == "ready"  # a wrong answer changes nothing
