#!/usr/bin/env bash
# Test hosting for the shared map: runs the server on this computer and gives it a free, temporary
# Cloudflare address, then puts that address into config.json and publishes the game.
# Stop with Ctrl+C: the shared map goes off, the game keeps working on its own.
set -euo pipefail
cd "$(dirname "$0")"; mkdir -p veri; log=veri/tunnel.log; : > "$log"; : > veri/bos.yml
node --disable-warning=ExperimentalWarning server.js 8792 veri/ortak-harita.db & a=$!
cloudflared --config veri/bos.yml tunnel --no-autoupdate --url http://127.0.0.1:8792 >"$log" 2>&1 & b=$!
trap 'kill $a $b 2>/dev/null' EXIT
url=""; for _ in $(seq 60); do url=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$log" | head -1 || true); [ -n "$url" ] && break; sleep 1; done
[ -n "$url" ] || { echo "no address from Cloudflare, see $log"; exit 1; }
printf '{"server":"%s"}\n' "$url" > config.json
echo "shared map: $url"; bash publish.sh "chore: new address of the shared map" "$@"
wait -n $a $b; echo "server or tunnel stopped"
