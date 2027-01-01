// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "modules.h"
#include <algorithm>

namespace td {
namespace modules {
namespace {

const char *const kIds[] = {"home", "explore", "share", "receive", "apps", "cursor", "keyboard", "remote", "activity", "clipboard", "notifications", "files", "edgeflick", "fileshelf", "mount", "audio", "camera",
  "controller", "rezume", "terminal", "calls", "messages", "media", "pfiles", "papps", "mirror", "deck", "drop", "debug", "web", "airplay", "iossign", "multi", "fullkvm", "phoneunlock"};
bool known(const Json &x) { return std::any_of(std::begin(kIds), std::end(kIds), [&](const char *k) { return x.is(k); }); }
bool in(const Json &l, const Json &x) { return std::any_of(l.list().begin(), l.list().end(), [&](const Json &y) { return y.is(x.s().c_str()); }); }
template <class F> Json only(const Json &l, F keep) {
  Json o = Json::List{};
  if (l.kind() == Json::Array) for (const Json &x : l.list()) if (known(x) && !in(o, x) && keep(x)) o.push(x);
  return o;
}
Json ids(const Json &l) { return only(l, [](const Json &) { return true; }); }
Json without(const Json &l, const std::string &id) { return only(l, [&](const Json &x) { return !x.is(id.c_str()); }); }
Json with(Json l, const std::string &id) { return in(l, id) ? l : (l.push(id), l); }

} // namespace

Json clean(const Json &v) {
  const Json off = ids(v["off"]), gone = only(v["gone"], [&](const Json &x) { return in(off, x); });
  Json o{{"off", off}, {"was", ids(v["was"])}};
  if (!gone.list().empty()) o.set("gone", gone);
  return o;
}

Json set(const Json &v, const std::string &id, bool on, bool wasOn, bool gone) {
  Json c = clean(v);
  if (!known(id)) return c;
  Json others = without(c["gone"], id);
  c.erase("gone");
  if (!on && gone) others.push(id);
  if (!others.list().empty()) c.set("gone", others);
  if (on) c.set("off", without(c["off"], id));
  else if (!in(c["off"], id) || wasOn) c.set("off", with(c["off"], id)), c.set("was", wasOn ? with(c["was"], id) : without(c["was"], id));
  return c;
}

Json restored(const Json &v, const std::string &id) {
  Json c = clean(v);
  return c.set("was", without(c["was"], id)), c;
}

Json view(const Json &v, const Json &atStart) {
  const Json c = clean(v), a = ids(atStart), off = c["off"];
  const bool restart = off.list().size() != a.list().size() || std::any_of(off.list().begin(), off.list().end(), [&](const Json &x) { return !in(a, x); });
  Json o{{"off", off}, {"atStart", a}, {"restart", restart}, {"restore", only(c["was"], [&](const Json &x) { return !in(off, x) && !in(a, x); })}};
  if (c.has("gone")) o.set("gone", c["gone"]);
  return o;
}

} // namespace modules
} // namespace td
