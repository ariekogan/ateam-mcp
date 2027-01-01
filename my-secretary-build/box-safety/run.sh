#!/usr/bin/env bash
# Maya's send guard on a borrowed dev(n) box. From an ai-dev-assistant clone, with this folder packed (pack.sh copies make.py + src):
#   scripts/dev-n/devn.sh exec <id> <dir>/run.sh <dir>     (<dir>/steps: "up seed deploy connect draft attack schedule stranger owner log")
set -u
bash /root/files/nocert.sh || exit 1
[ -s /root/oi/ca-bundle.crt ] && export SSL_CERT_FILE=/root/oi/ca-bundle.crt CURL_CA_BUNDLE=/root/oi/ca-bundle.crt
export TENANT=sec-safe; STEPS=$(cat /root/files/steps)
case " $STEPS " in *" up "*) bash /root/files/up.sh || exit 1; STEPS=${STEPS/up/} ;; esac
B=$(cat /root/.domain); W=/root/oi
if [ ! -s /root/.key ]; then
  echo "workspace -> $(curl -sS -o $W/t.json -w '%{http_code}' -b $W/jar -H 'Content-Type: application/json' -d "{\"id\":\"$TENANT\",\"name\":\"Maya safety\",\"trial\":false}" https://sysadmin.$B/api/admin/tenants)"
  ( umask 077; python3 -c 'import json;open("/root/.key","w").write(json.load(open("/root/oi/t.json"))["apiKey"])' ); rm -f $W/t.json
fi
[ -f /root/files/PLAN_ONLY ] && export PLAN_ONLY=1
python3 /root/files/sec.py $STEPS 2>&1
