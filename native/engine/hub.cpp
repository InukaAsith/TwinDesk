// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "hub.h"
#include "js.h"
#include <set>

namespace td {
namespace {

constexpr size_t kMost = 10, kListed = 500; // MAX_DEVICES; what one device may tell of
constexpr int kAgain = 5 * 60 * 1000, kRetry = 60000, kGap = 10000, kPending = 30000;

bool hosts(const std::string &os) { return os == "win" || os == "mac" || os == "linux"; } // a phone can't listen
bool hex(const std::string &s) { return !s.empty() && s.find_first_not_of("0123456789abcdef") == std::string::npos; }
bool text(const Json &v, size_t n) { return v.kind() == Json::String && !v.s().empty() && js::length(v.s()) <= n; }
bool validGrant(const Json &m) {
  if (!text(m["req"], 64)) return false;
  if (m["t"].is("mesh.intro.reply") && m["ok"].is(false)) return true;
  std::string fp;
  for (const char c : m["fp"].s()) if (c != ':') fp += char(c >= 'A' && c <= 'Z' ? c + 32 : c);
  const double port = m["port"].num();
  const Json &a = m["addrs"];
  return text(m["macId"], 128) && fp.size() == 64 && hex(fp) && text(m["token"], 128) && hex(m["token"].s()) && m["port"].kind() == Json::Number && port == std::floor(port) && port > 0 && port < 65536 &&
         a.kind() == Json::Array && !a.list().empty() && a.list().size() <= 8 && std::all_of(a.list().begin(), a.list().end(), [](const Json &x) { return text(x, 64); });
}

template <class M, class K> auto at(M &m, const K &k) { return std::find_if(m.begin(), m.end(), [&](const auto &x) { return x.first == k; }); }

} // namespace

// ---- a session

std::string MeshHub::Session::os() const {
  if (hosting()) return ctx_->os.empty() ? "win" : ctx_->os;
  return link_ && link_->pairing()["os"] ? link_->pairing()["os"].s() : "mac";
}
std::string MeshHub::Session::name() const {
  if (hosting() && !ctx_->name.empty()) return ctx_->name;
  if (link_ && !link_->pairing()["macName"].s().empty()) return link_->pairing()["macName"].s();
  return name_;
}
std::string MeshHub::Session::address() const { return hosting() ? ctx_->address : link_ ? link_->pairing()["address"].s() : ""; }
int MeshHub::Session::rtt() const { return hosting() ? ctx_->rtt : link_ ? link_->status().rtt : -1; }
size_t MeshHub::Session::buffered() const { return hosting() ? ctx_->ws->ws->buffered() : link_ ? link_->buffered() : 0; }
const void *MeshHub::Session::socket() const {
  if (guest()) return link_->socket() && link_->socket()->open() ? link_->socket().get() : nullptr;
  return hosting() && !ctx_->released && ctx_->ws && ctx_->ws->ws->open() ? ctx_->ws.get() : nullptr;
}
bool MeshHub::Session::send(const Json &m) {
  if (hub_.o_.os != "mac" && m["t"].s().rfind("app.", 0) == 0 && os() != "mac") return false; // only between a Mac and another
  if (!hosting()) return link_ && link_->send(m);
  for (const Json &x : out_(m)) hub_.server_->send(ctx_, x);
  return true;
}

// ---- the sessions

MeshHub::MeshHub(Loop &loop, Quiet &quiet, MeshStore store, Links::Options lo, Options o, Hooks on) : loop_(loop), o_(std::move(o)), hooks_(std::move(on)) {
  roster_.push_back({o_.id, {}});
  lo.id = o_.id, lo.name = o_.name, lo.win = o_.os == "win", lo.mac = o_.os == "mac";
  lo.guest = [this](const std::string &id) {
    const Json l = pairing_ ? pairing_->list() : Json();
    return std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x["id"].is(id); });
  };
  lo.here = [this](const std::string &id) { return server_ && server_->find(id); };
  Links::Events e;
  const std::weak_ptr<bool> alive = alive_;
  const auto of = [this, alive](const LinkPtr &l) { // the session a link belongs to
    const auto a = alive.lock();
    const SessionPtr s = a && *a ? find(l->pairing()["macId"].s()) : nullptr;
    return s && s->link_ == l ? s : nullptr;
  };
  e.add = [this](const LinkPtr &l) { linkAdded(l), changed(); };
  e.remove = [this](const std::string &id) {
    if (const SessionPtr s = find(id)) s->link_ = nullptr, sync(s);
    changed();
  };
  e.change = [this, of](const LinkPtr &l) {
    if (const SessionPtr s = of(l)) look(s); // not up yet: `welcome` says what it can do
    changed();
  };
  e.welcome = [this, of](const LinkPtr &l, const Json &m) {
    if (const SessionPtr s = of(l)) s->welcome_ = m, sync(s);
  };
  e.closed = [this, of](const LinkPtr &l) {
    if (const SessionPtr s = of(l)) sync(s);
  };
  links_ = std::make_unique<Links>(loop, quiet, std::move(store), std::move(lo), std::move(e));
  for (const LinkPtr &l : links_->list()) linkAdded(l);
  again_ = loop_.after(kAgain, [this] { again_ = 0, schedule(); });
}
MeshHub::~MeshHub() {
  *alive_ = false;
  loop_.cancel(timer_), loop_.cancel(again_);
  links_.reset();
}

