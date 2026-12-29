"""Old Bangla documents, meeting notes and the start of dictation."""
import io
import json

from docx import Document
from conftest import ROOT

FILES = ROOT / "tests/files"


def send(app, path, data, **q):
    return app.web.post(f"/api/old/{path}", content=data, params=q)


def test_bijoy_text_and_word(app):
    assert send(app, "text", "Avgvi †mvbvi evsjv".encode("cp1252")).json()["text"] == "আমার সোনার বাংলা"
    new = Document(io.BytesIO(send(app, "word", (FILES / "bijoy.docx").read_bytes()).content))
    assert [p.text for p in new.paragraphs][:1] == ["প্রতিষ্ঠানের নাম: Karim Traders বাংলাদেশের মোট ৪৫,০০০ টাকা।"]
    assert new.paragraphs[0].runs[0].bold and new.sections[0].header.paragraphs[0].text == "অফিস আদেশ"
    b = io.BytesIO()
    new.save(b)
    assert send(app, "word", b.getvalue()).status_code == 400


def test_the_ai_reads_old_files_and_photos(app):
    for name in ("bijoy.docx", "page.jpg"):
        (app.office / name).write_bytes((FILES / name).read_bytes())
    chat = app.new(folder=True)
    assert "প্রতিষ্ঠানের নাম" in str(app.get("text", chat=chat, path="bijoy.docx"))
    assert "উপজেলা নির্বাহী অফিসারের কার্যালয়" in str(app.get("text", chat=chat, path="page.jpg"))


def test_a_scanned_page(app):
    page = send(app, "page", (FILES / "page.jpg").read_bytes()).json()
    words = [w for line in page["lines"] for w in line]
    assert page["pages"] == 1 and ["আবেদন।", True] in words and any(not sure for _, sure in words)
    assert send(app, "page", b"no picture").status_code == 400


def test_a_meeting_is_kept_and_gets_notes(app):
    app.connect()
    chat = app.new()
    m = {"id": "ab12", "at": 5, "secs": 9, "lines": [{"at": 1, "text": "Karim sends the bill on Sunday"}], "notes": None}
    app.post("meeting", **m)
    assert app.get("meeting", id="ab12") == m and app.get("meeting")[0]["first"].startswith("Karim")
    notes = {"title": "Bill", "summary": "Karim sends the bill.", "points": [], "tasks": [{"what": "Send the bill", "who": "Karim", "when": "Sunday"}]}
    app.web.post(f"{app.model}/plan", content=json.dumps(notes))
    assert app.post("meeting/notes", chat=chat, text="[0:01] Karim sends the bill on Sunday") == notes
    assert app.post("listen", ok=False, act="start")["detail"] == "NO_VOICE"
    app.post("meeting", id="ab12", drop=True)
    assert app.get("meeting") == []
    assert app.web.post("/api/meeting", json={"id": "../x"}).status_code == 400
