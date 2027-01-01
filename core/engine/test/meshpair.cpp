// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/meshpairing.cpp in the made-up world of pairing.js: one op a line in, what came of it out.
#include "../meshpairing.h"
#include "../crypto.h"
#include <iostream>

using namespace td;

namespace {

struct World final : Clock, MeshPairServer {
  struct Timer { int id; int64_t at; std::function<void()> fn; };
  struct Waiting { Ctx c; Who who; Json welcome; };
  int64_t time = 1700000000000;
  int seq = 0, randoms = 0;
  std::vector<Timer> timers;
  std::map<int, Ctx> clients;
  std::vector<Waiting> waiting;
  bool one = false;
  std::vector<std::string> log;
  std::unique_ptr<MeshPairing> p;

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
  void authenticate(const Ctx &c, const Who &who, const Json &w) override { waiting.push_back({c, who, w}); }

  void start(const std::string &dir, const std::string &os) {
    p.reset();
    MeshPairing::Hooks h;
    h.change = [this] { say(Json::List{"change"}); };
    h.request = [this] { say(Json::List{"request"}); };
    h.isWired = [](const Json &v) { return v.is("cable"); };
    h.isQr = [](const Json &v) { return v.is("qr"); };
    h.consumeQr = [this] { say(Json::List{"consumeQr"}); };
    h.onePort = [this] { return one; };
    h.randomHex = [this](int n) { return sha256Hex(std::to_string(++randoms)).substr(0, size_t(n) * 2); };
    p = std::make_unique<MeshPairing>(*this, *this, MeshStore(Store(dir), os == "mac"), MeshPairing::Host{"HOST", "Höst", std::string(64, 'a'), os}, h);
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
    if (op == "open") {
      const auto x = std::make_shared<Client>();
      x->address = o["address"].s();
      w.clients[o["c"].i()] = x;
    } else if (op == "msg") w.p->message(c, o["m"]);
    else if (op == "closed") w.p->closed(c);
    else if (op == "respond") w.p->respond(bool(o["allow"]));
    else if (op == "forget") w.p->forget(o["id"].s());
    else if (op == "grant") w.say(Json::List{"grant", w.p->grantFor(o["who"])});
    else if (op == "set") w.one = bool(o["one"]);
    else if (op == "restart") w.waiting.clear(), w.start(dir, os);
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
        x.c->deviceId = x.who.deviceId, x.c->name = x.who.name, x.c->os = x.who.os, x.c->authed = true;
        w.say(Json::List{"in", w.number(x.c), x.who.deviceId, x.who.name, x.who.os, x.welcome, x.c->fxWanted, x.c->fx2Wanted, x.c->ilWanted, x.c->mesh});
      }
    }
    w.say(Json{{"list", w.p->list()}, {"pending", w.p->pendingView()}, {"timers", int(w.timers.size())}});
    std::string all;
    for (const auto &l : w.log) all += l + "\n";
    w.log.clear();
    std::cout << all << "." << std::endl;
  }
}
