// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// settings.json: linux/settings.js and windows/settings.js. What comes from the disk or a page goes through normalize, so
// nothing out of range is kept. engine/test/settings.js holds it against them.
#pragma once
#include "json.h"

namespace td {
namespace settings {

Json normalize(const Json &s, bool win);
// A change from a page, merged into one section and checked. false: it's as it was.
bool apply(Json &settings, const std::string &section, const Json &partial, bool win);
// The Mac's: mac/store.js loadSettings. Its parts have names of their own (sharing, receive, papps), and a page's change goes in as it is.
Json mac(const Json &file);

} // namespace settings
} // namespace td
