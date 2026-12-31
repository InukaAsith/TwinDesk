// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The AirPlay receiver's keys: shared/airplay/{pairing,fairplay,fp-replies}.js, after UxPlay
// (https://github.com/FDH2/UxPlay, GPL-3.0; lib/pairing.c, lib/fairplay_playfair.c).
#pragma once
#include <memory>
#include <string>

namespace td::airplay {

// playfair (playfair.cpp): the fp-setup's key message (164 bytes) and the SETUP's ekey (72) -> the 16-byte key, or "".
std::string unwrap(const std::string &keyMsg, const std::string &ekey);

} // namespace td::airplay
