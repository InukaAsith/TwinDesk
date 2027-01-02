// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugapp.h"
#include <algorithm>

namespace td::plug {

namespace {

const char *const kDeck[] = {"audio", "volume", "setDefault", "mix", "mixSet", "bt", "btRadio", "btConnect", "bright", "setBright", "keyLight", "setKeyLight", "wins", "frame", "desks", "deskGo", "deskMove", "winOp", "sys", "state", "apps", "openApp"};
const Reply kNobody = [](bool, const Json &) {};

// What the person allows first is looked at here too: the script's program could say anything.
const char *needs(const std::string &what, const Json &a) {
  if (what == "shots" || what == "shotAll" || (what == "picture" && a["src"].has("shot"))) return "screen";
  if (what == "padEdges") return "trackpad";
  if (what != "helperSend" && what != "helper") return nullptr;
  if (a["cmd"].is("padEdges")) return "trackpad";
  for (const char *c : {"inject", "moveTo", "type"}) if (a["cmd"].is(c)) return "input";
  return nullptr;
}

} // namespace

void PluginApp::pass(const std::string &id, const std::string &what, const Json &args, const Reply &r) {
  const auto f = rest_.find(what);
  f == rest_.end() ? r(false, "Not in this app") : f->second(id, args, r);
}

void PluginApp::ask(const std::string &id, const std::string &what, const Json &a, const Reply &r) {
  if (const char *c = needs(what, a); c && !host_.still(id, c, true)) {
    // Its keys are let go of even after a no.
    const Json &t = a["args"]["ev"]["t"];
    if (!t.is("k.ku") && !t.is("k.mu")) return r(false, "not allowed");
  }
  if (what == "has") {
    Json l = Json::List{};
    for (const auto &x : h_.actions) l.push(x);
    return r(true, Json{{"actions", l}, {"helper", rest_.count("helper") > 0}, {"flash", h_.flash}, {"layout", h_.layout}});
  }
  const DeckSys::Reply done = [r](const std::string &why, const Json &v) { why.empty() ? r(true, v) : r(false, why); };
  if (what.compare(0, 4, "deck") == 0) {
    if (!h_.decks || !h_.sys) return r(false, "Not in this app");
    if (what == "deck") return h_.decks->exec(a["a"], done);
    if (what == "deckBoard") return h_.decks->board(false, done);
    if (what == "deckCaps") return r(true, h_.sys->caps());
    if (what == "deckDisplays") return r(true, h_.sys->displays());
    if (what == "deckPerf") return r(true, h_.sys->perf(a["st"]));
    if (what == "deckSys") for (const char *k : kDeck) if (a["what"].is(k)) return h_.sys->ask(k, a["args"], done);
    return r(false, "Not in this app");
  }
  if (what == "key") {
    const std::string &k = a["a"].s();
    const auto had = keys_.find(k);
    if (!a["on"].yes()) {
      if (had == keys_.end() || had->second != id) return r(true, false);
      keys_.erase(had);
      return pass(id, what, a, r);
    }
    if (had != keys_.end()) return r(true, false);
    return pass(id, what, a, [this, id, k, r](bool ok, const Json &v) {
      if (ok && v.yes()) keys_[k] = id;
      r(ok, v);
    });
  }
  if (what == "keyTaken" && keys_.count(a["a"].s())) return r(true, true);
  if (what == "crossAnim") {
    const bool sets = a["anim"].kind() == Json::Object;
    if (!sets && anim_ != id) return r(true, Json()); // another plugin's by now
    anim_ = sets ? id : "";
  }
  if (what == "scene") a["scene"].kind() == Json::Object ? void(scenes_[id].insert(a["drag"].yes())) : void(scenes_[id].erase(a["drag"].yes()));
  if (what == "padEdges") {
    pads_.erase(id);
    if (!a["edges"].list().empty()) pads_[id] = a;
    return edges(id, r);
  }
  pass(id, what, a, r);
}

// The helper watches what all plugins together ask for; each script picks its own.
void PluginApp::edges(const std::string &id, const Reply &r) {
  std::set<std::string> all;
  double size = 0;
  for (const auto &p : pads_) {
    for (const Json &e : p.second["edges"].list()) all.insert(e.s());
    size = std::max(size, p.second["size"].num());
  }
  std::string l;
  for (const std::string &e : all) l += (l.empty() ? "" : ",") + e;
  pass(id, "helper", Json{{"cmd", "padEdges"}, {"args", Json{{"edges", l}, {"size", size}}}, {"ms", 5000}}, r);
}

void PluginApp::pressed(const std::string &accelerator) {
  if (const auto k = keys_.find(accelerator); k != keys_.end()) host_.event("key", Json::List{accelerator}, k->second);
}

void PluginApp::ended(const std::string &id) {
  for (auto k = keys_.begin(); k != keys_.end();) {
    if (k->second != id) { ++k; continue; }
    pass(id, "key", Json{{"a", k->first}, {"on", false}}, kNobody);
    k = keys_.erase(k);
  }
  if (const auto s = scenes_.extract(id)) for (const bool drag : s.mapped()) pass(id, "scene", Json{{"scene", Json()}, {"drag", drag}}, kNobody);
  if (!anim_.empty() && anim_ == id) anim_.clear(), pass(id, "crossAnim", Json{{"anim", Json()}}, kNobody);
  if (pads_.erase(id)) edges(id, kNobody);
  h_.ended(id);
}

} // namespace td::plug
