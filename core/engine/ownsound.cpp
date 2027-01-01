// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "ownsound.h"
#include "jstext.h"
#include <cmath>

namespace td {

Json OwnSound::clean(const Json &v) {
  Json o = Json::List{};
  if (v.kind() == Json::Array) for (const Json &x : v.list()) {
    if (x["id"].kind() != Json::String || x["id"].s().empty() || x["id"].is("default") || o.list().size() == 8) continue;
    o.push(Json{{"id", js::cut(x["id"].s(), 200)}, {"vol", std::clamp(js::number(x["vol"]), 0.0, 1.0)}, {"delay", std::clamp(std::floor(js::number(x["delay"]) + 0.5), 0.0, 1000.0)}});
  }
  return o;
}

// The speakers picked, only while it's on Choose devices. Never the default one: it plays the sound itself.
Json OwnSound::outs() const {
  const Json a = on_.cfg();
  Json o = Json::List{};
  const Json all = clean(a["ownOuts"]);
  if (a["ownMode"].is("custom")) for (const Json &x : all.list()) if (!x["id"].is(def_.c_str())) o.push(x);
  return o;
}

void OwnSound::call(const Json &v) {
  if (v.kind() == Json::Array) {
    if (v.list().size() > 8) return;
    Json o = Json::List{};
    const Json all = clean(v);
    for (const Json &x : all.list()) if (!x["id"].is(def_.c_str())) o.push(x);
    on_.save(Json{{"ownOuts", o}}), apply();
  } else if (v["mode"].kind() == Json::String) on_.save(Json{{"ownMode", v["mode"].is("custom") ? "custom" : "system"}}), apply();
  else if (v["def"].kind() == Json::String && !v["def"].is(def_.c_str())) def_ = v["def"].s(), apply();
}

void OwnSound::apply() {
  if (outs().list().empty()) return stop(), on_.change();
  if (asking_) return;
  if (playing_) return tell(), on_.change();
  asking_ = true;
  on_.acquire([this, alive = alive_](bool ok, const std::string &label) {
    if (!*alive) return;
    asking_ = false;
    if (outs().list().empty()) return ok ? on_.release() : void(); // unticked meanwhile
    unsupported_ = ok ? "" : why_;
    if (ok) playing_ = true, label_ = label, tell();
    on_.change();
  });
}

void OwnSound::tell() {
  if (!playing_) return;
  Json l = Json::List{};
  const auto find = [](const Json &all, const char *k, const std::string &v) {
    const auto x = std::find_if(all.list().begin(), all.list().end(), [&](const Json &s) { return s[k].is(v.c_str()); });
    return x == all.list().end() ? Json() : *x;
  };
  const Json all = outs();
  for (Json o : all.list()) {
    if (const std::string name = find(names_, "id", o["id"].s())["name"].s(); !name.empty() && !find(here_, "id", o["id"].s())) {
      // A web view may say more after the system's name: " (Bluetooth)", " (046d:0a44)".
      for (const Json &s : here_.list()) if (const std::string &n = s["name"].s(); !n.empty() && (name == n || name.rfind(n + " (", 0) == 0)) { o.set("id", s["id"]); break; }
    }
    l.push(o);
  }
  on_.play(l, label_);
}

void OwnSound::failed() {
  if (!playing_) return;
  stop(), unsupported_ = why_, on_.change();
}

void OwnSound::stop() {
  if (std::exchange(playing_, false)) on_.play(Json(), ""), on_.release();
  unsupported_.clear();
}

Json OwnSound::view() const {
  const Json a = on_.cfg();
  return Json{{"mode", a["ownMode"].is("custom") ? "custom" : "system"}, {"outs", clean(a["ownOuts"])}, {"playing", playing_}, {"unsupported", unsupported_}};
}

} // namespace td
