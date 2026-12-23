#!/usr/bin/env bash
# Build a Chrome unpacked-install zip with the extension files and icons.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/deal-wrider.zip}"
cd "$root"
rm -f "$out"
zip -q "$out" \
  manifest.json background.js content.js shared.js \
  popup.html popup.js popup.css \
  README.md CHANGELOG.md LICENSE \
  icons/icon16.png icons/icon32.png icons/icon48.png icons/icon128.png
echo "wrote $out"
