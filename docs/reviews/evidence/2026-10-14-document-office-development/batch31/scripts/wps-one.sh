#!/bin/bash
DOC="$1"; OUT="$2"
for attempt in 1 2 3 4 5 6; do
  open -b com.kingsoft.wpsoffice.mac "$DOC"
  sleep 2.5
  INFO=$(osascript <<'AS'
on run
  tell application id "com.kingsoft.wpsoffice.mac" to activate
  delay 1.5
  tell application "System Events"
    set frontProc to name of first application process whose frontmost is true
    tell process "wpsoffice"
      if (count of windows) > 0 then
        set w to window 1
        set p to position of w
        set s to size of w
        return ((name of w) as text) & "|" & ((item 1 of p) as text) & " " & ((item 2 of p) as text) & " " & ((item 1 of s) as text) & " " & ((item 2 of s) as text) & "|front=" & frontProc
      end if
    end tell
  end tell
  return "|front=" & frontProc
end run
AS
)
  echo "attempt $attempt: $INFO"
  TITLE=$(echo "$INFO" | cut -d'|' -f1)
  FRONT=$(echo "$INFO" | cut -d'|' -f3)
  if [ -n "$TITLE" ] && [ "$FRONT" = "front=wpsoffice" ]; then
    screencapture -x "$OUT.full.png"
    # crop to window rect
    RECT=$(echo "$INFO" | cut -d'|' -f2)
    set -- $RECT
    if [ $# -eq 4 ]; then
      screencapture -x -R"$1,$2,$3,$4" "$OUT"
    fi
    echo "saved $OUT ($(stat -f%z "$OUT" 2>/dev/null) bytes)"
    exit 0
  fi
  sleep 1
done
echo "FAILED to get wpsoffice frontmost with window"
exit 1
