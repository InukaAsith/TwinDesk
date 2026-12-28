#!/bin/bash
# The newest released Xcode here, printed: no beta or release candidate, whatever its name points to. Used by the iOS workflows.
best=
for a in $(ls -d /Applications/Xcode_*.app | sort -V); do
  if ! readlink -f "$a" | grep -qiE 'beta|candidate'; then best=$a; fi
done
echo "$best"
