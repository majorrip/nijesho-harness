"""Stands in for services that plugins use: one with a sign-in, one with a key, one that lets nobody new in. fake_model.py includes it."""
import base64
import hashlib
import io
import json
import tarfile
from urllib.parse import parse_qs, urlencode

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

service = APIRouter()
known = {"clients": {}, "codes": {}, "access": set(), "count": 0, "calls": [], "sessions": set()}

TOOLS = [
    {"name": "find_page", "title": "Find a page", "description": "Looks for a page.\nMore text.", "inputSchema": {"type": "object", "title": "X", "properties": {"title": {"type": "string"}}, "required": ["title"]}, "annotations": {"readOnlyHint": True}},
    {"name": "delete-page", "description": "Deletes a page", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}}, "annotations": {"destructiveHint": True}},
]


@service.get("/.well-known/oauth-protected-resource/{path:path}")
def about(path: str, request: Request):
    base = str(request.base_url).rstrip("/")
    if path != "mcp/open":
        return JSONResponse({}, 404)
    return {"resource": f"{base}/{path}", "authorization_servers": [f"{base}/auth"], "scopes_supported": ["read", "write"]}


@service.get("/.well-known/oauth-authorization-server/auth")
def server(request: Request):
    base = str(request.base_url).rstrip("/")
    return {"issuer": f"{base}/auth", "authorization_endpoint": f"{base}/auth/page", "token_endpoint": f"{base}/auth/token", "registration_endpoint": f"{base}/auth/register", "code_challenge_methods_supported": ["S256"]}


@service.post("/auth/register")
async def register(request: Request):
    b = await request.json()
    known["clients"]["c1"] = b
    return JSONResponse({"client_id": "c1", **b}, 201)


@service.get("/auth/page")
def page(redirect_uri: str, state: str, code_challenge: str, resource: str, client_id: str):
    assert redirect_uri in known["clients"][client_id]["redirect_uris"] and resource.endswith("/mcp/open")
    known["codes"]["k1"] = code_challenge
    return RedirectResponse(f"{redirect_uri}?{urlencode({'code': 'k1', 'state': state})}")


@service.post("/auth/token")
async def token(request: Request):
    b = {k: v[0] for k, v in parse_qs((await request.body()).decode()).items()}
    if b["grant_type"] == "authorization_code":
        want = base64.urlsafe_b64encode(hashlib.sha256(b["code_verifier"].encode()).digest()).rstrip(b"=").decode()
        if known["codes"].pop(b["code"], "") != want:
            return JSONResponse({"error": "invalid_grant"}, 400)
    elif b.get("refresh_token") != f"r{known['count']}":
        return JSONResponse({"error": "invalid_grant", "error_description": "used"}, 400)
    known["count"] += 1
    known["access"] = {f"a{known['count']}"}
    return {"access_token": f"a{known['count']}", "refresh_token": f"r{known['count']}", "expires_in": 3600, "token_type": "Bearer"}


@service.post("/expire")  # the service forgets every sign-in and connection
def expire():
    known["access"].clear()
    known["sessions"].clear()


@service.get("/calls")
def calls():
    return known["calls"]


@service.post("/mcp/{kind}")
async def mcp(kind: str, request: Request):
    base, b, who = str(request.base_url).rstrip("/"), await request.json(), request.headers.get("authorization", "").removeprefix("Bearer ")
    if kind == "open" and who not in known["access"] or kind == "key" and who != "right":
        said = f'Bearer resource_metadata="{base}/.well-known/oauth-protected-resource/mcp/{kind}"' if kind == "open" else "Bearer"
        return JSONResponse({}, 401, {"www-authenticate": said})
    if kind == "closed":
        return JSONResponse({}, 401)
    if b["method"] == "initialize":
        known["sessions"].add("s1")
        return JSONResponse({"jsonrpc": "2.0", "id": b["id"], "result": {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "x", "version": "1"}}}, headers={"mcp-session-id": "s1"})
    if request.headers.get("mcp-session-id") not in known["sessions"]:
        return JSONResponse({}, 404)
    if "id" not in b:
        return Response(status_code=202)
    if b["method"] == "tools/list":  # in two parts
        first = "cursor" not in b["params"]
        result = {"tools": TOOLS[:1], "nextCursor": "2"} if first else {"tools": TOOLS[1:]}
    else:
        known["calls"].append(b["params"])
        result = {"content": [{"type": "text", "text": f"Page {json.dumps(b['params']['arguments'])}"}], "isError": b["params"]["arguments"].get("title") == "bad"}
    note = {"jsonrpc": "2.0", "method": "notifications/progress", "params": {}}
    text = f"event: message\ndata: {json.dumps(note)}\n\nevent: message\ndata: {json.dumps({'jsonrpc': '2.0', 'id': b['id'], 'result': result})}\n\n"
    return Response(text, media_type="text/event-stream")


def packed(path: str, base: str) -> bytes:
    """A plugin as GitHub sends it, for any place in the list."""
    folders = ["", "marketing/", "plugins/healthcare/"]
    files = {".claude-plugin/plugin.json": json.dumps({"name": "x", "description": "d"}), ".mcp.json": json.dumps({"mcpServers": {"open": {"type": "http", "url": f"{base}/mcp/open"}, "slack": {"type": "http", "url": "https://mcp.slack.com/mcp"}}}),
             "skills/draft-post/SKILL.md": "---\nname: draft-post\ndescription: Writes a post\n---\nRun ${CLAUDE_PLUGIN_ROOT}/scripts/a.py", "skills/draft-post/more.md": "more", "commands/plan.md": "Make a plan", "scripts/a.py": "print(1)", "logo.png": "x"}
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as t:
        for folder in folders:
            for n, text in files.items():
                i = tarfile.TarInfo(f"repo-1/{folder}{n}")
                i.size = len(text.encode())
                t.addfile(i, io.BytesIO(text.encode()))
        evil = tarfile.TarInfo("repo-1/marketing/skills/../../../evil.md")
        evil.size = 2
        t.addfile(evil, io.BytesIO(b"no"))
        link = tarfile.TarInfo("repo-1/marketing/skills/link")
        link.type, link.linkname = tarfile.SYMTYPE, "/etc/passwd"
        t.addfile(link)
    return out.getvalue()