MeshHub::SessionPtr MeshHub::find(const std::string &id) const {
  for (const SessionPtr &s : sessions_) if (s->id == id) return s;
  return nullptr;
}
MeshHub::SessionPtr MeshHub::connected(const std::string &id) const {
  const SessionPtr s = find(id);
  return s && s->connected() ? s : nullptr;
}
MeshHub::SessionPtr MeshHub::ensure(const std::string &id) {
  if (const SessionPtr s = find(id)) return s;
  return sessions_.emplace_back(std::make_shared<Session>(*this, id));
}
std::vector<std::string> MeshHub::connectedIds() const {
  std::vector<std::string> o;
  for (const SessionPtr &s : sessions_) if (s->connected()) o.push_back(s->id);
  return o;
}
bool MeshHub::send(const std::string &id, const Json &m) {
  const SessionPtr s = connected(id);
  return s && s->send(m);
}

void MeshHub::linkAdded(const LinkPtr &l) {
  const std::string &id = l->pairing()["macId"].s();
  if (id.empty()) return;
  const SessionPtr s = ensure(id);
  if (s->link_ == l) return;
  s->link_ = l;
  l->onAny = [this, alive = std::weak_ptr<bool>(alive_), w = std::weak_ptr<Session>(s), l = std::weak_ptr<Link>(l)](const Json &m, const LinkSockPtr &sock) {
    const auto a = alive.lock();
    const SessionPtr s = w.lock();
    if (a && *a && s && s->link_ == l.lock()) deliver(s, m, sock.get());
  };
  sync(s);
}

void MeshHub::attach(MeshServer &server, MeshPairing &pairing, const std::string &fp) {
  server_ = &server, pairing_ = &pairing, fp_ = fp;
  if (!selected_.empty()) server.setPrimary(selected_);
  changed();
}
void MeshHub::client(const MeshSessionPtr &c) {
  links_->inboundConnected(c->deviceId);
  setCtx(ensure(c->deviceId), c);
}
void MeshHub::closed(const MeshSessionPtr &c) {
  if (c->authed && !c->deviceId.empty() && !server_->find(c->deviceId)) links_->inboundDisconnected(c->deviceId);
  if (const SessionPtr s = find(c->deviceId); s && s->ctx_ == c) setCtx(s, nullptr);
}
void MeshHub::parted(const MeshSessionPtr &c) {
  if (server_->find(c->deviceId) == c) links_->parted(c->deviceId);
}
void MeshHub::transport(const MeshSessionPtr &c) {
  if (const SessionPtr s = find(c->deviceId)) look(s);
}
void MeshHub::message(const Json &m, const MeshSessionPtr &c, const MeshSockPtr &sock) {
  const SessionPtr s = find(c->deviceId);
  if (!s || s->ctx_ != c) return;
  for (const Json &x : s->in_(m)) deliver(s, x, sock.get());
}

void MeshHub::setCtx(const SessionPtr &s, const MeshSessionPtr &c) {
  if (s->ctx_ == c) return;
  if (s->ctx_ && c && s->up_) turn(s, false, true); // a new socket of the same device: everything starts clean
  s->ctx_ = c;
  if (c) {
    if (!c->name.empty()) s->name_ = c->name;
    s->in_ = s->out_ = {}, s->in_.name = s->out_.name = c->name;
  }
  sync(s);
}

