#!/usr/bin/env bash
# Small helpers to drive the OpenSplit app on a running emulator for smoke tests.
#   scripts/ui.sh tap "Add expense"      tap the first view whose text or description matches
#   scripts/ui.sh type "Dinner"          type text into the focused field
#   scripts/ui.sh shot name              save a screenshot to $TMPDIR/name.png
#   scripts/ui.sh texts                  list the visible texts
set -euo pipefail
ADB="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"

dump() {
  "$ADB" shell uiautomator dump /sdcard/ui.xml >/dev/null
  "$ADB" shell cat /sdcard/ui.xml
}

case "$1" in
  tap)
    bounds=$(dump | python3 -c '
import re, sys
want = sys.argv[1]
xml = sys.stdin.read()
for node in re.findall(r"<node [^>]*>", xml):
    text = re.search(r"text=\"([^\"]*)\"", node).group(1)
    desc = re.search(r"content-desc=\"([^\"]*)\"", node).group(1)
    if want in (text, desc):
        b = re.search(r"bounds=\"\[(\d+),(\d+)\]\[(\d+),(\d+)\]\"", node).groups()
        x1, y1, x2, y2 = map(int, b)
        print((x1 + x2) // 2, (y1 + y2) // 2)
        break
' "$2")
    if [ -z "$bounds" ]; then echo "not found: $2" >&2; exit 1; fi
    # shellcheck disable=SC2086
    "$ADB" shell input tap $bounds
    ;;
  type)
    "$ADB" shell input text "$(printf '%s' "$2" | sed 's/ /%s/g')"
    ;;
  shot)
    "$ADB" exec-out screencap -p > "${TMPDIR:-/tmp}/$2.png"
    echo "${TMPDIR:-/tmp}/$2.png"
    ;;
  texts)
    dump | python3 -c '
import re, sys
for t in re.findall(r"text=\"([^\"]+)\"", sys.stdin.read()):
    print(t)
'
    ;;
  *)
    echo "usage: $0 tap TEXT | type TEXT | shot NAME | texts" >&2
    exit 2
    ;;
esac
