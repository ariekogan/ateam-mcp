#!/usr/bin/env bash
# My Secretary on a borrowed dev(n) box, through the public builder tools (the box's own ateam-mcp, Builder and Core).
# The box's test owner stands in for a person; nobody real is involved. From an ai-dev-assistant clone:
#   scripts/dev-n/devn.sh exec <id> <this dir>/box.sh <this dir, packed by pack.sh>
# Env from the exec verb: LLM_KEY, ADMIN_PW. Never prints a key or token (they stay in /root/sec, root only).
# STEP=setup (default: workspace, AI, owner token, a person's key) | STEP=<calls file name without .json>
set -u
STEP=${STEP:-$(cat /root/files/STEP 2>/dev/null || echo setup)}
T=$(cat /root/files/TENANT 2>/dev/null || echo my-secretary); B=$(grep -h '^DOMAIN=' /opt/adas/repo/.env | cut -d= -f2-); S=https://sysadmin.$B; A=https://app.$B
W=/root/sec; mkdir -p $W; chmod 700 $W; J=$W/jar
# No public certificate (the ACME limit for the shared domain): same names over plain http on the box's own network.
export A_URL=$A A_HOST=""
if ! command curl -sS -o /dev/null --max-time 10 $A/ 2>/dev/null; then
  ip() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$(docker ps --format '{{.Names}}' | grep -E "^[a-z0-9]+-$1-1$" | head -1)" | awk '{print $1}'; }
  IPS=$(ip sysadmin-frontend); IPA=$(ip frontend); S=http://sysadmin.$B; A=http://app.$B; echo "no public certificate: plain http to $IPS and $IPA"
  curl() { command curl --connect-to "sysadmin.$B:80:$IPS:80" --connect-to "app.$B:80:$IPA:80" "$@"; }
  export A_URL=http://$IPA A_HOST=app.$B
fi
# The login's cookies as one header, read from the answer itself (a Secure cookie is not kept over plain http).
unsecure() { CK=$(grep -i '^set-cookie:' $W/h.txt | sed -E 's/^[Ss]et-[Cc]ookie: *([^;]*).*/\1/' | tr -d '\r' | paste -sd ';' | sed 's/;/; /g'); rm -f $W/h.txt; }
MCPC=$(docker ps --format '{{.Names}}' | grep -E '(^|-)ateam-mcp-1$' | head -1)
echo "Box: Core $(cat /opt/adas/repo/.deployed-sha 2>/dev/null | cut -c1-9), Builder $(git -C /opt/adas/adas_mcp_toolbox_builder rev-parse --short HEAD 2>/dev/null), mcp container $MCPC, step $STEP"
if [ "$STEP" = setup ]; then
  : > $J; OWNER=$(grep -h "^OWNER_EMAIL=" /opt/adas/repo/.env | cut -d= -f2-) python3 -c 'import json,os;print(json.dumps({"email":os.environ["OWNER"],"password":os.environ["ADMIN_PW"]}))' > $W/l.json
  echo "sysadmin login $(curl -sS -o /dev/null -w '%{http_code}' -D $W/h.txt -H 'Content-Type: application/json' -d @$W/l.json $S/api/auth/local-login)"; rm -f $W/l.json; unsecure
  c=$(curl -sS -o $W/t.json -w '%{http_code}' -b "$CK" -H 'Content-Type: application/json' -d "{\"id\":\"$T\",\"name\":\"$T\",\"trial\":false}" $S/api/admin/tenants)
  echo "workspace create $c"; [ "$c" = 201 ] && python3 -c 'import json;open("/root/sec/service.key","w").write(json.load(open("/root/sec/t.json"))["apiKey"])'; rm -f $W/t.json
  python3 -c 'import json,os;print(json.dumps({"llmProvider":"anthropic","anthropicApiKey":os.environ["LLM_KEY"]}))' > $W/llm.json
  echo "AI key $(curl -sS -o /dev/null -w '%{http_code}' -b "$CK" -X PUT -H 'Content-Type: application/json' -d @$W/llm.json $S/api/admin/config/llm/global)"; rm -f $W/llm.json
  python3 -c 'import json;t=lambda m:{"provider":"anthropic","model":m};print(json.dumps({"CLASSIFY":t("claude-haiku-5-5"),"FAST":t("claude-haiku-5-5"),"NORMAL":t("claude-sonnet-5-5"),"DEEP":t("claude-sonnet-5-5")}))' > $W/m.json
  echo "models $(curl -sS -o /dev/null -w '%{http_code}' -b "$CK" -X PATCH -H 'Content-Type: application/json' -d @$W/m.json $S/api/engine/tiers)"; rm -f $W/m.json
  ( umask 077; curl -sS -b "$CK" -X POST -H 'Content-Type: application/json' -d '{}' $S/api/admin/tenants/$T/impersonate | python3 -c 'import json,sys;print(json.load(sys.stdin).get("token",""))' > $W/owner.tok )
  [ -s $W/owner.tok ] && echo "owner token ok" || { echo "FAIL no owner token"; exit 1; }
  c=$(curl -sS -o $W/k.json -w '%{http_code}' -X POST -H "Authorization: Bearer $(cat $W/owner.tok)" -H "X-ADAS-TENANT: $T" $A/api/tenant-api-key/rotate)
  echo "person key $c"; [ "$c" = 200 ] && ( umask 077; python3 -c 'import json;open("/root/sec/key","w").write(json.load(open("/root/sec/k.json"))["apiKey"])' ) || head -c 300 $W/k.json; rm -f $W/k.json
  exit 0
