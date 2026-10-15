#!/bin/bash
# capture-only: verify WPS frontmost + window exists, then screencapture window bounds
OUT="$1"; [ -z "$OUT" ] && { echo "usage: wps-shot.sh out.png"; exit 2; }
for i in $(seq 1 8); do
  B=$(osascript <<'AS'
tell application "System Events"
  tell process "wpsoffice"
    set f to frontmost
    set wc to count of windows
    if wc is 0 then return "none"
    set p to position of window 1
    set s to size of window 1
    return ((f as text) & "|" & ((item 1 of p) as text) & " " & ((item 2 of p) as text) & " " & ((item 1 of s) as text) & " " & ((item 2 of s) as text))
  end tell
end tell
AS
)
  FRONT=other; case "$B" in true*) FRONT=wpsoffice ;; esac
  if [ "$FRONT" = "wpsoffice" ] && [ "$B" != "none" ]; then break; fi
  open -b com.kingsoft.wpsoffice.mac
  sleep 1.2
done
echo "attempt $i: $B|front=$FRONT"
case "$B" in true*) ;; *) echo "no WPS window frontmost"; exit 1 ;; esac
COORDS=${B#*|}; set -- $COORDS; X=$1; Y=$2; W=$3; H=$4
screencapture -x -R"$X,$Y,$W,$H" "$OUT" && echo "saved $OUT ($(stat -f%z "$OUT") bytes)"
