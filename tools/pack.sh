#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/deal-wrider.zip}"
cd "$root"
rm -f "$out"
files=(manifest.json background.js content.js shared.js alerts.js
  popup.html popup.js popup.css review-prompt.js report.js
  dashboard.html dashboard.js dashboard.css
  README.md CHANGELOG.md
  icons/icon16.png icons/icon32.png icons/icon48.png icons/icon128.png)
[ -f LICENSE ] && files+=(LICENSE)
zip -q "$out" "${files[@]}"
echo "wrote $out"
