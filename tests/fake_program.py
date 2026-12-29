"""A plugin that is a program on this PC. It prints other things too, as real ones do."""
import json
import os
import sys

print("starting", flush=True)
if os.environ.get("SECRET") == "wrong":
    sys.exit("Bad secret")
for line in sys.stdin:
    m = json.loads(line)
    if "id" not in m:
        continue
    if m["method"] == "tools/list":
        print(json.dumps({"jsonrpc": "2.0", "id": 99, "method": "ping"}), flush=True)
        sys.stdin.readline()
        r = {"tools": [{"name": "add", "description": "Adds", "inputSchema": {"type": "object"}}]}
    elif m["method"] == "tools/call":
        r = {"content": [{"type": "text", "text": f"{sum(m['params']['arguments']['n'])} {os.environ.get('SECRET')} {sys.argv[1:]}"}]}
    else:
        r = {"protocolVersion": "2025-06-18"}
    print(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}), flush=True)
