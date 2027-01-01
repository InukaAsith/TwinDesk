// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appdebug.h"
#include "js.h"
#include "crypto.h"

namespace td {

namespace {
constexpr int kPort = 47800;
Json ago(int64_t now, int64_t at) { return at ? Json(now - at) : Json(); }
template <class S> Json socket(const std::shared_ptr<S> &s, int64_t now, int64_t rx, int64_t tx) {
  if (!s) return {};
  Json q;
  if (s->quiet.since) q = Json{{"since", ago(now, s->quiet.since)}, {"probe", s->quiet.probe != 0}, {"peerIdle", s->quiet.peer}};
  return Json{{"transport", s->ble ? "ble" : "ip"}, {"address", s->address}, {"rxAgo", ago(now, rx)}, {"txAgo", ago(now, tx)}, {"pingAgo", ago(now, s->lastPing)}, {"queued", s->ws ? int64_t(s->ws->buffered()) : 0}, {"open", s->ws && s->ws->open()}, {"quiet", q}};
}
[[maybe_unused]] bool wayland() {
  const char *t = getenv("XDG_SESSION_TYPE"), *w = getenv("WAYLAND_DISPLAY");
  return (t && std::string(t) == "wayland") || (w && *w);
}
} // namespace

AppDebug::AppDebug(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {
  const auto away = [&d = h_.disk](std::function<std::function<void()>()> job) { d.run(std::move(job)); };
  MeshHub &hub = h_.mesh.hub();

  DebugLocal::System s;
#ifdef _WIN32
  s.platform = "win32", s.scripts = p_.app / ".." / "windows" / "scripts";
#elif defined(__APPLE__)
  s.platform = "darwin";
#else
  s.platform = "linux", s.wayland = wayland();
#endif
  s.version = h_.version, s.exe = h_.exe, s.data = p_.data, s.name = h_.name, s.edition = [full = h_.fullKvm != nullptr] { return full ? "fullkvm" : "standard"; };
  if (AppFullKvm *const k = h_.fullKvm) {
    s.serviceFiles = [k](auto done) { k->logs(std::move(done)); };
    s.serviceRead = [k](const std::string &file, double from, double len, DebugDone done) {
      if (file.rfind("service", 0) != 0) return done({Json(), "", "no such log"});
      k->log(file, from, len, std::move(done));
    };
    s.fullkvm = [k](auto done) { k->state([done](const Json &v) { done(v, ""); }); };
  }
  s.peers = [&hub] {
    std::vector<DebugLocal::Peer> l;
    const Json all = hub.peers(true);
    for (const Json &p : all.list()) {
      const LinkPtr x = hub.links().get(p["id"].s());
      l.push_back({p["id"].s(), p["name"].s(), p["address"].s(), x ? x->pairing()["port"].i(kPort) : kPort});
    }
    return l;
  };
  s.saveVerbose = [this](const Json &v) {
    Json d = h_.mesh.debug();
    d.set("verbose", v), h_.mesh.setDebug(d), p_.push();
  };
  s.updates = [this] { return p_.settings()["updates"]; };
  s.relaunch = h_.relaunch, s.away = away;
  s.updateKind = [this](std::function<void(std::string)> done) {
    SelfUpdate *const u = h_.updater();
    if (!u) return done("");
    u->check([this, done = std::move(done)] { SelfUpdate *const x = h_.updater(); done(x ? x->kind() : ""); });
  };
  s.updateFits = [this](const std::string &file) { SelfUpdate *const u = h_.updater(); return u && u->fits(Json{{"name", file}}); };
  s.install = [this](const std::string &file, int quitMs, std::function<void(std::string)> done) {
    SelfUpdate *const u = h_.updater();
    if (!u) return done("this copy of TwinDesk can’t update itself (as it was installed)");
    u->quitAfter(quitMs), u->install(file, "", std::move(done));
  };
  s.shot = [this](int display, DebugDone done) { // the shell's, of each display
    p_.window.call("shots", Json{{"off", false}}, [this, display, done = std::move(done), alive = std::weak_ptr<bool>(alive_)](const Json &l) {
      if (alive.expired()) return;
      const int all = int(l.list().size()), n = std::max(0, std::min(all - 1, display));
      if (!all) return done(DebugAnswer{Json(), "", "no screen"});
      Json names = Json::List{};
      for (int k = 1; k <= all; k++) names.push(all == 1 ? "Entire screen" : "Screen " + std::to_string(k));
      const Json about{{"display", n}, {"displays", all}, {"width", l.at(size_t(n))["w"]}, {"height", l.at(size_t(n))["h"]}, {"names", names}};
      p_.window.call("image", Json{{"shot", n + 1}, {"ops", Json::List{}}, {"out", "png"}}, [this, about, done, alive](const Json &png) {
        if (alive.expired()) return;
        p_.window.send("shots", Json{{"off", true}});
        png.s().empty() ? done(DebugAnswer{Json(), "", "an empty picture"}) : done(DebugAnswer{about, js::unbase64(png.s()), ""});
      });
    });
  };
  local_ = std::make_unique<DebugLocal>(p_.loop, h_.log, std::move(s));
  local_->part("device", [this, &hub] { return Json{{"id", h_.id}, {"name", h_.name()}, {"version", h_.version}, {"selected", hub.selectedId().empty() ? Json() : Json(hub.selectedId())}}; });
  local_->part("sessions", [this] { return sessions(); });
  local_->part("peers", [&hub] { return hub.peers(true); });
  local_->part("quiet", [this] { return h_.quiet.state(); });
  local_->part("kvm", h_.kvm);
  if (AppFullKvm *const k = h_.fullKvm) local_->part("fullkvm", DebugLocal::Part([k](const std::function<void(Json)> &done) { k->state(done); }));

  DebugDesk::Hooks d;
  d.mesh.send = p_.to;
  d.mesh.route = [this](const std::string &id) { return route(id); };
  d.mesh.ble = [&hub](const std::string &id) { const auto x = hub.find(id); return x && x->ble(); };
  d.mesh.queued = [this](const std::string &id) { return double(h_.mesh.buffered(id)); };
  d.mesh.hold = [this](const std::string &k, bool on) { h_.quiet.hold(k, on); };
  d.mesh.log = p_.log, d.mesh.chance = [] { return randomHex(2); };
  d.settings = [this] { return h_.mesh.debug(); };
  d.peers = [&hub] { return hub.peers(true).list(); };
  d.called = [&hub](const std::string &id) { const auto x = hub.find(id); return x ? x->name() : ""; };
  d.changed = p_.push;
  d.verbose = [this] { return h_.log.verbose(); };
  d.diags = [this] { return Json(local_->names()); };
  d.away = away;
  desk_ = std::make_unique<DebugDesk>(p_.loop, h_.id, h_.log.dir(), *local_, phones(), std::move(d));

  // Switched on before a restart, the verbose log goes on until its time is up.
  const Json v = h_.mesh.debug()["verbose"];
  std::vector<std::string> tags;
  for (const Json &t : v["tags"].list()) tags.push_back(t.s());
  if (!tags.empty() && v["until"].num() > double(p_.loop.now())) h_.log.verbose(tags, v["until"].num());

  PeerLogs::Hooks l;
  l.send = [this](const std::string &id, const Json &m) { p_.to(id, m); };
  l.connected = [&hub] { return hub.connectedIds(); };
  l.name = [&hub](const std::string &id) { const auto x = hub.find(id); return x ? x->name() : id; };
  l.share = [this] { return h_.mesh.mesh()["shareLogs"].yes(); };
  l.collect = [this] { return h_.mesh.mesh()["collectLogs"].yes(); };
  l.away = away, l.log = p_.log;
  logs_ = std::make_unique<PeerLogs>(p_.loop, h_.log.dir(), std::move(l));
}
AppDebug::~AppDebug() { alive_.reset(), logs_.reset(), desk_.reset(), shots_.clear(), local_.reset(); }

// The connected device to ask through: itself, or one that's linked to it.
std::string AppDebug::route(const std::string &id) const {
  const MeshHub &hub = h_.mesh.hub();
  if (hub.connected(id)) return id;
  for (const std::string &v : hub.connectedIds()) if (hub.linked(v, id)) return v;
  return "";
}

std::optional<PhoneDebug::Hooks> AppDebug::phones() {
  PhoneDebug::Hooks o;
  o.phone = [this](const std::string &id) -> std::optional<PhoneDebug::Phone> {
    AppAndroid *a = h_.phone(id);
    if (!a) return {};
    const Json v = a->told();
    return PhoneDebug::Phone{h_.mesh.hub().find(id)->name(), a->ready(), v["info"], v["bridge"]};
  };
  o.session = [this](const std::string &id) {
    const auto x = h_.mesh.hub().find(id);
    return x ? Json{{"connected", x->connected()}, {"transport", x->ble() ? "ble" : "ip"}, {"rtt", x->rtt() >= 0 ? Json(x->rtt()) : Json()}} : Json();
  };
  o.send = p_.to, o.self = h_.name;
  o.screen = [this](const std::string &serial, std::function<void(std::string, std::string)> done) {
    for (const auto &p : h_.mesh.ids()) if (AppAndroid *a = h_.phone(p); a && a->ready() == serial) {
      const int n = ++shot_;
      Program::Options how;
      how.ms = 15000, how.most = 32 * 1024 * 1024;
      shots_[n] = a->screenshot(how, [this, n, done = std::move(done)](const Program::Result &r) {
        const auto was = std::move(shots_[n]);
        shots_.erase(n);
        r.code ? done("", r.err.empty() ? "it failed" : r.err) : done(r.out, "");
      });
      return;
    }
    done("", "it's gone");
  };
  return o;
}

// What tells at a glance why a link failed.
Json AppDebug::sessions() const {
  const int64_t now = p_.loop.now();
  Json::List o;
  for (const MeshHub::SessionPtr &s : h_.mesh.hub().sessions()) {
    const bool host = s->hosting();
    Json x{{"id", s->id}, {"name", s->name()}, {"os", s->os()}, {"role", host ? "host" : "guest"}, {"connected", s->connected()}, {"state", host ? "connected" : s->link() ? s->link()->status().state : "not_paired"}, {"rtt", s->rtt() >= 0 ? Json(s->rtt()) : Json()},
           {"message", !host && s->link() ? s->link()->status().message : ""}, {"transport", s->ble() ? "ble" : "ip"}, {"rxAgo", ago(now, s->lastRx())}, {"queued", int64_t(s->buffered())}, {"hosting", host}};
    if (host) {
      const auto &c = s->ctx();
      x.set("socket", socket(c->ws, now, c->lastRx, c->lastTx)), x.set("alt", c->alt ? socket(c->alt, now, c->alt->lastRx, c->alt->lastTx) : Json());
      x.set("txAgo", ago(now, c->lastTx)), x.set("busy", h_.mesh.server().busy(s->id));
    } else if (s->link()) {
      const LinkSockPtr w = s->link()->socket();
      x.set("socket", w ? socket(w, now, w->lastRx, w->lastTx) : Json()), x.set("txAgo", w ? ago(now, w->lastTx) : Json());
    }
    x.set("lane", h_.lane(s->id));
    if (const auto u = unknown_.find(s->id); u != unknown_.end() && !u->second.empty()) {
      Json l = Json::List{};
      for (const std::string &t : u->second) l.push(t);
      x.set("ignoredTypes", l);
    }
    o.push_back(std::move(x));
  }
  return o;
}

bool AppDebug::message(const Json &m, const std::string &from) {
  const std::string &t = m["t"].s();
  if (!t.rfind("dbg.", 0) || t == "phone.dbg.res") return desk_->message(m, from), true;
  return !t.rfind("log.", 0) && (logs_->message(m, from), true);
}
void AppDebug::bus(const std::string &id, const Json &m) {
  if (!h_.log.verboseOn("bus")) return;
  const std::string &t = m["t"].s();
  int64_t &at = said_[id + t];
  if (at && p_.loop.now() - at < 10000) return;
  at = p_.loop.now();
  const auto s = h_.mesh.hub().find(id);
  h_.log.more("bus", (s ? s->name() : id) + ": " + t + " (" + std::to_string(m.text().size()) + " bytes)");
}

bool AppDebug::waits(const std::string &name, const Json &args, const std::function<void(const Json &)> &answer) {
  if (name != "debugAsk") return false;
  const Json &to = args.at(0), &op = args.at(1), &a = args.at(2);
  const Json none{std::initializer_list<std::pair<std::string, Json>>{}};
  if (to.kind() != Json::String || op.kind() != Json::String) return answer(Json{{"ok", false}, {"error", "off"}}), true;
  return desk_->ask(to.s(), op.s(), a.kind() == Json::Object && !a.has("$u") ? a : none, answer), true;
}
bool AppDebug::call(const std::string &name, const Json &a) {
  if (name == "setDebug") {
    if (a.kind() == Json::Object) h_.mesh.setDebug(desk_->next(a)), p_.push();
  } else if (name == "debugShow") { // only what Debug kept, in the log folder
    const auto file = std::filesystem::u8path(a.s()).lexically_normal(), in = file.lexically_relative(h_.log.dir().lexically_normal());
    if (!a.s().empty() && file.is_absolute() && !in.empty() && in != "." && *in.begin() != "..") h_.reveal(file.u8string());
  } else return false;
  return true;
}

} // namespace td
