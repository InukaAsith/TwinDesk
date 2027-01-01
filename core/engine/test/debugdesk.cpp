// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// debugdesk in the made-up world of debugdesk.js: an op a line in, what was sent, said and answered out.
#include "../crypto.h"
#include "../debugdesk.h"
#include "../jstext.h"
#include <iostream>

using namespace td;

namespace {

struct World final : Clock, DebugTools {
  struct Timer { int64_t at; int id; std::function<void()> fn; };
  int64_t time = 0;
  int next = 0;
  std::vector<Timer> timers;
  Json said = Json::List{}, env;
  std::vector<std::string> phoneAsks, jobs;
  std::unique_ptr<DebugDesk> desk;

  int64_t now() override { return time; }
  int after(int ms, std::function<void()> fn) override { return timers.push_back({time + ms, ++next, std::move(fn)}), next; }
  void cancel(int id) override { timers.erase(std::remove_if(timers.begin(), timers.end(), [&](const Timer &t) { return t.id == id; }), timers.end()); }
  void pass(int ms) {
    for (const int64_t end = time + ms;;) {
      const auto t = std::min_element(timers.begin(), timers.end(), [](const Timer &a, const Timer &b) { return a.at != b.at ? a.at < b.at : a.id < b.id; });
      if (t == timers.end() || t->at > end) return void(time = end);
      time = t->at;
      const auto fn = std::move(t->fn);
      timers.erase(t);
      fn();
    }
  }
  static std::string made(const Json &m) {
    std::string b;
    while (double(b.size()) < m["n"].num()) b += m["of"].s();
    return b.substr(0, size_t(m["n"].num()));
  }
  static std::string hash(const std::string &b) { return std::to_string(b.size()) + ":" + sha256Hex(b).substr(0, 12); }
  Json brief(Json m) {
    if (m["t"].is("phone.dbg")) phoneAsks.push_back(m["req"].s()), m.set("req", "#" + std::to_string(phoneAsks.size() - 1));
    if (m["bin"].kind() == Json::String) m.set("bin", hash(js::unbase64(m["bin"].s())));
    return m;
  }
  void hello(DebugDone done) override { done({Json{{"name", "me"}, {"os", "linux"}, {"version", "9"}, {"uptime", 5}}, "", ""}); }
  void files(std::function<void(std::vector<DebugFile>, std::string)> done) override { done({{"TwinDesk.log", env["log"]["n"].num()}}, ""); }
  void read(const std::string &, double from, double len, DebugDone done) override { done({{}, made(env["log"]).substr(size_t(from), size_t(len)), ""}); }
  void act(const std::string &op, const Json &, std::string, DebugDone done) override { done(op == "shot" ? DebugAnswer{Json{{"did", op}}, made(env["shot"]), ""} : op == "diag" ? DebugAnswer{{}, "", "it broke"} : DebugAnswer{Json{{"did", op}}, "", ""}); }

