#!/bin/sh
# Render the settings page in headless Chrome and save screenshots.
#   test/shots/capture.sh <work-dir> <out-dir> [scenario[:theme[:lang]] ...]
# <work-dir> must hold react/ and react-dom/ (18.3.1, from npm) and DSH's theme CSS; the
# harness, scenarios and the built client.js are copied in. A throwaway Chrome profile is used.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
work=$1
out=$2
shift 2
cp "$here/harness.html" "$here/scenarios.js" "$here/../../client.js" "$work/"
mkdir -p "$out"
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
profile=$(mktemp -d "${TMPDIR:-/tmp}/dgs-chrome.XXXX")
trap 'rm -rf "$profile"' EXIT
for spec in "$@"; do
  scenario=${spec%%:*}
  rest=${spec#"$scenario"}
  theme=$(printf '%s' "$rest" | cut -d: -f2)
  lang=$(printf '%s' "$rest" | cut -d: -f3)
  [ -n "$theme" ] || theme=light
  [ -n "$lang" ] || lang=zh
  height=$(grep -o "$scenario: { height: [0-9]*" "$work/scenarios.js" | grep -o '[0-9]*$' || echo 760)
  file="$out/$scenario-$theme-$lang.png"
  "$chrome" --headless=new --disable-gpu --hide-scrollbars --no-first-run --no-default-browser-check \
    --user-data-dir="$profile" --allow-file-access-from-files --force-device-scale-factor=2 \
    --window-size=880,$((height + 40)) --virtual-time-budget=4000 \
    --screenshot="$file" "file://$work/harness.html?s=$scenario&theme=$theme&lang=$lang" >/dev/null 2>&1
  echo "$file"
done
