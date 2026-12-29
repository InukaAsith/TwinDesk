#!/bin/sh
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# The iPhone's library queue and its downloads' (ios/TwinDesk/Core/LibraryQueue.swift, LibraryShelf.swift), and its films' subtitles, blocks and pieces
# (LibraryCues.swift, LibraryBoxes.swift; film.mp4 is made as the plugin's lib/convert.js makes them). Needs swiftc.
set -e
cd "$(dirname "$0")"
OUT=$(mktemp -d); trap 'rm -rf "$OUT"' EXIT
swiftc -swift-version 5 -o "$OUT/t" main.swift ../../TwinDesk/Core/LibraryQueue.swift ../../TwinDesk/Core/LibraryShelf.swift ../../TwinDesk/Core/LibraryCues.swift ../../TwinDesk/Core/LibraryBoxes.swift
"$OUT/t" film.mp4
