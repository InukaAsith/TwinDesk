// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "locksync.h"
#include "jstext.h"

namespace td {

constexpr int kQuietMs = 15000; // after a lock another computer asked for, ours is that one
constexpr int kSameMs = 3000;   // one lock, told twice

void LockSync::start(const std::string &session) {
  if (!h_.watch) return;
  if (session.empty()) return h_.log("[lock] no XDG_SESSION_ID: Lock together hears powerMonitor only here");
  watch_ = h_.watch({"gdbus", "monitor", "--system", "--dest", "org.freedesktop.login1", "--object-path", "/org/freedesktop/login1/session/" + path(session)}, [this](const std::string &l) {
    const std::string k = "'LockedHint':";
    for (size_t at = l.find(k); at != l.npos; at = l.find(k, at + 1)) {
      const size_t v = l.find_first_not_of(" \t\r", at + k.size());
      if (v != l.npos && l.compare(v, 6, "<true>") == 0) return locked("logind");
    }
  });
}
void LockSync::locked(const char *how) {
  const int64_t t = clock_.now();
  if (t - at_ < kSameMs) return;
  at_ = t;
  if (!h_.enabled() || t - remote_ < kQuietMs) return;
  h_.log(std::string("[lock] this computer locked") + (*how ? std::string(" (") + how + ")" : "") + ": the others lock too (Lock together)");
  h_.send(Json{{"t", "lock.now"}});
}
void LockSync::took(const std::string &from) {
  const std::string who = from.empty() ? "the other computer" : from;
  if (!h_.enabled()) return h_.log("[lock] " + who + " locked; Lock together is off here");
  remote_ = clock_.now();
  h_.log("[lock] " + who + " locked: locking this one (Lock together)");
  h_.lock([log = h_.log](const std::string &why) { if (!why.empty()) log("[lock] couldn’t lock: " + why); });
}

std::string LockSync::path(const std::string &id) {
  std::string o;
  bool first = true;
  for (size_t k = 0; k < id.size(); first = false) {
    const uint32_t u = js::letter(id, k);
    if (u < 128 && isalnum(int(u)) && !(first && isdigit(int(u)))) o += char(u);
    else {
      char b[16];
      snprintf(b, sizeof b, "_%02x", unsigned(u < 0x10000 ? u : 0xd800 + ((u - 0x10000) >> 10))); // its first half, as JavaScript gives it
      o += b;
    }
  }
  return o;
}

} // namespace td
