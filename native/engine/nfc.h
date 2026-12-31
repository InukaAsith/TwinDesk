// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// s.normalize('NFC'): "é" as one letter, not an e and an accent. A Mac may write a file's name either way; two devices have to mean
// the same file. The tables are the script engine's (quickjs/libunicode).
#pragma once
#include <string>

namespace td {
std::string nfc(const std::string &s); // UTF-8 that was checked
}
