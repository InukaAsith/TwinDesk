// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmaclink.h"

namespace td::mac {
namespace {

Json asPairing(const Json &h) {
  if (h["id"].s().empty()) return Json();
  Json o{{"macId", h["id"]}, {"macName", h["name"]}};
  for (const char *k : {"address", "port", "fp", "os", "token"}) if (h.has(k)) o.set(k, h[k]);
  return o;
}

} // namespace

OneLink::OneLink(Loop &loop, Quiet &quiet, MacLink::Options o)
    : link_(loop, quiet, [&] {
        const auto load = o.load;
        const auto save = o.save;
        o.load = [this, load] { return all_ = load(); };
        o.save = [this, save](const Json &l) { all_ = l, save(l); };
        return std::move(o);
      }(), MacLink::Events{
        [this] {
          look();
          for (size_t i = 0; i < stateFns_.size(); i++) stateFns_[i]();
        },
        [this] { for (size_t i = 0; i < stateFns_.size(); i++) stateFns_[i](); },
        [this](const Json &m) { open_ = false, look(), open_ = true, emit("welcome", m); },
        [this](const Json &m) {
          if (heard) heard();
          if (onAny) onAny(m, link_.socket());
        },
        [this] { emit("closed"), open_ = false; }}) {
  look();
}
void OneLink::emit(const std::string &type, const Json &m) {
  const auto x = handlers_.find(type);
  if (x != handlers_.end()) for (size_t i = 0; i < x->second.size(); i++) x->second[i](m);
}
void OneLink::look() { // the one it's with, else the latest
  if (open_) return;
  pairing_ = link_.host() && all_.list().size() ? asPairing(*link_.host()) : asPairing(all_.at(0));
  bool kept = false; // forgotten meanwhile?
  for (const Json &h : all_.list()) kept |= h["id"].is(pairing_["macId"].s());
  if (!kept) pairing_ = asPairing(all_.at(0));
}
size_t OneLink::buffered() const {
  const auto s = link_.socket();
  return s && s->ws ? s->ws->buffered() : 0;
}
Link::Status OneLink::status() const {
  const Json s = link_.view()["status"];
  return {link_.pairState() && link_.pairState()->phase != "failed" ? "pairing" : s["state"].s(), s["message"].s(), link_.rtt()};
}
Json OneLink::snapshot() const {
  const Json v = link_.view(), &s = v["status"];
  const auto w = link_.socket();
  Json link{{"state", s["state"]}, {"rtt", link_.authed() && link_.rtt() >= 0 ? Json(link_.rtt()) : Json()}, {"message", s["message"]}, {"busy", s["busy"]}, {"macName", pairing_["macName"].s()},
    {"address", w ? w->address : pairing_["address"].s()}, {"transport", link_.authed() ? "ip" : ""}};
  Json pair, paired;
  if (const Json &p = v["pairing"]) pair = Json{{"phase", p["phase"]}, {"address", p["address"]}, {"port", p["port"]}, {"macName", p["name"]}, {"code", p["code"]}, {"error", p["error"]}};
  if (pairing_) paired = Json{{"macId", pairing_["macId"]}, {"macName", pairing_["macName"]}, {"address", pairing_["address"]}, {"port", pairing_["port"]}, {"os", pairing_["os"].s().empty() ? Json("mac") : pairing_["os"]}};
  return Json{{"link", link}, {"pairing", pair}, {"paired", paired}, {"guest", v}};
}

} // namespace td::mac
