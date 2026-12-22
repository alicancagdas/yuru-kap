#!/usr/bin/env bash
# Tests the game, copies it to a clone of the public repo and pushes it to GitHub Pages.
# Usage: bash publish.sh "commit message" [clone folder]
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"; dst="${2:-${TMPDIR:-/tmp}/yuru-kap-pub}"
files=(index.html app.js core.js text.js shared.js config.json server.js package.json publish.sh host.sh tests/core.test.mjs tests/text.test.mjs tests/server.test.mjs)
cd "$src"; node --test tests/*.mjs >/dev/null || { echo "tests failed, nothing published"; exit 1; }
[ -d "$dst/.git" ] || git clone -q https://github.com/alicancagdas/yuru-kap.git "$dst"
cd "$dst"; git config user.name alicancagdas; git config user.email 98265910+alicancagdas@users.noreply.github.com
git pull -q --ff-only; mkdir -p tests
for f in "${files[@]}"; do [ -f "$src/$f" ] && cp "$src/$f" "$f" && git add "$f"; done
git diff --cached --quiet && { echo "nothing new"; exit 0; }
git diff --cached --stat
git commit -q -m "$1" -m "Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"; git push -q origin main; git log --oneline -1
