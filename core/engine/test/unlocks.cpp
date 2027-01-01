// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// unlockkeys.cpp, unlockhost.cpp, unlockclient.cpp, proximitylock.cpp and locksync.cpp behind unlocks.js's words.
#include "../js.h"
#include "../locksync.h"
#include "../proximitylock.h"
#include "../unlockclient.h"
#include "../unlockhost.h"
#include "world.h"
using namespace td;

namespace {
World w;
Json none() { return Json{std::initializer_list<std::pair<std::string, Json>>{}}; }
int drawn;
std::string random(size_t n) { return std::string(n, char(++drawn)); }
Json facts, settings;
std::string relay(const std::string &a) { return facts["relay"][a].yes() ? a : ""; }

std::unique_ptr<UnlockHost> host;
std::unique_ptr<UnlockClient> client;
std::unique_ptr<ProximityGuard> guard;
std::unique_ptr<LockSync> together;
std::function<void()> cancel, shown;
std::function<void(const std::string &)> line;
std::function<void()> gone;

bool here(const std::string &id) {
  for (const Json &p : facts["peers"].list()) if (p["id"].is(id)) return true;
  return false;
}
bool isPhone(const Json &p) { return p["os"].is("android") || p["os"].is("ios"); }
void ask(const std::string &what, Json args, UnlockHost::Done done) { w.ask(what, std::move(args), [done](const std::string &why, const Json &) { done(why); }); }
bool send(const std::string &id, const Json &m) { return here(id) && (w.say({"send", id, m}), true); }

void makeHost(const Json &v) {
  UnlockHost::Hooks h;
  h.peers = [] {
    std::vector<UnlockHost::Peer> o;
    for (const Json &p : facts["peers"].list()) o.push_back({p["id"].s(), p["name"].s(), p["os"].s(), p["address"].s(), isPhone(p), p["transport"].is("ble")});
    return o;
  };
  h.send = send, h.name = [] { return "desk"; };
  h.on = [] { return facts["on"].yes(); }, h.asks = [] { return facts["asks"].yes(); }, h.phones = [] { return facts["phones"].yes(); }, h.computers = [] { return facts["computers"].yes(); };
  if (v["may"].yes()) h.may = [](const std::string &id, const char *) { return facts["may"][id].yes(); };
  h.several = v["several"].yes(), h.wrap = v["wrap"].yes();
  h.connected = [] { return facts["service"].yes(); };
  h.tell = [](const std::string &cmd, Json m) { w.say({"tell", cmd, m}); };
  h.ask = [](const std::string &cmd, Json m, int ms, auto done) { m.set("ms", ms), w.ask(cmd, m, done); };
  if (v["enroll"].yes()) h.enroll = [](const Json &k, UnlockHost::Done d) { ask("enroll", k, d); };
  h.remove = [](const std::string &k, UnlockHost::Done d) { ask("remove", k, d); };
  h.user = [] { return facts["user"].s(); }, h.relay = [](const std::string &a) { return !relay(a).empty(); }, h.random = random;
  h.push = [] { w.say({"push"}); }, h.log = [](const std::string &s) { w.say({"log", s}); };
  host = std::make_unique<UnlockHost>(w.clock, h);
}
void makeClient(const Json &v) {
  UnlockClient::Signer s;
  if (v["real"].yes()) { // through a helper: which commands, and what's made of the answers
    struct Asked final : Helper {
      static Loop &loop() { static Loop l; return l; }
      Asked() : Helper(loop(), {}) {}
      void request(const std::string &cmd, Json args, Reply done, int ms) override { args.set("ms", ms), w.ask(cmd, args, std::move(done)); }
    };
    static Asked helper;
    s = v["mac"].yes() ? UnlockClient::mac(helper) : UnlockClient::hello(helper);
  } else {
    s.kind = v["mac"].yes() ? "mac" : "hello";
    s.can = [](auto d) { w.ask("can", Json(), [d](const std::string &why, const Json &r) { d(why.empty() && js::truthy(r)); }); };
    s.create = [](const std::string &k, auto d) { w.ask("create", k, [d](const std::string &why, const Json &r) { d(why, r.s()); }); };
    s.wrap = [](const std::string &k, const std::string &x, auto d) { w.ask("wrap", Json::List{k, x}, [d](const std::string &why, const Json &r) { d(why, r.s()); }); };
    s.sign = [](const std::string &k, const std::string &data, const std::string &reason, const std::string &wrapped, auto d) { w.ask("sign", Json::List{k, js::base64(data), reason, wrapped}, d); };
    s.remove = [](const std::string &k, auto d) { w.ask("remove", k, [d](const std::string &, const Json &) { d(); }); };
  }
  UnlockClient::Hooks h;
  h.several = v["several"].yes();
  h.computers = [] {
    std::vector<std::string> o;
    for (const Json &p : facts["peers"].list()) if (!isPhone(p)) o.push_back(p["id"].s());
    return o;
  };
  h.send = [several = h.several](const std::string &id, const Json &m) {
    for (const Json &p : facts["peers"].list()) if (p["id"].is(id) && (several || !isPhone(p))) return send(id, m);
    return false;
  };
  h.name = [](const std::string &id) { return id.empty() ? "me" : facts["names"][id].s(); };
  h.settings = []() -> const Json & { return settings; };
  h.put = [](const Json &u) { settings.set("unlocker", u); };
  h.save = [] { w.say({"saved", settings["unlocker"]}); }, h.push = [] { w.say({"push"}); }, h.random = random;
  client = std::make_unique<UnlockClient>(w.clock, s, h);
}
ProximityLock::Phone phone(const Json &p) {
  static std::map<int, std::shared_ptr<int>> made;
  auto &s = made[p["n"].i()];
  if (!s) s = std::make_shared<int>(p["n"].i());
  return {p["deviceId"].s(), p["os"].s(), p["address"].s(), p["transport"].is("ble"), p["authed"].yes(), s};
}
void makeGuard(const Json &v) {
  ProximityGuard::Hooks h;
  h.settings = []() -> const Json & { return settings; };
  h.clients = [] {
    std::vector<ProximityLock::Phone> o;
    for (const Json &p : facts["clients"].list()) o.push_back(phone(p));
    return o;
  };
  h.several = v["several"].yes();
  h.paired = [](const ProximityLock::Phone &p) { return facts["paired"][p.id].is(p.os); };
  h.occupied = [](const ProximityLock::Phone &) { return facts["occupied"].yes(); };
  h.replacing = [](const ProximityLock::Phone &p) { return facts["replacing"].is(p.id); };
  h.canLock = [] { return facts["can"].yes(); }, h.lockedNow = [] { return facts["locked"].yes(); };
  h.console = [] { return ProximityGuard::macUnlocked(facts["ioreg"].s()); };
  h.session = [](auto reset, auto change) {
    LinuxSession::Hooks s;
    s.reset = reset, s.change = change;
    s.call = [](const std::vector<std::string> &a, std::string &out) {
      std::string all;
      for (const auto &x : a) all += (all.empty() ? "" : " ") + x;
      w.say({"gdbus", all});
      const Json &r = facts[a[7] == "org.freedesktop.login1.Manager.GetSession" ? "session" : "state"];
      return out = r.s(), r.kind() == Json::String;
    };
    s.monitor = [](const std::vector<std::string> &a, auto l, auto g) {
      std::string all;
      for (const auto &x : a) all += " " + x;
      w.say({"monitor", all});
      line = l, gone = g;
      return std::shared_ptr<void>(static_cast<void *>(&line), [](void *) { w.say({"let go"}), line = nullptr, gone = nullptr; });
    };
    return LinuxSession::watch(s);
  };
  h.show = [](int seconds, bool away, auto c, auto r) { w.say({"show", seconds, away}), cancel = c, shown = r; };
  h.update = [](int n) { w.say({"update", n}); }, h.hide = [] { w.say({"hide"}); };
  h.lock = [](auto done) { w.ask("lock", Json(), [done](const std::string &why, const Json &) { done(why); }); };
  h.released = [](const ProximityLock::Phone &p) { return facts["released"][std::to_string(*std::static_pointer_cast<const int>(p.session))].yes(); };
  h.change = [] { w.say({"changed"}); }, h.log = [](const std::string &s) { w.say({"log", s}); };
  guard = std::make_unique<ProximityGuard>(w.clock, v["os"].is("mac") ? ProximityGuard::Mac : v["os"].is("win") ? ProximityGuard::Windows : ProximityGuard::Linux, h);
}
void makeTogether(const Json &v) {
  LockSync::Hooks h;
  h.enabled = [] { return facts["on"].yes(); };
  h.send = [](const Json &m) { w.say({"send", m}); }, h.log = [](const std::string &s) { w.say({"log", s}); };
  h.lock = [](auto done) { w.ask("lock", Json(), [done](const std::string &why, const Json &) { done(why); }); };
  if (v["linux"].yes()) h.watch = [](const std::vector<std::string> &c, auto l) {
    Json::List all;
    for (const auto &x : c) all.push_back(x);
    w.say({"watch", all}), line = l;
    return std::make_shared<int>();
  };
  together = std::make_unique<LockSync>(w.clock, h);
  together->start(v["session"].s());
}

Json key(const unlock::Key &k) { return Json{{"id", k.id}, {"name", k.name}, {"kind", k.kind}, {"pub", k.pub}, {"added", k.added}}; }
} // namespace