void MeshHub::sync(const SessionPtr &s) {
  if (const bool up = s->connected(); up != s->up_) turn(s, up, false);
  look(s);
}
void MeshHub::look(const SessionPtr &s) { // something the pages show of it is another
  if (s->ble() != s->wasBle_) {
    s->wasBle_ = !s->wasBle_;
    if (s->up_ && hooks_.transport) hooks_.transport(*s);
  }
  for (Entry &e : entries_) if (e.id == s->id) e.mesh = s->mesh_, e.name = s->name();
  changed();
}

void MeshHub::turn(const SessionPtr &s, bool up, bool replaced) {
  s->up_ = up;
  if (up) {
    forgotten_.erase(s->id);
    if (!s->guest()) s->welcome_ = Json();
    s->mesh_ = s->guest() ? js::truthy(s->welcome_["mesh"]) : s->ctx_->mesh;
    s->wasBle_ = s->ble();
    if (!registered(s->id) && entries_.size() < kMost) entries_.push_back({s->id, s->name(), s->os(), s->mesh_});
  } else {
    entries_.erase(std::remove_if(entries_.begin(), entries_.end(), [&](const Entry &e) { return e.id == s->id; }), entries_.end());
    if (const auto m = at(members_, s->id); m != members_.end()) members_.erase(m);
    if (const auto r = at(roster_, s->id); r != roster_.end()) roster_.erase(r);
    for (auto &r : roster_) r.second.erase(std::remove(r.second.begin(), r.second.end(), s->id), r.second.end());
  }
  roster_.front().second.clear();
  for (const Entry &e : entries_) roster_.front().second.push_back(e.id);
  rosterAll();
  if (up) {
    const bool again = std::exchange(s->replaced_, false);
    if (hooks_.up) hooks_.up(*s, again);
    if (selected_.empty()) choose(s->id);
  } else {
    if (hooks_.down) hooks_.down(*s, replaced);
    s->replaced_ = replaced;
    if (!replaced && selected_ == s->id) {
      const auto l = connectedIds();
      choose(l.empty() ? "" : l.front());
    }
  }
  schedule(), changed();
}

void MeshHub::deliver(const SessionPtr &s, const Json &m, const void *sock) {
  const std::string &t = m["t"].s();
  if (o_.os != "mac" && t.rfind("app.", 0) == 0 && s->os() != "mac") return;
  if (t == "mesh.roster") return roster(s->id, m);
  if (t == "mesh.intro.ask") return asked(m, s->id);
  if (t == "mesh.intro.reply") return replied(m, s->id);
  if (t == "mesh.intro.grant") return granted(m, s->id);
  if (hooks_.message) hooks_.message(*s, m, sock);
}

// ---- which one is selected

bool MeshHub::select(const std::string &id) {
  if (!connected(id)) return false;
  choose(id);
  return true;
}
void MeshHub::choose(const std::string &id) {
  if (id == selected_) return;
  selected_ = id;
  if (server_) server_->setPrimary(id);
  if (hooks_.selected) hooks_.selected(id);
  changed();
}
void MeshHub::setBusy(const std::string &id, std::optional<bool> on) {
  if (id.empty()) return;
  links_->setBusy(id, on);
  if (server_) on ? server_->setBusy(id, *on) : server_->clearBusy(id);
}
void MeshHub::cancelPair() {
  if (pairing_ && pairing_->pendingView()) pairing_->respond(false);
  else links_->cancelPair();
}
void MeshHub::forget(const std::string &id) {
  const std::string who = id; // it may be a name of what goes
  if (o_.os == "mac") forgotten_.insert(who);
  if (links_->get(who)) links_->forget(who);
  const Json l = pairing_ ? pairing_->list() : Json();
  if (std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x["id"].is(who); })) pairing_->forget(who);
}
void MeshHub::disconnect() {
  const SessionPtr s = selected();
  if (!s) return;
  if (s->ctx_ && s->ctx_->authed && server_) return server_->release(s->ctx_);
  if (const LinkPtr l = s->link_) l->disconnect();
}
void MeshHub::connect(bool takeover) {
  if (const LinkPtr l = selected_.empty() ? nullptr : links_->get(selected_)) l->connect(takeover);
}

// ---- who is linked to whom

