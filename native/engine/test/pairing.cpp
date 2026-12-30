// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/pairing.cpp in the made-up world of pairing.js: one op a line in, what came of it out.
#include "../pairing.h"
#include "../crypto.h"
#include <iostream>

using namespace td;

namespace {

struct World final : Clock, PairServer {
  struct Timer { int id; int64_t at; std::function<void()> fn; };
  struct Waiting { Ctx c; Who who; Json welcome; std::function<Refusal()> gate; };
  int64_t time = 1700000000000;
  int seq = 0, randoms = 0;
  std::vector<Timer> timers;
  std::map<int, Ctx> clients;
  std::vector<Waiting> waiting;
  bool busy = false, keep = false, one = false;
  std::vector<std::string> log;
  std::unique_ptr<Pairing> p;

  void say(Json m) { log.push_back(m.text()); }
  int number(const Ctx &c) const {
    for (const auto &x : clients) if (x.second == c) return x.first;
    return -1;
  }
  int64_t now() override { return time; }
  int after(int ms, std::function<void()> fn) override { return timers.push_back({++seq, time + ms, std::move(fn)}), seq; }
  void cancel(int id) override { timers.erase(std::remove_if(timers.begin(), timers.end(), [&](const Timer &t) { return t.id == id; }), timers.end()); }
  void send(const Ctx &c, const Json &m) override { say(Json::List{"send", number(c), m}); }
  void fail(const Ctx &c, const std::string &code, const std::string &m) override { say(Json::List{"fail", number(c), code, m}); }
  void close(const Ctx &c) override { say(Json::List{"close", number(c)}); }
  void closeDevice(const std::string &id, const std::string &code, const std::string &m) override { say(Json::List{"closeDevice", id, code, m}); }
  void authenticate(const Ctx &c, const Who &who, const Json &w, std::function<Refusal()> gate) override { waiting.push_back({c, who, w, std::move(gate)}); }
  void endPhoneGrace() override { say(Json::List{"endPhoneGrace"}), graceId.clear(); }
  bool phoneHolds() override { return (current && current->authed && (current->os == "android" || current->os == "ios")) || (!graceId.empty() && time < graceUntil); }

  void start(const std::string &dir, const std::string &os) {
    p.reset();
    Pairing::Hooks h;
    h.change = [this] { say(Json::List{"change"}); };
    h.request = [this] { say(Json::List{"request"}); };
    h.busy = [this] { return busy; };
    h.yieldTo = [this] { say(Json::List{"yieldTo"}), busy = false; };
    h.keep = [this] { return keep; };
    h.isWired = [](const Json &v) { return v.is("cable"); };
    h.isQr = [](const Json &v) { return v.is("qr"); };
    h.consumeQr = [this] { say(Json::List{"consumeQr"}); };
    h.onePort = [this] { return one; };
    h.randomHex = [this](int n) { return sha256Hex(std::to_string(++randoms)).substr(0, size_t(n) * 2); };
    p = std::make_unique<Pairing>(*this, *this, Store(dir), Pairing::Host{"HOST", "Höst", std::string(64, 'a'), os, os == "win" ? "PC" : os == "mac" ? "Mac" : "computer"}, h);
  }
};

} // namespace

int main(int, char **argv) {
  World w;
  const std::string dir = argv[1], os = argv[2];
  w.start(dir, os);
  std::string line;
  while (std::getline(std::cin, line)) {
    Json o;
    if (!Json::parse(line, o)) return 2;
    const std::string &op = o["op"].s();
    const Ctx c = w.clients.count(o["c"].i()) ? w.clients[o["c"].i()] : nullptr;
    if (op == "open") w.clients[o["c"].i()] = std::make_shared<Client>(Client{o["address"].s(), "", "", "", false, false, {}, false, nullptr, false, false, false, {}});
    else if (op == "msg") w.p->message(c, o["m"]);
    else if (op == "closed") {
      if (w.current == c) w.current = nullptr;
      w.p->closed(c);
    } else if (op == "respond") w.p->respond(bool(o["allow"]));
    else if (op == "forget") w.p->forget(o["id"].s());
    else if (op == "clearReturn") w.say(w.p->clearReturn(o["id"].s()));
    else if (op == "expect") w.p->expect(o["id"].s());
    else if (op == "set") w.busy = bool(o["busy"]), w.keep = bool(o["keep"]), w.one = bool(o["one"]);
    else if (op == "grace") w.graceId = o["id"].s(), w.graceUntil = w.time + int64_t(o["ms"].num());
    else if (op == "restart") w.waiting.clear(), w.current = nullptr, w.start(dir, os);
    else if (op == "tick") {
      w.time += int64_t(o["ms"].num());
      for (bool any = true; any;) {
        any = false;
        for (const auto &t : w.timers) if (t.at <= w.time) {
          const auto fn = t.fn;
          w.cancel(t.id);
          fn();
          any = true;
          break;
        }
      }
    } else if (op == "commit") {
      const auto l = std::move(w.waiting);
      w.waiting.clear();
      for (const auto &x : l) {
        const Refusal r = x.gate ? x.gate() : Refusal{};
        if (!r.ok) { w.fail(x.c, r.code, r.message); continue; }
        if (w.current && w.current != x.c) w.current->authed = false;
        x.c->deviceId = x.who.deviceId, x.c->name = x.who.name, x.c->os = x.who.os, x.c->authed = true;
        w.current = x.c;
        w.say(Json::List{"in", w.number(x.c), x.who.deviceId, x.who.name, x.who.os, x.welcome, x.c->fxWanted, x.c->fx2Wanted, x.c->fxPlainWanted, x.c->ilWanted, x.c->automaticReturn, x.c->canRevokeReturn(), x.c->returnBase.lock() ? w.number(x.c->returnBase.lock()) : -1});
        w.p->rememberReturn(x.c);
      }
    }
    w.say(Json{{"list", w.p->list()}, {"pending", w.p->pendingView()}, {"back", w.p->returnPhone()}, {"timers", int(w.timers.size())}});
    std::string all;
    for (const auto &l : w.log) all += l + "\n";
    w.log.clear();
    std::cout << all << "." << std::endl;
  }
}
