#!/usr/bin/env bash
# On the box, as root, after EVERY deploy (a deploy makes the containers again): put the outside world of this test in place.
#   1. a server certificate for the outside names, and world.mjs behind it, under those names on the box's own docker network;
#   2. a (fake) Google client in .env, and Core + the REAL mail connector made again so that they trust that certificate;
#   3. the AI: the stand-in of ai.mjs through SysAdmin's own doors. The other makers' addresses are held by the stand-in too and refuse,
#      so nothing on this box can reach a real AI. REAL_AI=1 leaves the AI alone (then the run costs real money).
# For a throwaway box only. Prints no secret.
set -u
R=/opt/adas/repo; W=/root/oi; mkdir -p $W/tls; chmod 700 $W; B=$(grep -h '^DOMAIN=' $R/.env | cut -d= -f2-); echo "$B" > /root/.domain
NAMES="accounts.google.com oauth2.googleapis.com gmail.googleapis.com www.googleapis.com"
[ -n "${REAL_AI:-}" ] || NAMES="$NAMES openrouter.ai api.anthropic.com api.openai.com"
openssl req -x509 -newkey rsa:2048 -nodes -days 3 -subj "/CN=own-inbox-test" -keyout $W/tls/key.pem -out $W/tls/cert.pem \
  -addext "subjectAltName=$(for n in $NAMES; do printf 'DNS:%s,' $n; done | sed 's/,$//')" 2>/dev/null || { echo "FAIL no certificate"; exit 1; }
chmod 644 $W/tls/*.pem
NET=$(docker inspect adas-backend-1 --format '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}' | head -1)
rm -rf $W/kit; mkdir -p $W/kit; cp /root/files/*.mjs $W/kit/
docker rm -f oi-world >/dev/null 2>&1
docker run -d --name oi-world --network "$NET" $(for n in $NAMES; do printf -- '--network-alias %s ' $n; done) -p 127.0.0.1:8099:8099 -v $W/kit:/kit:ro -v $W/tls:/tls:ro \
  -e ACCOUNTS=olga@firm.test,noa@firm.test -e KEY=/tls/key.pem -e CERT=/tls/cert.pem node:22-slim node /kit/world.mjs >/dev/null || { echo "FAIL the outside world did not start"; exit 1; }
docker inspect oi-world --format "{{(index .NetworkSettings.Networks \"$NET\").IPAddress}}" > $W/world.ip
# The mail connector sits on other networks than Core: the outside world answers under its names on those too, or it would reach the real Google.
for m in $(docker inspect adas-gmail-mcp-adas-main-1 --format '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}'); do
  [ "$m" = "$NET" ] || docker network connect $(for n in $NAMES; do printf -- '--alias %s ' $n; done) "$m" oi-world
done
cd $R
grep -q '^GOOGLE_OAUTH_CLIENT_ID=..' .env || printf 'GOOGLE_OAUTH_CLIENT_ID=box-test.apps.googleusercontent.com\nGOOGLE_OAUTH_CLIENT_SECRET=box-test\nGOOGLE_OAUTH_REDIRECT_URI=https://app.%s/api/auth/callback\n' "$B" >> .env
printf 'services:\n' > $W/box.yml
for s in backend gmail-mcp-adas-main; do printf '  %s:\n    environment:\n      - NODE_EXTRA_CA_CERTS=/oi-tls/cert.pem\n    volumes:\n      - %s/tls/cert.pem:/oi-tls/cert.pem:ro\n' $s $W >> $W/box.yml; done
L() { docker inspect adas-backend-1 --format "{{index .Config.Labels \"com.docker.compose.$1\"}}"; }
P=$(L project); F=$(L project.config_files | sed "s#,*$W/box.yml##; s/,/ -f /g")
docker compose -p "$P" -f $F -f $W/box.yml up -d --no-deps backend gmail-mcp-adas-main 2>&1 | grep -v "variable is not set" | tail -4
ok=""; for _ in $(seq 1 60); do docker exec adas-backend-1 node -e "fetch('http://localhost:4000/api/health').then(async r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))" 2>/dev/null && { ok=1; break; }; sleep 4; done
[ -n "$ok" ] || { echo "FAIL Core did not come up"; docker logs --tail 15 adas-backend-1 2>&1 | cut -c1-300; exit 1; }
# The coordinator's question: does the real mail connector start now that it reads connectors/shared/mailAddress.js?
ok=""; for _ in $(seq 1 40); do h=$(docker exec adas-backend-1 node -e "fetch('http://gmail-mcp-adas-main:7301/health').then(r=>r.text()).then(console.log).catch(()=>{})" 2>/dev/null); [ -n "$h" ] && { ok=1; break; }; sleep 4; done
[ -n "$ok" ] && echo "the REAL mail connector is up: $(printf '%s' "$h" | cut -c1-160)" || { echo "FAIL the mail connector did not come up"; docker logs --tail 15 adas-gmail-mcp-adas-main-1 2>&1 | cut -c1-300; exit 1; }
echo "admin-backend: $(docker inspect adas-admin-backend-1 --format '{{.State.Status}}, restarts {{.RestartCount}}')"
if [ -z "${REAL_AI:-}" ]; then
  J=$W/jar; : > $J; S=https://sysadmin.$B
  OWNER=$(grep -h '^OWNER_EMAIL=' .env | cut -d= -f2-) python3 -c 'import json,os;print(json.dumps({"email":os.environ["OWNER"],"password":os.environ["ADMIN_PW"]}))' > $W/l.json
  echo "sysadmin sign-in -> $(curl -sS -o /dev/null -w '%{http_code}' -c $J -H 'Content-Type: application/json' -d @$W/l.json $S/api/auth/local-login)"; rm -f $W/l.json
  ask() { curl -sS -o $W/r.json -w '%{http_code}' -b $J -X "$1" -H 'Content-Type: application/json' -H 'X-ADAS-TENANT: main' -d "$3" "$S/api$2"; }
  echo "AI key (a placeholder) -> $(ask PUT /admin/config/llm/global '{"openrouterApiKey":"stand-in-placeholder-not-a-key","openrouterBaseUrl":"https://openrouter.ai/api/v1"}')"
  T='{"provider":"openrouter","model":"anthropic/claude-sonnet-5.5"}'
  echo "AI profile -> $(ask PATCH /engine/profiles/oi-standin "{\"tiers\":{\"CLASSIFY\":$T,\"FAST\":$T,\"NORMAL\":$T,\"DEEP\":$T}}"), live -> $(ask POST /engine/profiles/oi-standin/promote '{}') $(cut -c1-200 $W/r.json)"
fi
echo "UP ok"
