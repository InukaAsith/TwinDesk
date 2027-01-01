// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "meshstore.h"
#include "js.h"

namespace td {

Json::List MeshStore::imported(const char *kind) const { return s_.read("multi.json", Json())["imported"][kind].list(); }
void MeshStore::remember(const char *kind, const Json &key) const {
  Json m = s_.read("multi.json", Json()), im = Json(std::initializer_list<std::pair<std::string, Json>>{});
  if (mac_ && m["imported"].kind() == Json::Object) im = m["imported"];
  if (!mac_) im.set("hosts", imported("hosts")), im.set("guests", imported("guests"));
  Json::List l = im[kind].list();
  l.push_back(key);
  if (l.size() > 50) l.erase(l.begin(), l.end() - 50);
  im.set(kind, l);
  if (m.kind() != Json::Object) m = Json(std::initializer_list<std::pair<std::string, Json>>{});
  m.set("imported", im);
  s_.write("multi.json", m);
}

// The host of the app with a single device, when it's new here.
Json MeshStore::host(Json other) const {
  Json list = s_.read("pairings.json", Json());
  const Json old = s_.read("pairing.json", Json());
  if (old["token"].kind() == Json::String && old["token"]) {
    const auto im = imported("hosts");
    if (std::none_of(im.begin(), im.end(), [&](const Json &x) { return x.is(old["token"].s()); })) {
      Json::List l = list.list();
      if (std::none_of(l.begin(), l.end(), [&](const Json &e) { return js::truthy(e) && e["macId"].text() == old["macId"].text(); })) l.push_back(old);
      list = l;
      s_.write("pairings.json", list);
      remember("hosts", old["token"]);
    }
  }
  return list.kind() == Json::Array ? list : other;
}

// Our own list, and that app's entries that are new to it.
Json MeshStore::merged(const std::string &name, const char *kind, const char *key, Json other) const {
  const auto id = [&](const Json &e) { return (mac_ && js::truthy(e["macId"]) ? e["macId"] : e["id"]).text(); };
  const Json own = s_.read(mine(name), Json()), one = s_.read(name, Json());
  Json::List l = own.list(), took;
  const auto seen = imported(kind);
  for (const Json &e : one.list()) {
    const Json &k = e[key];
    if (k.kind() != Json::String || (mac_ && !k) || std::any_of(seen.begin(), seen.end(), [&](const Json &x) { return x.is(k.s()); })) continue;
    if (std::none_of(l.begin(), l.end(), [&](const Json &x) { return js::truthy(x) && id(x) == id(e); })) l.push_back(e);
    took.push_back(k);
  }
  if (!took.empty()) s_.write(mine(name), l);
  for (const Json &k : took) remember(kind, k);
  return own.kind() == Json::Array || !took.empty() ? Json(l) : other;
}

Json MeshStore::read(const std::string &name, Json other) const {
  if (name == "paired.json") return merged(name, mac_ ? "paired.json" : "guests", "tokenHash", std::move(other));
  if (mac_ && name == "hosts.json") return merged(name, "hosts.json", "token", std::move(other));
  if (!mac_ && name == "pairings.json") return host(std::move(other));
  return s_.read(name, std::move(other));
}

} // namespace td
