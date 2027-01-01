#!/usr/bin/env bash
# No public certificate on this box (the weekly Let's Encrypt limit of the shared domain): Caddy serves the same names with its own
# local CA instead, and the test trusts that CA. Throwaway box only. Idempotent.
set -u
B=$(grep -h '^DOMAIN=' /opt/adas/repo/.env | cut -d= -f2-); W=/root/oi; mkdir -p $W
if curl -sS -o /dev/null --max-time 8 https://app.$B/ 2>/dev/null; then echo "certificate: public"; exit 0; fi
if [ -s $W/ca-bundle.crt ] && curl -sS -o /dev/null --max-time 8 --cacert $W/ca-bundle.crt https://app.$B/ 2>/dev/null; then echo "certificate: Caddy local CA (already set)"; exit 0; fi
CF=$(docker inspect adas-caddy-1 --format '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}')
[ -f "$CF" ] || { echo "FAIL no Caddyfile found ($CF)"; exit 1; }
[ "$(sed -n 2p "$CF")" = "  local_certs" ] && [ -f "$CF.orig" ] && cp "$CF.orig" "$CF"   # undo an earlier, wrong try of this script
if ! grep -q local_certs "$CF"; then
  cp "$CF" "$CF.orig"
  # inside the one global options block (the one with the ACME email); a second global block would stop Caddy
  grep -q 'email {\$ACME_EMAIL}' "$CF" || { echo "FAIL the Caddyfile has no global email line to add local_certs beside"; exit 1; }
  sed -i 's/^\(\s*\)email {\$ACME_EMAIL}/&\n\1local_certs/' "$CF"
fi
docker exec adas-caddy-1 caddy validate --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true
docker restart adas-caddy-1 >/dev/null
for _ in $(seq 1 30); do sleep 3; docker exec adas-caddy-1 test -f /data/caddy/pki/authorities/local/root.crt && curl -sS -o /dev/null --max-time 8 -k https://app.$B/ && break; done
docker exec adas-caddy-1 cat /data/caddy/pki/authorities/local/root.crt > $W/caddy-root.crt
cat /etc/ssl/certs/ca-certificates.crt $W/caddy-root.crt > $W/ca-bundle.crt
echo "certificate: Caddy's local CA -> app $(curl -sS -o /dev/null -w '%{http_code}' --cacert $W/ca-bundle.crt https://app.$B/), sysadmin $(curl -sS -o /dev/null -w '%{http_code}' --cacert $W/ca-bundle.crt https://sysadmin.$B/)"