bool MeshHub::registered(const std::string &id) const {
  return std::any_of(entries_.begin(), entries_.end(), [&](const Entry &e) { return e.id == id; });
}
Json MeshHub::direct(const std::string &id) const {
  const auto r = at(roster_, id);
  if (r == roster_.end()) return Json();
  Json l = Json::List{};
  for (const std::string &x : r->second) l.push(x);
  return l;
}
bool MeshHub::linked(const std::string &a, const std::string &b) const {
  const auto lists = [this](const std::string &x, const std::string &y) {
    const auto r = at(roster_, x);
    return r != roster_.end() && std::find(r->second.begin(), r->second.end(), y) != r->second.end();
  };
  return lists(a, b) || lists(b, a);
}
void MeshHub::roster(const std::string &from, const Json &m) {
  if (!registered(from)) return;
  std::vector<std::string> ids;
  for (const Json &x : m["peers"].list()) if (x.kind() == Json::String && ids.size() < kListed && std::find(ids.begin(), ids.end(), x.s()) == ids.end()) ids.push_back(x.s());
  std::vector<Member> l;
  const auto word = [](const Json &v, size_t n) { return js::truthy(v) ? js::cut(js::str(v), n) : std::string(); };
  for (const Json &x : m["members"].list()) if (x["id"].kind() == Json::String && x["id"] && l.size() < kListed) l.push_back({x["id"].s(), word(x["name"], 64), word(x["os"], 16)});
  if (const auto r = at(roster_, from); r != roster_.end()) r->second = ids;
  else roster_.push_back({from, ids});
  if (const auto r = at(members_, from); r != members_.end()) r->second = l;
  else members_.push_back({from, l});
  schedule(), changed();
}
void MeshHub::rosterAll() {
  Json ids = Json::List{}, l = Json::List{};
  for (const Entry &e : entries_) ids.push(e.id), l.push(Json{{"id", e.id}, {"name", e.name}, {"os", e.os}});
  const Json m{{"t", "mesh.roster"}, {"peers", ids}, {"members", l}};
  for (const SessionPtr &s : sessions()) if (s->connected() && s->mesh_) s->send(m);
}
Json MeshHub::known() const { // those that aren't linked to us, through one that is
  struct One { Member m; Json via = Json::List{}; };
  std::vector<One> o;
  for (const auto &[via, l] : members_) {
    for (const Member &m : l) {
      if (m.id == o_.id || registered(m.id)) continue;
      const auto x = std::find_if(o.begin(), o.end(), [&](const One &y) { return y.m.id == m.id; });
      if (x == o.end()) {
        o.push_back({m}), o.back().via.push(via);
        continue;
      }
      x->via.push(via);
      if (x->m.name.empty()) x->m.name = m.name;
      if (x->m.os.empty()) x->m.os = m.os;
    }
  }
  Json r = Json::List{};
  for (const One &x : o) r.push(Json{{"id", x.m.id}, {"name", x.m.name}, {"os", x.m.os}, {"via", x.via}});
  return r;
}
std::vector<clip::PoolPeer> MeshHub::pool() const {
  std::vector<clip::PoolPeer> o;
  for (const Entry &e : entries_) {
    const std::weak_ptr<Session> w = find(e.id);
    o.push_back({e.id, e.mesh, [w](const Json &m) { const SessionPtr s = w.lock(); return s && s->send(m); }});
  }
  return o;
}

// ---- for the pages

