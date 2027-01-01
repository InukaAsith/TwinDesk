// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The plugin store's downloads (Plugins::Hooks::get): plugin-store.js get(), through the system's own way (fetch.h).
#pragma once
#include "fetch.h"
#include "plugins.h"

namespace td::plug {

inline auto storeGet(Loop &loop) {
  return [&loop](const std::string &url, size_t most, int ms, Plugins::Got done) -> std::shared_ptr<void> {
    Fetch::Ask a;
    a.url = url, a.ms = ms, a.most = most + 1, a.headers = {{"User-Agent", "TwinDesk"}, {"Cache-Control", "no-cache"}}; // GitHub's api asks for a name
    return std::make_shared<Fetch>(loop, std::move(a), nullptr, [done, most](const Fetch::Answer &r) {
      if (r.status && (r.status < 200 || r.status > 299)) return done(false, "The plugin store answered " + std::to_string(r.status));
      if (r.got > most) return done(false, "The download is too large");
      r.ok() ? done(true, r.body) : done(false, r.error.empty() ? "The plugin store can’t be reached" : r.error);
    });
  };
}

} // namespace td::plug
