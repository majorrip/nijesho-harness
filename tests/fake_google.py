"""Stands in for Google: sign-in, Gmail and Google Calendar. fake_model.py includes it."""
import base64
import hashlib
from email import message_from_bytes, policy
from urllib.parse import parse_qs

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

google = APIRouter(prefix="/google")
G = {}


def pack(s):
    return base64.urlsafe_b64encode(s if isinstance(s, bytes) else s.encode()).decode().rstrip("=")


def letter(id, thread, who, subject, text, labels, at, html="", files=(), to="atif@example.com", **more):
    parts = [{"partId": "0", "mimeType": "text/plain", "filename": "", "body": {"data": pack(text)}}] if text else []
    parts += [{"partId": "1", "mimeType": "text/html", "filename": "", "body": {"data": pack(html)}}] if html else []
    parts += [{"partId": str(2 + i), "mimeType": "application/pdf", "filename": n, "body": {"attachmentId": f"A{i}", "size": 3}} for i, n in enumerate(files)]
    heads = {"From": who, "To": to, "Subject": subject, "Message-ID": f"<{id}@x>", **more}
    return {"id": id, "threadId": thread, "labelIds": list(labels), "internalDate": str(at), "payload": {"mimeType": "multipart/mixed", "headers": [{"name": k, "value": v} for k, v in heads.items()], "parts": parts}}


def reset():
    day = 1798500000000
    G.update(code="", access="", count=0, gone=False, scope=None, calls=[], sent=[], drafts=[], mail=[
        letter("m1", "t1", '"Karim, Abdul" <karim@traders.com>', "Invoice 204", "Dear Atif,\nThe invoice is attached. Please pay 86,250 taka by Thursday.\nhttps://traders.com/pay\n\nKarim", ["INBOX", "UNREAD"], day, files=["../বিল 204.pdf"], Cc="boss@traders.com"),
        letter("m2", "t2", "Shop <news@shop.com>", "New prices", "", ["INBOX"], day - 90000000, html='<style>x</style><p>Hello</p><p>See <a href="https://evil.example/x">www.shop.com</a></p><img src="https://spy.example/1.png"><script>window.bad=1</script>'),
        letter("m3", "t3", "Rahima Khatun <rahima@school.edu>", "সভা মঙ্গলবার", "সভা মঙ্গলবার বিকেল ৩টায়।\n\nOn Mon, 28 Dec 2026 at 10:00, Atif wrote:\n> কবে?\n> জানাবেন\n> ধন্যবাদ", ["INBOX", "STARRED"], day - 200000000)],
        events=[{"id": "e1", "summary": "Team meeting", "start": {"dateTime": "2026-12-30T15:00:00+06:00"}, "end": {"dateTime": "2026-12-30T16:00:00+06:00"}, "organizer": {"self": True}, "location": "Banani", "attendees": [{"email": "karim@traders.com", "responseStatus": "accepted"}]},
                {"id": "e2", "summary": "Victory fair", "start": {"date": "2026-12-28"}, "end": {"date": "2026-12-31"}, "organizer": {"self": True}}])


reset()


@google.get("/state")
def state():
    return {k: v for k, v in G.items() if k != "mail"}


@google.post("/set")
async def change(request: Request):
    b = await request.json()
    reset() if b.pop("reset", False) else None
    G.update(b)


@google.get("/auth")
def auth(client_id: str, redirect_uri: str, state: str, code_challenge: str, scope: str, access_type: str):
    G.update(code=code_challenge, asked=scope)
    return {"back": f"{redirect_uri}?state={state}&code=c1"}


@google.post("/token")
async def token(request: Request):
    b = {k: v[0] for k, v in parse_qs((await request.body()).decode()).items()}
    if b["client_id"] != "1.apps.googleusercontent.com" or b.get("client_secret") != "s" or G["gone"]:
        return JSONResponse({"error": "invalid_grant", "error_description": "Token has been expired or revoked."}, 400)
    if b["grant_type"] == "authorization_code":
        assert base64.urlsafe_b64encode(hashlib.sha256(b["code_verifier"].encode()).digest()).decode().rstrip("=") == G["code"] and b["redirect_uri"].endswith("/login/google")
    G["count"] += 1
    G["access"] = f"g{G['count']}"
    return {"access_token": G["access"], "expires_in": 3600, "scope": G["scope"] or G["asked"], **({"refresh_token": "r1"} if b["grant_type"] == "authorization_code" else {})}


