// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// svclink.cpp, fullkvmhelper.cpp and unlockservice.cpp behind svc.js's words.
#include "../fullkvmhelper.h"
#include "../unlockservice.h"
#include "world.h"
using namespace td;

namespace {
World w;
Json facts;
int drawn;
std::string random(size_t n) { return std::string(n, char(++drawn)); }
struct Asked;
std::unique_ptr<Asked> helper;
std::unique_ptr<UnlockService> unlocks;
std::map<int, std::shared_ptr<UnlockService::Pam>> pams;
std::function<void()> connected;
std::function<void(const std::string &)> data, closed;

template <class F> F copied(const F &f) { return f; } // what it does may take the line away under it
struct Wire final : SvcLink::Wire {
  ~Wire() override { connected = nullptr, data = nullptr, closed = nullptr; }
  void write(const std::string &b) override {
    Json m;
    Json::parse(b, m), w.say({"wire", m});
  }
};
struct Asked final : FullKvmHelper {
  static Loop &loop() { static Loop l; return l; }
  Asked(std::unique_ptr<SvcLink> s, bool windows) : FullKvmHelper(loop(), {nullptr, nullptr, [](const std::string &s) { w.say({"log", s}); }}, std::move(s), windows, facts["where"].s()) {
    onReady.push_back([] { w.say({"ready"}); }), onExit.push_back([] { w.say({"exit"}); });
    onEvent.push_back([](const std::string &n, const Json &m) { w.say({"event", n, m}); });
  }
  bool ownRunning() const override { return facts["proc"].yes(); }
  bool own(const std::string &cmd, Json args) override {
    if (!ownRunning()) return false;
    args.set("cmd", cmd), w.say({"own", args});
    return true;
  }
  void ownRequest(const std::string &cmd, Json args, Reply done, int) override { w.ask("own " + cmd, args, std::move(done)); }
  void said(const std::string &name, const Json &m) { name == "ready" ? ready() : event(name, m); }
};
void makeHelper(const Json &v) {
  std::unique_ptr<SvcLink> s;
  if (!v["off"].yes()) {
    SvcLink::Hooks h;
    h.exists = [] { return facts["exists"].yes(); };
    h.open = [](auto c, auto d, auto x) { w.say({"connect"}), connected = c, data = d, closed = x; return std::make_unique<Wire>(); };
    if (v["windows"].yes()) h.key = [] { return facts["key"].s(); };
    h.random = random, h.log = [](const std::string &s) { w.say({"log", s}); };
    s = std::make_unique<SvcLink>(w.clock, h);
  }
  helper = std::make_unique<Asked>(std::move(s), v["windows"].yes());
}
void makeUnlocks() {
  UnlockService::Hooks h;
  h.owner = [] {
    const Json &o = facts["owner"];
    return UnlockService::Owner{o["kind"].is("user") ? UnlockService::Owner::User : o["kind"].is("greeter") ? UnlockService::Owner::Greeter : UnlockService::Owner::None, unsigned(o["uid"].i()), o["sid"].s()};
  };
  h.client = [](const Json &m) { return facts["client"].yes() && (w.say({"client", m}), true); };
  h.passwd = [](const std::string &key, auto done) {
    w.ask("passwd", key, [done](const std::string &, const Json &r) {
      UnlockService::Account a;
      for (const Json &x : r.list()) a.push_back(x.s());
      done(a);
    });
  };
  h.locked = [](const std::string &s, auto done) { w.ask("locked", s, [done](const std::string &, const Json &r) { done(r.yes()); }); };
  h.unlock = [](const std::string &s, auto done) { w.ask("unlock", s, [done](const std::string &, const Json &) { done(); }); };
  h.pam = [] { return false; };
  h.read = [](const std::string &n) { return facts["files"][n].s(); };
  h.files = [] {
    std::vector<std::string> o;
    for (const auto &[k, v] : facts["files"].map()) o.push_back(k);
    return std::sort(o.begin(), o.end()), o;
  };
  h.random = random, h.log = [](const std::string &s) { w.say({"log", s}); };
  unlocks = std::make_unique<UnlockService>(w.clock, h);
}
} // namespace

int main() {
  return questions([](const std::string &op, const Json &q) -> Json {
    w.log = Json::List{};
    const Json &v = q.at(1);
    const auto fresh = [&] { helper.reset(), pams.clear(), unlocks.reset(), w = World(), drawn = 0, facts = v["facts"]; };
    if (op == "helper") fresh(), makeHelper(v);
    else if (op == "unlock") fresh(), makeUnlocks();
    else if (op == "facts") for (const auto &[k, x] : v.map()) facts.set(k, x);
    else if (op == "connected" && connected) copied(connected)();
    else if (op == "data" && data) copied(data)(v.s());
    else if (op == "closed" && closed) copied(closed)(v.s());
    else if (op == "own") helper->said(v.s(), q.at(2));
    else if (op == "send") w.say({"sent", helper->send(v.s(), q.at(2))});
    else if (op == "request") helper->request(v.s(), q.at(2), [](const std::string &why, const Json &r) { w.say({"answered", why, why.empty() ? r : Json()}); });
    else if (op == "log") helper->serviceLog(v.s(), 0, 5, [](const std::string &why, const Json &r) { w.say({"answered", why, why.empty() ? r : Json()}); });
    else if (op == "took") unlocks->took(v, [](const Json &r) { w.say({"reply", r}); });
    else if (op == "gone") unlocks->clientGone();
    else if (op == "pam") pams[v.i()] = unlocks->asked(q.at(2).s(), {[k = v.i()](const Json &m) { w.say({"pam", k, m}); }, [k = v.i()] { w.say({"pam end", k}); }});
    else if (op == "left") unlocks->left(pams[v.i()]);
    else if (op == "answer") w.answer(q);
    else if (op == "tick") w.clock.forward(v.i());
    return Json::List{w.log, helper ? Json(Json::List{helper->running(), helper->viaService()}) : Json()};
  });
}
