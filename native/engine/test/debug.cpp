// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// applog, peerlogs, meshdebug and the watchdog's judge in the made-up world of debug.js: an op a line in, what was said and sent out.
#include "../crypto.h"
#include "../jstext.h"
#include "../meshdebug.h"
#include "../peerlogs.h"
#include "../watchdog.h"
#include <iostream>

using namespace td;

namespace {

struct World final : Clock, DebugTools {
  struct Timer {
    int64_t at;
    int id;
    std::function<void()> fn;
  };
  int64_t time = 0;
  int next = 0;
  std::vector<Timer> timers;
  Json said = Json::List{}, env;
  std::unique_ptr<AppLog> log;
  std::unique_ptr<LinkStats> stats;
  std::unique_ptr<PeerLogs> peers;
  std::unique_ptr<MeshDebug> mesh;
  std::unique_ptr<Watchdog::Judge> judge;
  std::deque<std::function<void()>> waiting;

  int64_t now() override { return time; }
  int after(int ms, std::function<void()> fn) override {
    if (log && ms == 10) return 0; // how long the main thread is held up: by a real clock, not told in this world
    return timers.push_back({time + ms, ++next, std::move(fn)}), next;
  }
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
  static Json brief(Json m) { // a long bin: how long, and which
    if (m["bin"].kind() == Json::String && m["bin"].s().size() > 40) m.set("bin", std::to_string(m["bin"].s().size()) + ":" + sha256Hex(m["bin"].s()).substr(0, 12));
    return m;
  }
  static std::string made(const Json &m) { // {n, of}
    std::string b;
    const std::string of = m["of"].s();
    while (double(b.size()) < m["n"].num()) b += of;
    return b.substr(0, size_t(m["n"].num()));
  }
  bool has(const char *list, const std::string &id) const {
    for (const auto &x : env[list].list()) if (x.is(id.c_str())) return true;
    return false;
  }

  // the tools
  void later(std::function<void()> fn) { env["slow"].yes() ? waiting.push_back(std::move(fn)) : fn(); }
  void hello(DebugDone done) override { later([done] { done({Json{{"name", "me"}, {"version", "9"}}, "", ""}); }); }
  void files(std::function<void(std::vector<DebugFile>, std::string)> done) override {
    later([this, done] {
      std::vector<DebugFile> l;
      for (const auto &f : env["files"].list()) l.push_back({f["name"].s(), f["n"].num()});
      done(l, env["broken"].s());
    });
  }
  void read(const std::string &file, double from, double len, DebugDone done) override {
    for (const auto &f : env["files"].list()) if (f["name"].is(file.c_str())) return done({{}, made(f).substr(size_t(from), size_t(len)), ""});
  }
  void act(const std::string &op, const Json &args, std::string bin, DebugDone done) override {
    said.push(Json::List{"do", op, args, bin.size()});
    later([this, op, done] { done({Json{{"did", op}}, op == "shot" ? made(env["shot"]) : "", env["broken"].s()}); });
  }
  bool granted(const std::string &, const Json &) override { return env["granted"].yes(); }

