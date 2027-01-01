"""cp.admin_api as the box's test owner (the app's /mcp). usage: admin.py <method> [json params]. Never prints the token."""
import json, ssl, sys, urllib.request
DOM = open("/root/.domain").read().strip() if False else None
import subprocess
B = subprocess.check_output("grep -h '^DOMAIN=' /opt/adas/repo/.env | cut -d= -f2-", shell=True).decode().strip()
TOK = open("/root/sec/owner.tok").read().strip()
body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "cp.admin_api", "arguments": {"method": sys.argv[1], "params": json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}}}}
r = urllib.request.Request((__import__("os").environ.get("A_URL") or f"https://app.{B}") + "/mcp", method="POST", data=json.dumps(body).encode(),
    headers={"Authorization": "Bearer " + TOK, "X-ADAS-TENANT": (open("/root/files/TENANT").read().strip() if __import__("os").path.exists("/root/files/TENANT") else "my-secretary"), **({"Host": __import__("os").environ["A_HOST"]} if __import__("os").environ.get("A_HOST") else {}), "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
raw = urllib.request.urlopen(r, context=ssl.create_default_context(), timeout=180).read().decode()
k = json.loads(raw[raw.find("{"):])
print(((k.get("result") or {}).get("content") or [{}])[0].get("text", json.dumps(k))[:3000])
