#!/bin/bash
# Temporary (try-mac.yml): one test, at most two minutes.
o=/tmp/$(echo "$1" | tr / _).log
if perl -e 'alarm 120; exec @ARGV' node "$1" > "$o" 2>&1; then echo "RESULT ok $1"; else echo "RESULT FAILED $1"; tail -6 "$o"; fi