  void begin(const Json &m) {
    stats.reset(), log.reset(), peers.reset(), mesh.reset(), judge.reset(), timers.clear(), waiting.clear();
    const std::string kind = m["kind"].s(), dir = m["dir"].s();
    if (kind == "log") {
      AppLog::Options o;
      o.most = int64_t(m["most"].num()), o.crashMost = int64_t(m["crash"].num()), o.now = [this] { return time; };
      log = std::make_unique<AppLog>(dir, o);
      log->started(m["what"].s());
      stats = std::make_unique<LinkStats>(*this, *log, [this]() -> std::optional<LinkStats::Sample> {
        if (!env["link"]) return {};
        const Json &l = env["link"];
        LinkStats::Sample s;
        if (l["rtt"].kind() == Json::Number) s.rtt = l["rtt"].num();
        if (l["lane"].kind() == Json::Number) s.lane = l["lane"].num();
        s.queued = l["queued"].num();
        return s;
      }, [this] { return env["moves"].num(); });
    } else if (kind == "peers") {
      PeerLogs::Hooks h;
      h.send = [this](const std::string &id, const Json &x) { said.push(Json::List{id, x}); };
      h.connected = [this] { std::vector<std::string> l; for (const auto &x : env["up"].list()) l.push_back(x.s()); return l; };
      h.name = [this](const std::string &id) { return env["names"][id].s(); };
      h.share = [this] { return env["share"].yes(); }, h.collect = [this] { return env["collect"].yes(); };
      h.away = [](std::function<std::function<void()>()> job) { if (const auto then = job()) then(); };
      h.log = [this](const std::string &x) { said.push(Json::List{"log", x}); };
      peers = std::make_unique<PeerLogs>(*this, dir, h);
    } else if (kind == "mesh") {
      MeshDebug::Hooks h;
      h.send = [this](const std::string &id, const Json &x) { return said.push(Json::List{id, brief(x)}), !has("deaf", id); };
      h.route = [this](const std::string &id) { return env["route"][id].s(); };
      h.name = [](const std::string &id) { return "N" + id; };
      h.ble = [this](const std::string &id) { return has("ble", id); };
      h.queued = [this](const std::string &id) { return env["queued"][id].num(); };
      h.allowed = [this] { std::vector<std::string> l; for (const auto &x : env["allowed"].list()) l.push_back(x.s()); return l; };
      h.anyCommand = [this] { return env["any"].yes(); };
      h.phone = [this](const std::string &id) -> DebugTools * { return id == "phone" ? this : nullptr; };
      h.hold = [this](const std::string &k, bool on) { said.push(Json::List{"hold", k, on}); };
      h.served = [this](const MeshDebug::Entry &e) { said.push(Json::List{"served", e.at, e.from, e.op, e.ok, e.error}); };
      h.asked = [this](const MeshDebug::Entry &e) { said.push(Json::List{"asked", e.at, e.to, e.op, e.ok, e.error}); };
      h.log = [this](const std::string &x) { said.push(Json::List{"log", x}); };
      h.chance = [] { return "i"; };
      mesh = std::make_unique<MeshDebug>(*this, "me", *this, h);
    } else judge = std::make_unique<Watchdog::Judge>(2000, 5000, 1500);
  }
  Json act(const Json &m) {
    const std::string &op = m["op"].s();
    said = Json::List{};
    if (m.has("now")) time = int64_t(m["now"].num());
    if (m.has("env")) env = m["env"];
    if (op == "begin") begin(m);
    else if (op == "pass") pass(m["ms"].i());
    else if (op == "say") log->say(m["text"].s(), AppLog::Level(m["level"].i()));
    else if (op == "crash") log->crash(m["kind"].s(), m["text"].s());
    else if (op == "handover") { std::vector<std::string> l; for (const auto &x : m["args"].list()) l.push_back(x.s()); log->handover(l); }
    else if (op == "verbose") { std::vector<std::string> l; for (const auto &x : m["tags"].list()) l.push_back(x.s()); said.push(log->verbose(l, m["until"].num())); }
    else if (op == "more") log->more(m["tag"].s(), m["text"].s()), said.push(log->verbose());
    else if (op == "message") peers ? peers->message(m["m"], m["from"].s()) : mesh->message(blown(m["m"]), m["from"].s());
    else if (op == "ask") {
      const std::string b = made(m["bin"]);
      mesh->ask(m["to"].s(), m["what"].s(), m["args"], [this, n = m["n"]](DebugAnswer a) {
        said.push(Json::List{"answer", n, a.error, a.error.empty() ? a.data : Json(), a.error.empty() ? Json(std::to_string(a.bin.size()) + ":" + sha256Hex(a.bin).substr(0, 12)) : Json()});
      }, m["bin"] ? &b : nullptr);
      said.push(mesh->answers(m["to"].s()));
    } else if (op == "answered") { while (!waiting.empty()) { const auto f = std::move(waiting.front()); waiting.pop_front(); f(); } }
    else if (op == "look") {
      const auto s = judge->look(unsigned(m["count"].i()), int64_t(m["dt"].num()), time);
      if (s) said.push(Json::List{std::string(1, s->what), s->ms, s->what == 'b' ? Json() : Json(AppLog::stamp(s->since)), s->what == 's' && s->start});
    }
    if (log) log->flush();
    return said;
  }
  static Json blown(Json m) { // bin: {n, of}, or text as it is
    if (m["bin"].kind() == Json::Object) m.set("bin", js::base64(made(m["bin"])));
    return m;
  }
};

} // namespace

int main() {
  World w;
  for (std::string l; std::getline(std::cin, l);) {
    Json m;
    if (!Json::parse(l, m)) return 2;
    std::cout << w.act(m).text() << std::endl;
  }
}
