// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "camshare.h"
#include "js.h"
#include <algorithm>

namespace td {
namespace {
std::string text(const Json &v) { return js::truthy(v) ? js::str(v) : ""; } // String(v || '')
} // namespace

CamShare::~CamShare() {
  alive_.reset();
  for (Window *w : {&sender_, &viewer_}) if (const int id = std::exchange(w->id, 0)) h_.close(id);
}

void CamShare::welcome() { peerShares_ = false, sendPolicy(); }
void CamShare::closed() {
  peerShares_ = false;
  stopSending(false);
  if (viewer_.id) viewStatus("ended");
  change();
}
bool CamShare::ours(const Json &t) {
  for (const char *k : {"cam.policy", "cam.open", "cam.close", "cam.answer", "cam.offer", "cam.ice", "cam.state"}) if (t.is(k)) return true;
  return false;
}
void CamShare::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("cam.policy")) {
    peerShares_ = m["share"].yes();
    if (!peerShares_ && viewer_.id) viewStatus("refused");
    change();
  } else if (t.is("cam.open")) open();
  else if (t.is("cam.close")) {
    stopSending(false);
    if (viewer_.id) viewStatus("ended");
  } else if (t.is("cam.answer") && m["sdp"].kind() == Json::String) toSender(Json{{"t", "answer"}, {"sdp", m["sdp"]}});
  else if (t.is("cam.offer") && m["sdp"].kind() == Json::String) to(viewer_, Json{{"t", "offer"}, {"sdp", m["sdp"]}, {"ice", h_.ice()}});
  else if (t.is("cam.ice") && js::truthy(m["candidate"])) {
    const Json x{{"t", "ice"}, {"candidate", m["candidate"]}};
    if (m["from"].is("view")) toSender(x);
    else if (m["from"].is("send")) to(viewer_, x);
  } else if (t.is("cam.state")) viewStatus(text(m["status"]), text(m["error"]));
}

bool CamShare::allows() const {
  if (!h_.may) return true;
  const Json &l = cfg_["shareTo"];
  return h_.may() && (l.kind() != Json::Array || std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x.is(h_.id); }));
}
void CamShare::setShareTo(const Json &v) {
  Json to = "all";
  if (v.kind() == Json::Array) {
    to = Json::List{};
    for (const Json &x : v.list()) {
      if (x.kind() != Json::String || to.list().size() == 20) continue;
      const std::string id = js::cut(x.s(), 80);
      if (std::none_of(to.list().begin(), to.list().end(), [&](const Json &y) { return y.is(id); })) to.push(id);
    }
  }
  cfg_.set("shareTo", to), h_.save();
  if (sender_.id && !allows()) stopSending(true); // the one viewing it no longer may
  sendPolicy(), change();
}
void CamShare::sendPolicy() {
  if (h_.connected()) h_.send(Json{{"t", "cam.policy"}, {"share", share() && allows()}});
}
void CamShare::setShare(bool on, std::function<void()> then) {
  shareError_ = "";
  const auto go = [this, on, then = std::move(then)](bool may) {
    if (!may) shareError_ = "The camera isn’t allowed for TwinDesk: allow it in System Settings › Privacy & Security › Camera";
    else {
      cfg_.set("share", on), h_.save();
      if (!on) stopSending(true);
      sendPolicy();
    }
    change();
    if (then) then();
  };
  if (on && h_.ask) h_.ask([go, alive = std::weak_ptr<bool>(alive_)](bool may) { if (!alive.expired()) go(may); });
  else go(true);
}
void CamShare::setDevice(const Json &id) { cfg_.set("device", js::cut(id.s(), 200)), h_.save(), change(); }
void CamShare::listDevices() { toSender(Json{{"t", "devices"}}, true); }

// ---- ours, to the other computer ----