@google.post("/revoke")
async def revoke(request: Request):
    G["calls"].append("revoke")


@google.api_route("/{kind}/{path:path}", methods=["GET", "POST", "PATCH", "DELETE"])
async def api(kind: str, path: str, request: Request):
    if request.headers.get("authorization") != f"Bearer {G['access']}":
        return JSONResponse({"error": {"message": "Invalid Credentials"}}, 401)
    q, raw = request.query_params, await request.body()
    b = (await request.json()) if raw else {}
    if request.method != "GET":
        G["calls"].append([request.method, path, b if "raw" not in str(b) else {}])
    p = path.split("/")
    if kind == "gmail":
        if path == "profile":
            return {"emailAddress": "atif@example.com"}
        if p[0] == "labels":
            return {"threadsUnread": sum("UNREAD" in m["labelIds"] for m in G["mail"])}
        if path == "threads":
            fit = [m for m in G["mail"] if all(l in m["labelIds"] for l in q.getlist("labelIds")) and all(w.lower() in str(m).lower() for w in q.get("q", "").replace("in:inbox", "").split())]
            return {"threads": [{"id": t, "snippet": "Dear Atif &amp; all"} for t in dict.fromkeys(m["threadId"] for m in fit)]}
        if p[0] == "threads":
            mine = [m for m in G["mail"] if m["threadId"] == p[1]]
            if not mine:
                return JSONResponse({"error": {"message": "Requested entity was not found."}}, 404)
            for m in mine:
                if p[-1] == "modify":
                    m["labelIds"] = [l for l in m["labelIds"] if l not in b["removeLabelIds"]] + b["addLabelIds"]
                if p[-1] == "trash":
                    m["labelIds"] = ["TRASH"]
            return {"id": p[1], "messages": mine}
        if path in ("messages/send", "drafts"):
            box, m = (G["drafts"], b["message"]) if path == "drafts" else (G["sent"], b)
            e = message_from_bytes(base64.urlsafe_b64decode(m["raw"] + "==="), policy=policy.default)
            box.append({"thread": m.get("threadId"), "to": e["to"], "cc": e["cc"], "bcc": e["bcc"], "subject": e["subject"], "answers": e["in-reply-to"], "text": e.get_body().get_content(), "files": [a.get_filename() for a in e.iter_attachments()]})
            return {"id": "x"}
        if "attachments" in p:
            return {"data": pack(b"PDF")}
        return next((m for m in G["mail"] if m["id"] == p[1]), None) or JSONResponse({"error": {"message": "no"}}, 404)
    if path.startswith("users/me/calendarList"):
        return {"items": [{"id": "atif@example.com", "summary": "Atif", "primary": True, "accessRole": "owner", "selected": True, "backgroundColor": "#3b82b8"}, {"id": "hol#bd@x", "summary": "Holidays", "accessRole": "reader", "backgroundColor": "red;x"}]}
    if request.method == "GET" and p[-1] == "events":
        return {"summary": "atif@example.com", "items": [e for e in G["events"] if q.get("q", "").lower() in e["summary"].lower()]}
    if request.method == "POST":
        G["events"].append({"id": f"n{len(G['events'])}", "organizer": {"self": True}, **b})
        return G["events"][-1]
    e = next((e for e in G["events"] if e["id"] == p[-1]), None)
    if not e:
        return JSONResponse({"error": {"message": "Not Found"}}, 404)
    if request.method == "PATCH":
        e.update({k: {a: x for a, x in v.items() if x is not None} if isinstance(v, dict) else v for k, v in b.items()})
    if request.method == "DELETE":
        G["events"].remove(e)
    return e
