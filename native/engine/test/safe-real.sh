#!/bin/bash
# safe-real.js on a Mac or Windows (Git's bash). $1: the built safe-test; ELECTRON: Electron's own program.
set -e
cd "$(dirname "$0")"
work=$(mktemp -d); mkdir "$work/a" "$work/b"
at() { if command -v cygpath >/dev/null; then cygpath -m "$1"; else echo "$1"; fi; }
if [ "$(uname)" = Darwin ]; then # a password any program may read, or macOS asks a person who isn't there
  security create-keychain -p x "$work/t.keychain"; security unlock-keychain -p x "$work/t.keychain"; security set-keychain-settings "$work/t.keychain"
  security list-keychains -d user -s "$work/t.keychain"; security default-keychain -d user -s "$work/t.keychain"
  echo '{"op":"seal","v":"eA=="}' | "$1" system Fresh "$work/a" > "$work/fresh" # one made here opens in the next run
  sed 's/^\["\(.*\)"\]$/{"op":"open","v":"\1"}/' "$work/fresh" | "$1" system Fresh "$work/a" | grep -q '^\["eA=="\]$'
  security add-generic-password -a "TwinDesk Key" -s "TwinDesk Safe Storage" -w "$(openssl rand -base64 16)" -A "$work/t.keychain"
fi
"$ELECTRON" "$(at "$PWD/safe-real.js")" "$(at "$1")" "$(at "$work/a")" 1 || {
  [ "$(uname)" != Darwin ] || security dump-keychain "$work/t.keychain" | grep -E '"(svce|acct)"' # the names there, no passwords
  exit 1
}
printf '%s\n' '{"op":"seal","v":"eA=="}' '{"op":"pfx","dir":"'"$(at "$work/b")"'"}' | "$1" system TwinDesk "$(at "$work/b")" | tr -d '\r' > "$work/said"
printf '[["x","%s"]]' "$(sed -n '1s/^\["\(.*\)"\]$/\1/p' "$work/said")" > "$work/b/sealed.json"
sed -n '2s/.*"fp":"\([0-9a-f]*\)".*/\1/p' "$work/said" | tr -d '\n' > "$work/b/fp"
"$ELECTRON" "$(at "$PWD/safe-real.js")" "$(at "$1")" "$(at "$work/b")" 2
