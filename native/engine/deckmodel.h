// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/deck-model.js, the engine's part of it: the Deck's layout in shape, what of it a device gets, and what comes back
// from one. The layout itself is described there. What only draws or edits (move, resize, ready-made pages, files to
// share, symbols) stays with the pages that do it: they are the same files as today.
#pragma once
#include "json.h"
#include <functional>
#include <string>
#include <vector>

namespace td {
namespace deck {

inline constexpr int kZoneGrid = 12;
extern const std::vector<std::string> kKinds;

double toNumber(const Json &v); // Number(v) of what's there
double numberOf(const Json &m, const char *k); // Number(m[k]); a missing one: NaN
bool local(const Json &kind); // its path stays on this computer

Json normalize(const Json &layout);
Json starterLayouts();
Json action(const Json &a, int depth = 0);
Json zone(const Json &z);
std::string combo(const Json &v);
std::vector<std::string> codesOf(const std::string &combo, bool mac); // the keys to press, in order
const char *mediaKey(const std::string &what);
std::string url(const Json &v);
std::string repoOf(const Json &v);
Json forDevice(const Json &layout, bool windows = true);
Json fromDevice(const Json &kept, const Json &incoming);

// Every tile, until fn says true; whether it did.
bool tiles(const Json &layout, const std::function<bool(const Json &tile)> &fn);
const Json *find(const Json &layout, const std::string &id);
bool uses(const Json &layout, const char *kind); // also in a multi-action
std::vector<Json> widgets(const Json &layout); // their actions

extern int64_t (*now)(); // ms, for new ids; tests have their own
std::string newId(const char *p = "t");

} // namespace deck
} // namespace td