void CamShare::open() {
  if (!share() || !allows()) return h_.send(Json{{"t", "cam.state"}, {"status", "refused"}});
  if (h_.ble()) return h_.send(Json{{"t", "cam.state"}, {"status", "failed"}, {"error", "needs Wi-Fi or a cable: not through Bluetooth"}});
  stopSending(false);
  toSender(Json{{"t", "start"}, {"deviceId", cfg_["device"].s()}, {"ice", h_.ice()}}, true);
  sender_.status = "starting";
  h_.send(Json{{"t", "cam.state"}, {"status", "starting"}});
  h_.popup("driven", "{name} is viewing this computer’s camera", Json{{"name", h_.peer()}});
  change();
}
void CamShare::stopSending(bool tell) { // the camera goes off at once
  if (!sender_.id || sender_.status.empty()) return;
  sender_.status = "";
  toSender(Json{{"t", "stop"}});
  if (tell && h_.connected()) h_.send(Json{{"t", "cam.close"}});
  change();
}
void CamShare::toSender(Json m, bool make) {
  if (!sender_.id) {
    if (!make) return;
    sender_ = {}, sender_.id = h_.window(true, false, "");
  }
  to(sender_, std::move(m));
}
void CamShare::to(Window &w, Json m) {
  if (!w.id) return;
  if (w.ready) h_.in(w.id, m);
  else w.queue.push_back(std::move(m));
}

// ---- theirs, here ----

void CamShare::view(bool show) { // its window opens hidden; show: it too
  if (cfg_["on"].is(false)) return;
  if (!h_.connected()) return h_.popup("home", "Not connected", Json());
  if (viewer_.id) {
    if (show) h_.show(viewer_.id);
    if (viewer_.status == "ended" || viewer_.status == "refused" || viewer_.status == "failed") ask();
    return;
  }
  viewer_ = {}, viewer_.id = h_.window(false, show, h_.peer());
  ask(), change();
}
void CamShare::closeView() {
  if (!viewer_.id) return;
  viewer_.ending = true;
  h_.close(viewer_.id);
}
void CamShare::ask() {
  to(viewer_, Json{{"t", "reset"}});
  viewStatus("starting");
  h_.send(Json{{"t", "cam.open"}});
}
void CamShare::viewStatus(const std::string &status, const std::string &error) {
  if (!viewer_.id) return;
  viewer_.status = status, viewer_.error = error;
  to(viewer_, Json{{"t", "status"}, {"status", status}, {"error", error}, {"name", h_.peer()}});
  change();
}

bool CamShare::closing(int window) { // the camera stops with the switch, not with its window
  if (window != viewer_.id || viewer_.ending) return false;
  h_.hide(window), change();
  return true;
}
void CamShare::gone(int window) {
  if (!window) return;
  if (window == sender_.id) sender_ = {};
  if (window != viewer_.id) return;
  viewer_ = {};
  if (h_.connected()) h_.send(Json{{"t", "cam.close"}});
  change();
}

void CamShare::out(int window, const Json &m) {
  if (m.kind() != Json::Object || !has(window)) return;
  const Json &t = m["t"];
  Window &w = window == sender_.id ? sender_ : viewer_;
  if (t.is("ready")) {
    w.ready = true;
    for (const Json &q : std::exchange(w.queue, {})) h_.in(w.id, q);
  } else if (&w == &viewer_) {
    if (t.is("answer") && m["sdp"].kind() == Json::String) h_.send(Json{{"t", "cam.answer"}, {"sdp", m["sdp"]}});
    else if (t.is("ice") && js::truthy(m["candidate"])) h_.send(Json{{"t", "cam.ice"}, {"from", "view"}, {"candidate", m["candidate"]}});
    else if (t.is("live")) w.status = "live", change();
    else if (t.is("again")) ask();
  } else if (t.is("devices") && m["list"].kind() == Json::Array) {
    devices_ = Json::List{};
    for (const Json &d : m["list"].list()) {
      if (devices_.list().size() == 20) break;
      const std::string label = js::cut(text(d["label"]), 100);
      devices_.push(Json{{"id", js::cut(text(d["id"]), 200)}, {"label", label.empty() ? "Camera " + std::to_string(devices_.list().size() + 1) : label}});
    }
    change();
  } else if (w.status.empty()) return; // stopped meanwhile
  else if (t.is("offer") && m["sdp"].kind() == Json::String) h_.send(Json{{"t", "cam.offer"}, {"sdp", m["sdp"]}});
  else if (t.is("ice") && js::truthy(m["candidate"])) h_.send(Json{{"t", "cam.ice"}, {"from", "send"}, {"candidate", m["candidate"]}});
  else if (t.is("status")) {
    const std::string s = text(m["status"]), error = text(m["error"]);
    w.status = s == "live" ? "live" : s == "failed" ? "" : w.status;
    h_.send(Json{{"t", "cam.state"}, {"status", s}, {"error", js::cut(error, 200)}});
    if (s == "failed") h_.popup("home", "The camera didn’t start: {error}", Json{{"error", js::cut(error, 120)}});
    change();
  }
}