int main() {
  return questions([](const std::string &op, const Json &q) -> Json {
    w.log = Json::List{};
    const Json &v = q.at(1);
    if (op == "normal") return Json::List{unlock::normalKey(v.s()), unlock::fingerprint(v.s())};
    if (op == "verify") return unlock::verify(v.s(), q.at(2).s(), q.at(3).s(), q.at(4).s());
    if (op == "local") return unlock::local(v.s(), [&](const std::string &a) { return q.at(2).is(a); });
    if (op == "account") return Json::List{unlock::account(v.s()), unlock::keyId(v.s())};
    if (op == "path") return LockSync::path(v.s());
    if (op == "parse") {
      Json o = Json::List{};
      for (const auto &k : unlock::parse(v.s())) o.push(key(k));
      return o;
    }
    const auto fresh = [&] { host.reset(), client.reset(), guard.reset(), together.reset(), cancel = shown = nullptr, line = nullptr, gone = nullptr, w = World(), drawn = 0, facts = v["facts"], settings = v["settings"]; };
    if (op == "host") fresh(), makeHost(v);
    else if (op == "client") fresh(), makeClient(v);
    else if (op == "guard") fresh(), makeGuard(v);
    else if (op == "together") fresh(), makeTogether(v);
    else if (op == "facts") for (const auto &[k, x] : v.map()) facts.set(k, x);
    else if (op == "settings") settings.set("app", v), guard->apply();
    else if (op == "welcome") host ? host->welcome(v.s()) : client->welcome(v.s());
    else if (op == "closed") host ? host->closed(v.s()) : client->closed(v.s());
    else if (op == "said") host ? host->took(q.at(2)["t"].s(), q.at(2), v.s()) : client->took(q.at(2)["t"].s(), q.at(2), v.s());
    else if (op == "service") host->service(v.s(), q.at(2));
    else if (op == "refresh") host->refresh();
    else if (op == "changed") host->changed();
    else if (op == "add") host->add(v.s(), q.at(2).s(), [](const std::string &why, const Json &s) { w.say({"added", why, s}); });
    else if (op == "drop") host->drop(v.s(), [](const Json &s) { w.say({"dropped", s}); });
    else if (op == "on") client->setOn(v.yes());
    else if (op == "want") client->want(v.s());
    else if (op == "wantAll") {
      std::vector<std::string> l;
      for (const Json &x : v.list()) l.push_back(x.s());
      client->wantAll(l);
    } else if (op == "look") client->look();
    else if (op == "came") guard->client(phone(v));
    else if (op == "went") guard->closed(phone(v), q.at(2).yes());
    else if (op == "forget") guard->forget(v.s());
    else if (op == "power") guard->power(v.s());
    else if (op == "away") guard->movedAway(phone(v));
    else if (op == "back") guard->cameBack(v.s());
    else if (op == "cancel") guard->cancel();
    else if (op == "radio") v.yes() ? guard->bluetoothOff() : guard->wifiDown();
    else if (op == "no" && cancel) cancel();
    else if (op == "shown" && shown) shown();
    else if (op == "line" && line) line(v.s());
    else if (op == "gone" && gone) gone();
    else if (op == "locked") together->locked(v.c());
    else if (op == "lock.now") together->took(v.s());
    else if (op == "answer") w.answer(q);
    else if (op == "tick") w.clock.forward(v.i());
    return Json::List{w.log, host ? host->state() : client ? client->state() : guard && !q.at(0).is("no state") ? Json(guard->supported()) : Json(), client ? settings["unlocker"] : none()};
  });
}
