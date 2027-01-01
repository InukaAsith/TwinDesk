// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// */mesh/main.js and */mesh/ipc.js: the hub supplies the sender, never a field of the message.
#include "appmeshmgr.h"
#include <random>

namespace td {
namespace {
bool phone(const std::string &os) { return os == "android" || os == "ios"; }
}
AppMeshMgr::AppMeshMgr(AppPart p, Hooks h) : p_(std::move(p)), h_(std::move(h)) {
  if (!p_.peers) return;
  MeshMgr::Hooks m;
  m.self = h_.self;
  m.os = h_.os;
  m.name = h_.name;
  m.pro = h_.fullKvm && h_.os != "mac";
  m.canManage = m.pro || h_.os == "mac";
  m.mesh = h_.mesh;
  m.send = p_.to;
  m.log = p_.log;
  m.connected = [this](const std::string &id) {
    for (auto &d : p_.peers())
      if (d.deviceId == id) return true;
    return false;
  };
  m.phone = [this](const std::string &id) {
    for (auto &d : p_.peers())
      if (d.deviceId == id) return phone(d.os);
    auto peers = h_.peers();
    for (auto &d : peers.list())
      if (d["id"].is(id)) return phone(d["os"].s());
    return false;
  };
  m.devices = [this] {
    Json devices = Json::List{}, peers = h_.peers();
    for (auto d : peers.list())
      if (!phone(d["os"].s())) {
        d.set("online", bool(d["connected"]) || d["state"].is("via"));
        devices.push(std::move(d));
      }
    return devices;
  };
  m.can = [this] {
    auto c = h_.local.can(), power = h_.local.powerCan();
    for (auto &x : power.map()) c.set(x.first, x.second);
    return c;
  };
  m.power = [this](const std::string &a) {
    if (a == "lock" || a == "sleep")
      h_.local.act(Json{{"do", a}}, [] {});
    else
      h_.local.power(a);
  };
  m.battery = [this] { return h_.local.batteryNow(); };
  m.locked = [] { return false; };
  m.wake = [this](const std::string &id) { return h_.wake && h_.wake(id); };
  m.wakes = [this] {
    Json out = Json::List{};
    for (auto &x : p_.settings()["wake"]["peers"].map()) out.push(x.first);
    return out;
  };
  m.save = [this](const Json &cfg) { p_.keep("mgr", cfg); };
  m.change = [this] {
    p_.push();
    if (h_.fullKvm && h_.os != "mac" && mgr_) {
      auto key = mgr_->settings()["grants"].text();
      if (grants_ != key) {
        grants_ = key;
        if (h_.unlockChanged) h_.unlockChanged();
      }
    }
  };
  m.suffix = [] {
    static thread_local std::mt19937 rng(std::random_device{}());
    std::string s;
    for (int i = 0; i < 4; ++i) s += "0123456789abcdefghijklmnopqrstuvwxyz"[std::uniform_int_distribution<int>(0, 35)(rng)];
    return s;
  };
  mgr_ = std::make_unique<MeshMgr>(p_.loop, std::move(m), p_.settings()["mgr"]);
}
void AppMeshMgr::apply() {
  if (mgr_ && mgr_->settings().text() != p_.settings()["mgr"].text()) mgr_->apply(p_.settings()["mgr"]);
}
bool AppMeshMgr::message(const Json &m, const std::string &from) {
  if (!mgr_) return false;
  for (auto &d : p_.peers())
    if (d.deviceId == from) return mgr_->message(m, from);
  return false;
}
bool AppMeshMgr::call(const std::string &name, const Json &args, std::function<void(const Json &)> done) {
  if (name != "setMgr" || !mgr_) return false;
  const auto &o = args.at(0);
  if (o.kind() == Json::Object || o.kind() == Json::Array) {
    const auto &p = o["pick"], &u = o["unlock"], &a = o["answer"];
    if (o["on"].kind() == Json::Bool) mgr_->setOn(o["on"].yes());
    if (p["on"].kind() == Json::Bool) mgr_->pick(p["id"].s(), p["on"].yes());
    if (u["on"].kind() == Json::Bool) mgr_->setUnlock(u["id"].s(), u["on"].yes());
    if (a["yes"].kind() == Json::Bool) mgr_->answer(a["mgr"].s(), a["perm"].s(), a["yes"].yes());
    if (o["revoke"]) mgr_->revoke(o["revoke"].s());
    p_.push();
    if (o["act"]) {
      mgr_->act(o["act"]["to"].s(), o["act"]["do"].s(), std::move(done));
      return true;
    }
  }
  done(Json());
  return true;
}
} // namespace td