  void begin(const Json &m) {
    desk.reset(), timers.clear(), phoneAsks.clear(), jobs.clear();
    const auto peer = [this](const std::string &id) -> Json { for (const auto &p : env["peers"].list()) if (p["id"].is(id)) return p; return {}; };
    PhoneDebug::Hooks p;
    p.phone = [this](const std::string &id) -> std::optional<PhoneDebug::Phone> {
      for (const auto &x : env["phones"].list()) if (x["id"].is(id)) return PhoneDebug::Phone{x["name"].s(), x["serial"].s(), x["info"], x["bridge"]};
      return {};
    };
    p.session = [this, peer](const std::string &id) { return env["phoneSession"].yes() && !id.empty() ? Json{{"connected", peer(id)["up"].yes()}, {"transport", "ip"}, {"rtt", 4}} : Json(); };
    p.send = [this](const std::string &id, const Json &x) { said.push(Json::List{id, brief(x)}); return !env["deaf"].yes(); };
    p.self = [] { return "me"; };
    p.screen = [this](const std::string &serial, const std::function<void(std::string, std::string)> &done) { serial == "good" ? done("\x89PNG" + made(env["shot"]), "") : done("", "x"); };
    DebugDesk::Hooks h;
    h.mesh.send = [this](const std::string &id, const Json &x) { said.push(Json::List{id, brief(x)}); return !env["deaf"].yes(); };
    h.mesh.route = [this, peer](const std::string &id) { return peer(id)["up"].yes() && (id != "phone" || env["phoneSession"].yes()) ? id : ""; };
    h.mesh.ble = [](const std::string &) { return false; };
    h.mesh.queued = [](const std::string &) { return 0.0; };
    h.mesh.hold = [](const std::string &, bool) {};
    h.mesh.log = [](const std::string &) {};
    h.mesh.chance = [] { return "i"; };
    h.settings = [this] { return debugging::normalize(env["debug"]); };
    h.peers = [this] { return env["peers"].list(); };
    h.called = [this, peer](const std::string &id) -> std::string { if (id == "phone" && !env["phoneSession"].yes()) return ""; const Json p = peer(id); return p ? p["called"] ? p["called"].s() : p["name"].s() : id == "phone" ? "phone" : ""; };
    h.changed = [this] { said.push(Json::List{"changed"}); };
    h.verbose = [] { return Json(); };
    h.diags = [] { return Json(Json::List{"d"}); };
    h.away = [](const std::function<std::function<void()>()> &job) { if (const auto then = job()) then(); };
    desk = std::make_unique<DebugDesk>(*this, "me", m["dir"].s(), *this, std::move(p), std::move(h));
  }
  Json named(Json v) { // a job's own number: which it is
    for (size_t k = 0; k < jobs.size(); k++) if (v["job"].is(jobs[k])) v.set("job", "#" + std::to_string(k));
    if (v["bin"].kind() == Json::String) v.set("bin", hash(js::unbase64(v["bin"].s())));
    return v;
  }
};

} // namespace

int main() {
  World w;
  std::string l;
  while (std::getline(std::cin, l)) {
    Json m;
    if (!Json::parse(l, m)) abort();
    w.env = m["env"], w.time = int64_t(m["now"].num());
    const std::string op = m["op"].s();
    if (op == "begin") w.begin(m);
    else if (op == "pass") w.pass(int(m["ms"].num()));
    else if (op == "ask") w.desk->ask(m["to"].s(), m["what"].s(), m["args"], [&w, n = m["n"]](const Json &v) { w.said.push(Json::List{"answer", n, v}); });
    else if (op == "api") {
      Json b = m["body"];
      if (b["job"].kind() == Json::String && b["job"].s().size() > 1) {
        const size_t k = size_t(atoi(b["job"].s().c_str() + 1));
        b.set("job", k < w.jobs.size() ? w.jobs[k] : "none");
      }
      w.desk->api(m["what"].s(), b, [&w, n = m["n"], what = m["what"].s()](const Json &v) {
        if (what == "update" && v["ok"].yes()) w.jobs.push_back(v["job"].s());
        w.said.push(Json::List{"answer", n, w.named(v)});
      });
    } else if (op == "message") {
      Json x = m["m"];
      if (x["bin"].kind() == Json::Object) x.set("bin", js::base64(World::made(x["bin"])));
      if (x["data"].kind() == Json::Object && x["t"].is("phone.dbg.res")) x.set("data", js::base64(World::made(x["data"])));
      if (x["t"].is("phone.dbg.res")) {
        const size_t k = size_t(x["req"].num());
        x.set("req", k < w.phoneAsks.size() ? w.phoneAsks[k] : "none");
      }
      w.desk->message(x, m["from"].s());
    } else if (op == "view") w.said.push(w.desk->view());
    else if (op == "next") w.said.push(w.desk->next(m["o"]));
    else if (op == "normalize") w.said.push(debugging::normalize(m["o"]));
    std::cout << std::exchange(w.said, Json::List{}).text() << std::endl;
  }
}
