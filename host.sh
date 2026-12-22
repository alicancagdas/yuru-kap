#!/usr/bin/env bash
# Test hosting for the shared map: runs the server on this computer behind a free, temporary address
# (Cloudflare first, localhost.run when that does not answer). Only an address that really answers is
# written to config.json and published. When the address changes or dies, a new one is published.
# Stop with Ctrl+C: the shared map goes off, the game keeps working on its own.
set -uo pipefail
cd "$(dirname "$0")"; mkdir -p veri; log=veri/tunnel.log; tunnel=""; current=""
trap 'kill $server $tunnel 2>/dev/null' EXIT
node --disable-warning=ExperimentalWarning server.js 8792 veri/ortak-harita.db & server=$!

answers() { curl -s -m 8 -X POST -d '{}' "$1/top" 2>/dev/null | grep -q '"players"'; }
address() { grep -oE 'https://[a-z0-9-]+\.(trycloudflare\.com|app\.lhr\.life|lhr\.life)' "$log" | grep -v '//api\.' | tail -1; }
open_tunnel() { # name of the service
  [ -n "$tunnel" ] && kill $tunnel 2>/dev/null; : > "$log"
  if [ "$1" = cloudflare ]; then cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8792 > "$log" 2>&1 &
  else ssh -F none -T -o IdentitiesOnly=yes -o IdentityFile=none -o PasswordAuthentication=no -o StrictHostKeyChecking=accept-new \
    -o UserKnownHostsFile=veri/known_hosts -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes \
    -R 80:127.0.0.1:8792 nokey@localhost.run > "$log" 2>&1 &
  fi
  tunnel=$!
  for _ in 1 2 3 4 5 6 7; do sleep 4; u=$(address); [ -n "$u" ] && answers "$u" && return 0; done
  return 1
}
fails=9
while kill -0 $server 2>/dev/null; do
  u=$(address 2>/dev/null)
  if [ -n "$u" ] && answers "$u"; then
    fails=0
    if [ "$u" != "$current" ]; then
      printf '{"server":"%s"}\n' "$u" > config.json
      bash publish.sh "chore: new address of the shared map" && current=$u && echo "$(date +%H:%M) shared map: $u"
    fi
  else fails=$((fails + 1)); fi
  if [ $fails -ge 3 ]; then open_tunnel cloudflare || open_tunnel localhost.run || { echo "$(date +%H:%M) no address yet, trying again"; sleep 30; }; fails=0; continue; fi
  sleep 20
done
echo "server stopped"