Json CamShare::state() const {
  return Json{{"connected", h_.connected()}, {"ble", h_.ble()}, {"shareError", shareError_}, {"share", share()}, {"shareTo", cfg_["shareTo"].kind() == Json::Array ? cfg_["shareTo"] : Json("all")},
    {"device", cfg_["device"].s()}, {"devices", devices_}, {"peerShares", peerShares_}, {"sending", !sender_.status.empty()}, {"sendLive", sender_.status == "live"},
    {"viewing", viewing()}, {"viewShown", viewing() && h_.visible(viewer_.id)}, {"viewStatus", viewer_.status}, {"viewError", viewer_.error}};
}

// ---- several devices ----

CamMulti::CamMulti(Json &cfg, Hooks h) : cfg_(cfg), h_(std::move(h)), local_(make("")) {
  for (const std::string &id : h_.connected()) if (takes(id)) get(id).sendPolicy(); // they hear it now
}
std::optional<CamMulti::Peer> CamMulti::up(const std::string &id) const {
  auto p = id.empty() ? std::nullopt : h_.peer(id);
  return p && p->connected ? p : std::nullopt;
}
bool CamMulti::computer(const std::string &id) const {
  const auto p = up(id);
  return p && p->os != "android" && p->os != "ios";
}
bool CamMulti::takes(const std::string &id) const {
  const auto p = up(id);
  return p && (p->os != "android" || std::find(tvs_.begin(), tvs_.end(), id) != tvs_.end());
}
std::string CamMulti::name(const std::string &id) const {
  const auto p = id.empty() ? std::nullopt : h_.peer(id);
  return p ? p->name : js::cut(id, 8);
}
CamShare *CamMulti::find(const std::string &id) const {
  if (!id.empty()) for (const auto &[k, c] : all_) if (k == id) return c.get();
  return nullptr;
}
CamShare *CamMulti::of(int window) const {
  if (local_->has(window)) return local_.get();
  for (const auto &x : all_) if (x.second->has(window)) return x.second.get();
  return nullptr;
}
CamShare &CamMulti::get(const std::string &id) {
  if (CamShare *c = find(id)) return *c;
  all_.emplace_back(id, make(id));
  return *all_.back().second;
}
std::unique_ptr<CamShare> CamMulti::make(const std::string &id) {
  CamShare::Hooks o = h_.rest;
  o.id = id;
  o.connected = [this, id] { return takes(id); };
  o.ble = [this, id] { const auto p = id.empty() ? std::nullopt : h_.peer(id); return p && p->ble; };
  o.send = [this, id](const Json &m) { if (!id.empty()) h_.send(id, m); };
  o.ice = [this, id] { return id.empty() ? Json() : h_.ice(id); };
  o.peer = [this, id] { return name(id); };
  // A phone never gets this computer's camera.
  o.may = [this, id] { return computer(id) || (up(id) && std::find(tvs_.begin(), tvs_.end(), id) != tvs_.end()); };
  return std::make_unique<CamShare>(cfg_, std::move(o));
}