Json MeshHub::peers(bool indirect) const {
  std::vector<std::string> ids;
  const auto add = [&](const std::string &id) { if (!id.empty() && id != o_.id && std::find(ids.begin(), ids.end(), id) == ids.end()) ids.push_back(id); };
  const Json guests = pairing_ ? pairing_->list() : Json();
  for (const LinkPtr &l : links_->list()) add(l->pairing()["macId"].s());
  for (const Json &g : guests.list()) add(g["id"].s());
  for (const std::string &id : connectedIds()) add(id);
  Json out = Json::List{};
  const Json all = indirect ? known() : Json();
  const auto through = [&](const Json &k) {
    Json via = Json::List{};
    for (const Json &v : k["via"].list()) for (const Entry &e : entries_) if (e.id == v.s()) via.push(e.name.empty() ? e.id : e.name);
    return via;
  };
  for (const std::string &id : ids) {
    const SessionPtr s = find(id);
    const bool up = s && s->connected();
    const LinkPtr link = links_->get(id);
    const Json gp = link ? link->pairing() : Json();
    Json host;
    for (const Json &g : guests.list()) if (g["id"].is(id)) host = g;
    if (!up && !gp && !host) continue;
    Json x{{"id", id},
           {"name", up ? s->name() : !gp["macName"].s().empty() ? gp["macName"].s() : host["name"].s()},
           {"os", up ? s->os() : gp ? (gp["os"] ? gp["os"].s() : "mac") : host["os"] ? host["os"].s() : "win"},
           {"state", up ? "connected" : link ? link->status().state : "waiting"},
           {"rtt", up && s->rtt() >= 0 ? Json(s->rtt()) : Json()},
           {"address", up && s->hosting() ? s->address() : gp ? gp["address"].s() : ""},
           {"role", up ? (s->hosting() ? "host" : "guest") : gp ? "guest" : "host"},
           {"selected", id == selected_}, {"connected", up}, {"direct", up ? direct(id) : Json()}};
    if (o_.os == "mac" && !up && !link && !forgotten_.count(id)) // the Mac says so of a paired one too
      for (const Json &k : all.list()) if (k["id"].is(id)) x.set("state", "via"), x.set("via", through(k));
    out.push(x);
  }
  if (indirect) {
    for (const Json &k : all.list()) {
      if (std::find(ids.begin(), ids.end(), k["id"].s()) != ids.end() || forgotten_.count(k["id"].s())) continue;
      out.push(Json{{"id", k["id"]}, {"name", k["name"]}, {"os", k["os"] ? k["os"].s() : "win"}, {"state", "via"}, {"rtt", Json()}, {"address", ""}, {"role", ""}, {"selected", false}, {"connected", false}, {"direct", Json()}, {"via", through(k)}});
    }
  }
  return out;
}
Json MeshHub::nothing() const {
  const bool some = (pairing_ && !pairing_->list().list().empty()) || !links_->list().empty();
  return Json{{"state", some ? "connecting" : "not_paired"}, {"rtt", Json()}, {"message", ""}, {"macName", ""}, {"address", ""}};
}
Json MeshHub::snapshot() const {
  const SessionPtr s = selected();
  const Json g = s && s->link_ ? s->link_->snapshot() : Json();
  Json link = g ? g["link"] : nothing(), pairing;
  if (s && s->hosting()) link = Json{{"state", "connected"}, {"rtt", s->rtt() >= 0 ? Json(s->rtt()) : Json()}, {"message", ""}, {"macName", s->ctx_->name}, {"address", s->address()}};
  if (const Json r = pairing_ ? pairing_->pendingView() : Json()) pairing = Json{{"phase", "request"}, {"role", "host"}, {"macName", r["name"]}, {"os", r["os"]}, {"code", r["code"].s()}, {"allowed", r["allowed"]}, {"address", ""}};
  else if (const Link::PairState *p = links_->pairState()) pairing = Json{{"phase", p->phase}, {"address", p->address}, {"port", p->port}, {"macName", p->macName}, {"id", p->id}, {"code", p->code}, {"error", p->error}};
  if (o_.os == "win" && pairing.has("id")) pairing.set("route", links_->pairState()->route);
  return Json{{"link", link}, {"pairing", pairing}, {"paired", g ? g["paired"] : Json()}, {"guests", pairing_ ? pairing_->list() : Json(Json::List{})},
              {"session", s ? Json{{"role", s->hosting() ? "host" : "guest"}, {"id", s->id}, {"name", s->name()}, {"os", s->os()}} : Json()},
              {"host", Json{{"on", on_}, {"error", error_}}}, {"peers", peers(true)}};
}

// ---- everyone linked to everyone (docs/mesh.md "Joining everyone")