fi
if [ "$STEP" = personas-on ] || [ -f /root/files/PERSONAS_ON ]; then
  curl -sS -X POST "$A/mcp" -H "Authorization: Bearer $(cat $W/owner.tok)" -H "X-ADAS-TENANT: $T" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"cp.admin_api","arguments":{"method":"setTestPersonaSettings","params":{"enabled":true}}}}' | head -c 400; echo
fi
[ "$STEP" = personas-on ] && exit 0
if [ -f /root/files/MAKE_LIVE ]; then
  echo "== versions before"; python3 /root/files/admin.py listVersions | head -c 1500; echo
  SEQ=$(python3 /root/files/admin.py listVersions | python3 -c 'import json,sys;v=json.load(sys.stdin);w=v.get("waiting") or [];print(max(x["seq"] for x in w) if w else "")')
  echo "== make candidate $SEQ live"; [ -n "$SEQ" ] && python3 /root/files/admin.py makeCandidateLive "{\"candidate\": $SEQ}" | head -c 1500; echo
  for i in $(seq 1 24); do sleep 5; python3 /root/files/admin.py listVersions | grep -q '"target"' || break; done
  echo "== versions after"; python3 /root/files/admin.py listVersions | head -c 800; echo
fi
[ -s $W/key ] || { echo "STOP: no person key; run STEP=setup first"; exit 1; }
[ -n "$MCPC" ] || { echo "STOP: no ateam-mcp container"; exit 1; }
IDX=$(docker exec "$MCPC" sh -c 'ls /app/node_modules/@ateam-ai/mcp/src/index.js /app/src/index.js 2>/dev/null | head -1')
# Inside ateam-mcp's own package, so its own packages (the MCP client) resolve.
D=$(dirname "$(dirname "$IDX")")/.sec
docker exec "$MCPC" sh -c "rm -rf $D && mkdir -p $D && chmod 700 $D"
docker cp /root/files/. "$MCPC":$D/ >/dev/null; docker cp $W/key "$MCPC":$D/.key >/dev/null
[ -f /root/files/mcp/src/index.js ] && IDX=$D/mcp/src/index.js
docker exec -e KEY_FILE=$D/.key -e MCP_INDEX="$IDX" -e AUTH_TENANT=$T -e AUTH_URL=http://skill-builder-backend:3200 -e OUT_DIR=$D/out "$MCPC" sh -c "cd $D && node run.mjs calls/$STEP.json" 2>&1 | tail -40
echo "=== answers"
for f in $(docker exec "$MCPC" sh -c "ls $D/out/$STEP/"); do echo "--- $f"; docker exec "$MCPC" cat "$D/out/$STEP/$f" | head -c ${MAXC:-6000}; echo; done
docker exec "$MCPC" rm -rf $D