void CamMulti::welcome(const std::string &id) { if (takes(id)) get(id).welcome(); }
void CamMulti::closed(const std::string &id) {
  tvs_.erase(std::remove(tvs_.begin(), tvs_.end(), id), tvs_.end());
  CamShare *const c = find(id);
  if (!c) return;
  c->closed();
  if (cfg_["from"].is(id)) h_.rest.change();
}
bool CamMulti::message(const std::string &from, const Json &m) {
  if (m["t"].is("phone.info")) {
    const auto &caps = m["caps"].list();
    if (from.empty() || std::none_of(caps.begin(), caps.end(), [](const Json &c) { return c.is("tv"); })) return true;
    if (std::find(tvs_.begin(), tvs_.end(), from) == tvs_.end()) tvs_.push_back(from);
    get(from).sendPolicy();
    h_.rest.change();
    return true;
  }
  if (!CamShare::ours(m["t"])) return false;
  if (takes(from)) get(from).message(m);
  return true;
}

Json CamMulti::sources() const {
  Json l = Json::List{};
  for (const auto &[id, c] : all_) if (c->peerShares() && takes(id)) l.push(Json{{"id", id}, {"name", name(id)}, {"os", h_.peer(id)->os}});
  return l;
}
void CamMulti::setFrom(const Json &v) { // what plays here changes at once
  const std::string id = js::cut(v.s(), 80), before = cfg_["from"].s();
  if (CamShare *const c = before == id ? nullptr : find(before)) c->closeView();
  cfg_.set("from", id);
  h_.rest.save(), h_.rest.change();
}
void CamMulti::view(bool show) {
  CamShare *const c = from();
  if (!c) return h_.rest.popup("home", "Pick a camera at the top of Camera first", Json());
  for (const auto &x : all_) if (x.second.get() != c) x.second->closeView(); // one at a time
  c->view(show);
}
void CamMulti::closeView() { for (const auto &x : all_) x.second->closeView(); }
void CamMulti::setShare(bool on) {
  local_->setShare(on, [this] {
    for (const auto &x : all_) {
      if (!local_->share()) x.second->stopSending(true);
      x.second->sendPolicy();
    }
    h_.rest.change();
  });
}
void CamMulti::setShareTo(const Json &v) {
  local_->setShareTo(v);
  for (const auto &x : all_) {
    if (!x.second->allows()) x.second->stopSending(true);
    x.second->sendPolicy();
  }
  h_.rest.change();
}
void CamMulti::stopSending(const std::string &id) {
  for (const auto &x : all_) if (id.empty() || x.first == id) x.second->stopSending(true);
}
void CamMulti::sendPolicy() { for (const auto &x : all_) x.second->sendPolicy(); }

Json CamMulti::state() const {
  Json o = local_->state(), to = Json::List{};
  const std::string id = cfg_["from"].s();
  const CamShare *const c = from();
  const Json v = c ? c->state() : Json();
  bool live = false, any = false;
  for (const auto &x : all_) if (const std::string &s = x.second->sending(); !s.empty()) to.push(Json{{"id", x.first}, {"name", name(x.first)}, {"live", s == "live"}}), live |= s == "live";
  for (const std::string &x : h_.connected()) any |= takes(x);
  o.set("connected", any), o.set("from", id), o.set("fromName", id.empty() ? "" : name(id)), o.set("fromConnected", takes(id));
  o.set("sources", sources()), o.set("sending", !to.list().empty()), o.set("sendLive", live), o.set("sendingTo", to);
  for (const char *k : {"ble", "peerShares", "viewing", "viewShown"}) o.set(k, v[k].yes());
  o.set("viewStatus", v["viewStatus"].s()), o.set("viewError", v["viewError"].s());
  return o;
}

} // namespace td