void MeshHub::schedule() {
  if (!again_) again_ = loop_.after(kAgain, [this] { again_ = 0, schedule(); });
  if (!timer_) timer_ = loop_.after(o_.settle, [this] { timer_ = 0, introduce(); });
}
MeshHub::SessionPtr MeshHub::trusted(const std::string &id) const {
  const SessionPtr s = connected(id);
  return s && s->mesh_ ? s : nullptr;
}
void MeshHub::introduce() {
  if (!o_.autoJoin()) return;
  const int64_t now = loop_.now();
  for (auto p = pending_.begin(); p != pending_.end();) p = now - p->second.at > kPending ? pending_.erase(p) : std::next(p);
  std::vector<SessionPtr> l;
  for (const SessionPtr &s : sessions_) if (trusted(s->id)) l.push_back(s);
  std::set<std::string> dials; // "guest>host": the links we know the direction of
  for (const LinkPtr &x : links_->list()) dials.insert(o_.id + ">" + x->pairing()["macId"].s());
  const Json guests = pairing_ ? pairing_->list() : Json();
  for (const Json &g : guests.list()) dials.insert(g["id"].s() + ">" + o_.id);
  for (size_t i = 0; i < l.size(); i++) {
    for (size_t j = i + 1; j < l.size(); j++) {
      SessionPtr host = l[i], guest = l[j];
      if (linked(host->id, guest->id)) continue;
      const bool a = hosts(host->os()), b = hosts(guest->os());
      if (!a && !b) continue; // two phones
      if (a != b ? b : dials.count(host->id + ">" + guest->id) ? true : dials.count(guest->id + ">" + host->id) ? false : !js::before(host->id, guest->id)) std::swap(host, guest);
      const std::string key = host->id + ">" + guest->id;
      if (const auto t = introduced_.find(key); t != introduced_.end() && now - t->second < kRetry) continue;
      if (introduced_.size() > kListed) introduced_.clear();
      introduced_[key] = now;
      const std::string req = o_.randomHex(8);
      pending_[req] = {host->id, guest->id, now};
      say("[autojoin] introducing " + guest->name() + " to " + host->name());
      host->send(Json{{"t", "mesh.intro.ask"}, {"req", req}, {"for", guest->id}, {"name", guest->name()}, {"os", guest->os()}});
    }
  }
}
void MeshHub::asked(const Json &m, const std::string &from) { // the host's side: a pairing for a device it vouches for
  if (!o_.autoJoin() || !text(m["req"], 64) || !text(m["for"], 128) || (m.has("name") && m["name"].kind() != Json::String) || !trusted(from)) return;
  const auto reply = [&](std::initializer_list<std::pair<std::string, Json>> more) {
    Json r{{"t", "mesh.intro.reply"}, {"req", m["req"]}, {"for", m["for"]}};
    for (const auto &[k, v] : more) r.set(k, v);
    if (const SessionPtr s = trusted(from)) s->send(r);
  };
  const auto no = [&](const char *why) { reply({{"ok", false}, {"error", why}}); };
  const std::string &who = m["for"].s();
  if (!server_ || !server_->port()) return no("not listening");
  if (who == from || who == o_.id) return no("bad device");
  if (server_->find(who)) return no("already connected");
  const int64_t now = loop_.now();
  if (const auto g = grants_.find(who); g != grants_.end() && now - g->second < kGap) return no("too soon");
  std::vector<std::string> l = o_.addresses();
  if (l.empty()) return no("no address");
  if (grants_.size() > kListed) grants_.clear();
  grants_[who] = now;
  const Json g = pairing_->grantFor(Json{{"id", who}, {"name", m["name"]}, {"os", m["os"]}});
  if (!g) return no("refused");
  Json a = Json::List{};
  for (size_t i = 0; i < l.size() && i < 8; i++) a.push(l[i]);
  reply({{"ok", true}, {"macId", o_.id}, {"macName", o_.name}, {"os", o_.os}, {"fp", fp_}, {"port", server_->port()}, {"addrs", a}, {"token", g["token"]}});
}
void MeshHub::replied(const Json &m, const std::string &from) { // we introduced them: on to the guest
  if (!validGrant(m)) return;
  const auto p = pending_.find(m["req"].s());
  if (p == pending_.end()) return;
  const Asked e = p->second;
  pending_.erase(p);
  if (e.host != from || loop_.now() - e.at > kPending) return;
  if (m["ok"].is(false)) return say("[autojoin] " + from + " would not join: " + (js::truthy(m["error"]) ? js::str(m["error"]) : "refused"));
  if (!o_.autoJoin() || !m["macId"].is(e.host)) return;
  const SessionPtr g = connected(e.guest);
  if (!g) return;
  Json o{{"t", "mesh.intro.grant"}};
  for (const char *k : {"req", "macId", "macName", "os", "fp", "port", "addrs", "token"}) if (m.has(k)) o.set(k, m[k]);
  g->send(o);
}
void MeshHub::granted(const Json &m, const std::string &from) { // we are the guest
  if (!o_.autoJoin() || !validGrant(m) || !trusted(from) || m["macId"].is(o_.id) || m["macId"].is(from)) return;
  const std::string r = links_->addGrant(m);
  if (!r.empty()) say("[autojoin] " + r + " " + (js::truthy(m["macName"]) ? js::str(m["macName"]) : m["macId"].s()) + " (introduced by " + from + ")");
}

} // namespace td
