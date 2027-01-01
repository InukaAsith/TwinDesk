// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "appseveral.h"
#include "lanaddrs.h"
#include "crypto.h"
#include "debugdesk.h"
#include "filesmesh.h"
#include "appmac.h"

namespace td {

AppSeveral::AppSeveral(Loop &loop, Quiet &quiet, const Store &store, Options o, Hooks h) : store_(store), on_(std::move(h)), own_(store.read("multi.json", Json())) {
  if (own_.kind() != Json::Object) own_ = Json{{"on", true}};
  MeshHub::Options m;
  m.id = o.id, m.name = o.name, m.os = o.win ? "win" : o.mac ? "mac" : "linux", m.addresses = on_.addresses, m.randomHex = randomHex;
  m.autoJoin = [this, bare = o.bare] { return !bare && mesh()["autoJoin"].yes(); };
  MeshHub::Hooks b;
  b.change = on_.change, b.log = on_.log, b.selected = on_.selected;
  b.up = [this](MeshHub::Session &s, bool) {
    const auto p = peer(s.id);
    if (!p) return;
    auto &l = s.guest() ? dialled_ : offered_;
    LanePtr lane;
    if (const auto x = l.find(s.id); x != l.end()) lane = std::move(x->second), l.erase(x);
    if (s.guest() && (p->ble || s.welcome()["il"].kind() != Json::Object || !on_.accept(lane, s.welcome()["il"], p->address))) lane = nullptr;
    on_.up(*p, s.mesh(), std::move(lane));
  };
  b.down = [this](MeshHub::Session &s, bool) { on_.down(s.id, s.name()); };
  b.transport = [this](MeshHub::Session &s) { on_.transport(s.id); };
  b.message = [this](MeshHub::Session &s, const Json &x, const void *sock) { on_.message(s.id, x, sock); };
  Links::Options lo;
  if (o.mac) lo.rank = [ports = mac::ports()](const std::string &a, const std::vector<Iface> &l) { return lantype::rankOf(a, l, "mac", ports()); };
  lo.resolve = on_.resolve;
  lo.hello = [this, bare = o.bare](const std::string &id, Json &m, bool ble) {
    if (!bare) m.set("tds", 1);
    if (on_.fx2()) m.set("fx2", 1);
    if (ble) return;
    Json il;
    if (LanePtr l = on_.lane(il)) dialled_[id] = std::move(l), m.set("il", il);
  };
  hub_ = std::make_unique<MeshHub>(loop, quiet, MeshStore(store, o.mac, o.bare), std::move(lo), std::move(m), std::move(b));

  MeshServer::Hooks s;
  s.net = on_.net, s.request = on_.http, s.fx2Port = on_.fx2Port, s.fx2Wait = on_.fx2Wait, s.route = on_.route, s.iceFor = on_.iceFor, s.tailIceFor = on_.tailIceFor, s.randomHex = randomHex;
  s.preauth = [this](const MeshSessionPtr &c, const Json &m) { pairing_->message(c, m); };
  s.client = [this](const MeshSessionPtr &c) { hub_->client(c), on_.came(c); };
  s.closed = [this](const MeshSessionPtr &c, bool unexpected) { pairing_->closed(c), hub_->closed(c), on_.left(c, unexpected); };
  s.forget = on_.forget;
  s.parted = [this](const MeshSessionPtr &c) { hub_->parted(c); };
  s.transport = [this](const MeshSessionPtr &c) { hub_->transport(c), on_.moved(c); };
  s.message = [this](const Json &m, const MeshSessionPtr &c, const MeshSockPtr &x) { hub_->message(m, c, x); };
  s.rtt = [this](const MeshSessionPtr &) { on_.change(); };
  s.ilOffer = [this](const MeshSessionPtr &c) {
    Json field;
    offered_[c->deviceId] = on_.offer(c->ilWanted, c->address, field);
    return field;
  };
  s.ilDrop = [this](const MeshSessionPtr &c) { if (!c->authed) offered_.erase(c->deviceId); };
  s.listenError = [this](const std::string &e) { hub_->hostState(false, e), on_.listenError(e); };
  s.listening = [this] { hub_->hostState(true, ""), on_.listening(); };
  server_ = std::make_unique<MeshServer>(loop, quiet, o.key, o.cert, o.port, o.win ? "win" : o.mac ? "mac" : "linux", std::move(s));

  MeshPairing::Hooks p;
  p.change = on_.change, p.request = on_.request, p.isQr = on_.qr, p.isWired = [this](const Json &n) { return (on_.cable && on_.cable(n)) || (on_.qr && on_.qr(n)); }, p.consumeQr = on_.requestDone, p.randomHex = randomHex;
  p.onePort = on_.onePort;
  p.welcome = [this](Json &w, const std::string &) { lanaddrs::welcome(w, server_->port()); };
  pairing_ = std::make_unique<MeshPairing>(*server_, loop, MeshStore(store, o.mac, o.bare), MeshPairing::Host{o.id, o.name, o.fp, o.win ? "win" : o.mac ? "mac" : "linux"}, std::move(p));
  hub_->attach(*server_, *pairing_, o.fp);
}
AppSeveral::~AppSeveral() {
  hub_->links().close();
  hub_.reset(), pairing_.reset(), server_.reset();
}

void AppSeveral::turn(const Store &s, bool on) {
  Json m = s.read("multi.json", Json());
  if (m.kind() != Json::Object) m = Json{{"on", on}};
  m.set("on", on), s.write("multi.json", m);
}

std::optional<AppPeer> AppSeveral::peer(const std::string &id) const {
  const auto s = hub_ ? hub_->connected(id) : nullptr;
  if (!s) return {};
  AppPeer p;
  p.deviceId = s->id, p.name = s->name(), p.os = s->os(), p.host = s->hosting(), p.ble = s->ble(), p.rtt = s->rtt(), p.address = s->address();
  if (p.host) return p.tds = s->ctx()->tds, p.fx = s->ctx()->fx, p.fx2 = s->ctx()->fx2, p;
  const Json &w = s->welcome();
  p.tds = w["tds"].is(1), p.fx = FilesMesh::token(w), p.fx2 = FilesMesh::fx2Port(w), p.fp = s->link()->pairing()["fp"].s();
  if (const auto &k = s->link()->socket()) p.address = k->address, p.port = k->port;
  return p;
}
std::vector<std::string> AppSeveral::ids() const {
  auto l = hub_ ? hub_->connectedIds() : std::vector<std::string>{};
  std::stable_partition(l.begin(), l.end(), [this](const std::string &x) { return x == hub_->selectedId(); });
  return l;
}
size_t AppSeveral::buffered(const std::string &id) const {
  const auto s = hub_->connected(id);
  return s ? s->buffered() : 0;
}
int64_t AppSeveral::lastRx(const std::string &id) const {
  const auto s = hub_->connected(id);
  return s ? s->lastRx() : 0;
}

// Off only when it was switched off here: before 2.2.0 it was off by itself and every save wrote that, which is nobody's choice.
Json AppSeveral::mesh() const {
  const Json &m = own_["mesh"];
  return Json{{"autoJoin", !(m["autoJoin"].is(false) && m["chosen"].is(true))}, {"shareLogs", !m["shareLogs"].is(false)}, {"collectLogs", !m["collectLogs"].is(false)}};
}
void AppSeveral::setMesh(const Json &p) {
  Json m = own_["mesh"].kind() == Json::Object ? own_["mesh"] : Json{{"autoJoin", true}};
  for (const char *k : {"autoJoin", "shareLogs", "collectLogs"}) if (p[k].kind() == Json::Bool) m.set(k, p[k]);
  if (p["autoJoin"].kind() == Json::Bool) p["autoJoin"].yes() ? m.erase("chosen") : m.set("chosen", true);
  own_.set("mesh", m), save();
}
Json AppSeveral::debug() const { return debugging::normalize(own_["mesh"]["debug"]); }
void AppSeveral::setDebug(const Json &d) {
  Json m = own_["mesh"].kind() == Json::Object ? own_["mesh"] : Json{{"autoJoin", true}};
  m.set("debug", debugging::normalize(d)), own_.set("mesh", m), save();
}
void AppSeveral::keep(const char *key, Json v) {
  if (own_[key].text() == v.text()) return;
  own_.set(key, std::move(v)), save();
}
void AppSeveral::save() {
  if (!store_.write("multi.json", own_)) on_.log("The settings of Multi-device couldn't be saved");
}

} // namespace td
