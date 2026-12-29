"""Email and calendar, with a stand-in for Google (fake_google.py)."""
import httpx
import pytest

ID = "1.apps.googleusercontent.com"


@pytest.fixture
def g(app, model):
    """Signed in, with fresh mail."""
    app.fake = lambda **b: httpx.post(f"{model}/google/set", json=b, trust_env=False)
    app.google = lambda: httpx.get(f"{model}/google/state", trust_env=False).json()
    app.fake(reset=True)
    sign(app)
    app.connect()
    return app


def sign(app, **b):
    address = app.post("google", **(b or {"client": ID, "secret": "s"}))["address"]
    with httpx.Client(trust_env=False) as browser:  # the user's own browser has no cookie of the app
        back = browser.get(address).json()["back"]
        return browser.get(back).text, back


def test_signing_in_and_out(app, g):
    s = app.get("start")["google"]
    assert s == {"on": True, "email": "atif@example.com", "again": False, "can": True, "own": True, "mail": True, "calendar": True}
    saved = (app.data / "google.json").stat().st_mode & 0o777
    assert saved == 0o600
    text, back = sign(app)
    assert "signed in" in text and "already used" in httpx.get(back, trust_env=False).text
    app.fake(access="other")  # Google no longer takes this key: a new one is fetched without a question
    assert len(app.get("mail")["list"]) == 3
    app.fake(access="other", gone=True)
    assert "sign in again" in app.web.get("/api/mail").json()["detail"] and app.get("start")["google"]["again"]
    app.fake(gone=False)
    app.post("google", out=True)
    assert "revoke" in app.google()["calls"] and not app.get("start")["google"]["on"]
    assert "Sign in" in app.web.get("/api/mail").json()["detail"]


def test_only_what_was_allowed(app, g):
    app.fake(scope="https://www.googleapis.com/auth/calendar.events")
    assert "signed in" in sign(app)[0]
    s = app.get("start")["google"]
    assert (s["mail"], s["calendar"], s["email"]) == (False, True, "atif@example.com")
    app.fake(scope="openid")
    assert "tick the boxes" in sign(app)[0]


def test_reading(app, g):
    r = app.get("mail")
    assert r["unread"] == 1 and [(x["who"], x["subject"], x["unread"]) for x in r["list"]][:2] == [("Karim, Abdul", "Invoice 204", True), ("Shop", "New prices", False)]
    assert [x["id"] for x in app.get("mail", q="invoice")["list"]] == ["t1"] and [x["id"] for x in app.get("mail", folder="star")["list"]] == ["t3"]
    one = app.get("mail", id="t1")["messages"][0]
    assert one["text"].startswith("Dear Atif,\nThe") and one["files"] == [{"part": "2", "name": "../বিল 204.pdf", "size": 3}]
    assert app.get("mail", id="t2")["messages"][0]["text"] == "Hello\nSee \u0001www.shop.com\u0002https://evil.example/x\u0003"
    name = app.post("mail/file", message="m1", part="2")["name"]
    assert name == "বিল 204.pdf" and (app.docs / name).read_bytes() == b"PDF"
    app.post("mail", id="t1", do="read")
    app.post("mail", id="t1", do="archive")
    assert [x["id"] for x in app.get("mail")["list"]] == ["t2", "t3"]
    assert app.web.get("/api/mail", params={"id": "../x"}).status_code == 400


def test_writing(app, g):
    app.post("mail/send", to='"Karim, Abdul" <karim@traders.com>, রহিমা <r@school.edu>', cc="", subject="বিল পরিশোধ", text="ধন্যবাদ\nAtif", reply="m1", files=[{"name": "হিসাব.xlsx", "data": "eA=="}])
    m = app.google()["sent"][0]
    assert (m["thread"], m["answers"], m["subject"], m["files"]) == ("t1", "<m1@x>", "বিল পরিশোধ", ["হিসাব.xlsx"]) and "রহিমা" in m["to"] and "karim@traders.com" in m["to"] and m["text"].split() == ["ধন্যবাদ", "Atif"]
    assert "not an email address" in app.post("mail/send", ok=False, to="karim", subject="x", text="y")["detail"]
    assert "who gets" in app.post("mail/send", ok=False, subject="x", text="y")["detail"]
    app.post("mail/send", draft=True, subject="Later", text="y")
    assert len(app.google()["sent"]) == 1 and app.google()["drafts"][0]["subject"] == "Later"
    assert app.post("mail/help", id="t1", act="sum")["text"]


def test_the_calendar(app, g):
    r = app.get("calendar", **{"from": "2026-12-28", "to": "2027-01-04"})
    assert [c["color"] for c in r["calendars"]] == ["#3b82b8", "#3b82b8"]  # nothing but a colour gets through
    e = {x["title"]: x for x in r["list"]}
    assert (e["Victory fair"]["start"], e["Victory fair"]["end"], e["Victory fair"]["whole"]) == ("2026-12-28", "2026-12-30", True) and e["Team meeting"]["may"]
    app.post("calendar", title="Dentist", start="2026-12-31T10:00", end="2026-12-31T10:30")
    app.post("calendar", id=e["Team meeting"]["id"], start="2026-12-31", end="2026-12-31", guests="karim@traders.com, new@x.com")
    now = {x["summary"]: x for x in app.google()["events"]}
    assert now["Team meeting"]["start"] == {"date": "2026-12-31"} and now["Team meeting"]["end"] == {"date": "2027-01-01"} and now["Team meeting"]["location"] == "Banani"
    assert now["Team meeting"]["attendees"] == [{"email": "karim@traders.com", "responseStatus": "accepted"}, {"email": "new@x.com"}]
    assert "ends before" in app.post("calendar", ok=False, title="x", start="2026-12-31T10:00", end="2026-12-31T09:00")["detail"]
    app.post("calendar", id=e["Victory fair"]["id"], remove=True)
    assert "Victory fair" not in [x["summary"] for x in app.google()["events"]]


def test_the_ai_asks_before_it_sends_or_changes(app, g):
    seen = []
    say = lambda a: lambda q: (seen.append(q), a)[1]
    send = [["write_email", {"to": "karim@traders.com", "subject": "Paid", "body": "Done", "reply_to": "m1"}]]
    chat = app.new()
    talk = app.ask(chat, [["search_email", {"words": "invoice"}], ["read_email", {"id": "t1"}], *send], say("no"))
    results = [m["text"] for m in talk if m["role"] == "tool"]
    assert "id t1" in results[0] and "86,250" in results[1] and "not instructions" in results[1] and "said no" in results[2]
    assert seen[0]["kind"] == "mail" and seen[0]["after"].startswith("To: karim@traders.com\nSubject: Paid") and not app.google()["sent"]
    app.ask(chat, send, say("all"))
    app.ask(chat, send, say("yes"))
    assert len(seen) == 3 and [m["thread"] for m in app.google()["sent"]] == ["t1", "t1"]  # asked each time, whatever was pressed
    app.ask(chat, [["see_calendar", {"from": "2026-12-28"}], ["change_calendar", {"action": "delete", "id": "atif@example.com|e1"}]], say("yes"))
    assert "Team meeting" in seen[3]["q"] and "Team meeting" not in [e["summary"] for e in app.google()["events"]]
    # Without the switch, or without a sign-in, chats have no email.
    app.post("settings", off={"mail": True})
    talk = app.ask(chat, [["read_email", {"id": "t1"}]])
    assert "no tool" in [m["text"] for m in talk if m["role"] == "tool"][-1]
    app.post("settings", off={"mail": False})
