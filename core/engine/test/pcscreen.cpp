// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ Share screen (pcscreen.cpp, screen.cpp) for pcscreen.js: a script on stdin, what it did on stdout.
// pcscreen-today.js is today's, behind the same words.   pcscreen-test <x11|wayland>
#include "../pcscreen.h"
#include "../screen.h"
#include <deque>
#include <iostream>

using namespace td;

struct Time final : Clock {
  struct T { int64_t at; int id; std::function<void()> fn; };
  int64_t t = 0;
  int ids = 0;
  std::vector<T> all;
  int64_t now() override { return t; }
  int after(int ms, std::function<void()> fn) override { return all.push_back({t + ms, ++ids, std::move(fn)}), ids; }
  void cancel(int id) override { all.erase(std::remove_if(all.begin(), all.end(), [&](const T &x) { return x.id == id; }), all.end()); }
  void pass(int ms) {
    const int64_t end = t + ms;
    for (;;) {
      const auto x = std::min_element(all.begin(), all.end(), [](const T &a, const T &b) { return a.at != b.at ? a.at < b.at : a.id < b.id; });
      if (x == all.end() || x->at > end) break;
      t = x->at;
      const auto fn = std::move(x->fn);
      all.erase(x), fn();
    }
    t = end;
  }
};

int main(int, char **argv) {
  const bool wayland = std::string(argv[1]) == "wayland", windows = std::string(argv[1]) == "windows";
  const auto say = [](Json::List l) { std::cout << Json(std::move(l)).text() << '\n'; };
  Time time;
  Json e{{"transport", "ip"}, {"os", "win"}, {"allowed", true}, {"sound", "loop"}, {"extendFree", true}, {"virtual", Json{{"checked", true}}}, {"channel", -1}, {"size", Json::List{0, 0}}};
  PcScreen::Config cfg;
  std::deque<std::function<void()>> waiting;
  std::vector<std::function<void()>> soon;
  int sessions = 0;
  const auto later = [&](const char *name, std::function<void()> fn) {
    say({"ask", name});
    // Never inside the caller, as a Promise.
    if (e["slow"].yes()) waiting.push_back(fn);
    else soon.push_back(fn);
  };
  const auto monitor = [&]() -> std::optional<PcScreen::Monitor> {
    const Json &m = e["monitor"];
    if (!m) return {};
    return PcScreen::Monitor{m["name"].s(), m["x"].num(), m["y"].num(), m["width"].num(), m["height"].num()};
  };
  std::unique_ptr<PcScreen> pc;
  std::unique_ptr<Screen> sc;
  PcScreen::Hooks h;
  h.connected = [&] { return e["connected"].yes(); };
  h.inputAllowed = [&] { return e["allowed"].yes(); };
  h.transport = [&] { return e["transport"].s(); };
  h.peerOs = [&] { return e["os"].s(); };
  h.send = [&](const Json &m) { say({"send", m}); };
  h.config = [&] { return cfg; };
  h.displays = [&] {
    std::vector<ScreenDisplay> all;
    for (const auto &d : e["displays"].list()) all.push_back({Json::number(d["id"].num()), d["label"].s(), d["x"].num(), d["y"].num(), d["w"].num(), d["h"].num(), d["scale"].num(), d["hz"].num(), d["internal"].yes(), d["primary"].yes()});
    return all;
  };
  h.sources = [&](std::function<void(std::vector<PcScreen::Source>)> fn) {
    later("sources", [&, fn] {
      std::vector<PcScreen::Source> all;
      for (const auto &s : e["sources"].list()) all.push_back({s["id"].s(), s["name"].s(), s["displayId"].s()});
      fn(all);
    });
  };
  h.sound = [&](std::function<void(std::string, std::string)> fn) {
    later("sound", [&, fn] {
      const std::string s = e["sound"].s();
      s[0] == '!' ? fn("", s.substr(1)) : fn(s, "");
    });
  };
  h.soundOff = [&] { say({"sound off"}); };
  h.inputRelease = [&] { say({"release"}); };
  h.change = [&] { if (pc) pc->sendState(); };
  h.input = [&](const Json &m, const ScreenRect &r) { say({"input", m, Json::List{r.x, r.y, r.w, r.h}}); };
  h.start = [&](const PcScreen::Start &o) { return say({"start", o.sourceId, o.audioLabel, o.width, o.height, Json::List{o.detailWidth, o.detailHeight}, o.fps, o.mbps, o.steady}), ++sessions; };
  h.stop = [&](int s, bool tell) { say({"stop", s, tell}); };
  h.virtualState = [&] { return PcScreen::Virtual{e["virtual"]["installed"].yes(), e["virtual"]["checked"].yes(), e["virtual"]["kind"].s(), e["virtual"]["on"].yes(), monitor()}; };
  h.addMode = [&](int w, int hh) { return say({"addMode", w, hh}), e["addMode"].yes(); };
  h.virtualOn = [&](bool on, std::function<void(std::optional<PcScreen::Monitor>)> fn) { later(on ? "on" : "off", [&, on, fn] { fn(on ? monitor() : std::nullopt); }); };
  h.virtualSize = [&](const PcScreen::Monitor &m, int w, int hh, std::function<void()> fn) { say({"size", m.name, w, hh}), later("sized", fn); };
  h.virtualFind = [&](std::function<void(std::optional<PcScreen::Monitor>)> fn) { later("find", [&, fn] { fn(monitor()); }); };
  h.popup = [&](const std::string &t) { say({"popup", t}); };
  h.log = [&](const std::string &t) { say({"log", t}); };
  h.needDriver = [&] { say({"needDriver"}); };
  h.windows = windows;
  h.extendFree = [&] { return e["extendFree"].yes(); };

  Screen::Window win;
  bool first = false;
  Screen::Hooks w;
  w.connected = h.connected, w.send = h.send, w.change = [] {};
  w.window = [&] { return win; };
  w.open = [&] {
    if (!win.there) say({"window", "made"}), win.there = first = true, sc->retitle("P");
    else if (!win.shown) win.shown = true, sc->windowChanged();
    else if (win.minimized) win.minimized = false, sc->windowChanged();
  };
  w.hide = [&] { win.shown = win.minimized = false, say({"window", "hidden"}), sc->windowChanged(); };
  w.title = [&](const std::string &t) { say({"title", t}); };
  w.shape = [&](int x, int y) { say({"shape", x, y}); };
  w.size = [&] { return std::make_pair(e["size"].at(0).i(), e["size"].at(1).i()); };
  w.apps = [&] { return e["apps"].yes(); };
  w.place = [&](const std::string &p) { if (win.there) say({"place", p}); };

  std::string line;
  while (std::getline(std::cin, line)) {
    Json o;
    if (!Json::parse(line, o)) return 2;
    const std::string &op = o["op"].s();
    if (!pc && op != "set" && op != "config") {
      pc = std::make_unique<PcScreen>(time, h, std::make_shared<PcScreen::Picked>(), wayland, e["channel"].i());
      sc = std::make_unique<Screen>(w, e["self"].s(), e["multi"].yes());
    }
    std::cout << line << '\n';
    const auto settle = [&] {
      while (!soon.empty()) {
        const auto all = std::exchange(soon, {});
        for (const auto &fn : all) fn();
      }
    };
    if (op == "set") for (const auto &[k, v] : o["v"].map()) e.set(k, v);
    else if (op == "config") {
      const Json &v = o["v"];
      if (v.has("monitor")) cfg.monitor = v["monitor"].s();
      if (v.has("extendSize")) cfg.extendSize = v["extendSize"].s();
      if (v.has("mbps")) cfg.mbps = v["mbps"].num();
      if (v.has("fps")) cfg.fps = v["fps"].i();
      if (v.has("maxHeight")) cfg.maxHeight = v["maxHeight"].is("extend") ? -1 : v["maxHeight"].i();
      for (auto [k, b] : {std::make_pair("sound", &cfg.sound), {"remote", &cfg.remote}, {"input", &cfg.input}, {"steady", &cfg.steady}}) if (v.has(k)) *b = v[k].yes();
    } else if (op == "answer") {
      if (!waiting.empty()) {
        const auto fn = waiting.front();
        waiting.pop_front(), fn();
      }
    } else if (op == "pass") { // whatever a timer starts settles before the next one
      const int64_t end = time.t + o["ms"].i();
      for (;;) {
        int64_t at = end;
        for (const auto &x : time.all) at = std::min(at, x.at);
        time.pass(int(at - time.t)), settle();
        if (at >= end && std::none_of(time.all.begin(), time.all.end(), [&](const auto &x) { return x.at <= end; })) break;
      }
    } else if (op == "welcome") e.set("connected", true), pc->welcome();
    else if (op == "closed") e.set("connected", false), pc->closed();
    else if (op == "transport" || op == "apply") pc->apply();
    else if (op == "displays") pc->displaysChanged();
    else if (op == "watchDisplays") sc->monitorsChanged();
    else if (op == "awake") pc->awake();
    else if (op == "mode") pc->setMode(o["mode"].s());
    else if (op == "sizeExtend") pc->sizeExtend();
    else if (op == "shutdown") pc->shutdown();
    else if (op == "applyInput") pc->applyInput();
    else if (op == "state") pc->sendState();
    else if (op == "place") pc->place(o["monitor"].s(), o["place"].s());
    else if (op == "message") pc->message(o["m"]);
    else if (op == "sender") pc->sender(pc->session() ? pc->session() + o["other"].i() : 0, o["status"].s(), o["error"].s());
    else if (op == "stats") {
      if (pc->session()) pc->senderStats(pc->session() + o["other"].i(), Json{{"fps", o["fps"]}});
    } else if (op == "watchWelcome") e.set("connected", true), sc->welcome();
    else if (op == "watchClosed") e.set("connected", false), sc->closed("P");
    else if (op == "watchMessage") sc->message(o["m"], "P");
    else if (op == "open") sc->open();
    else if (op == "close") sc->close();
    else if (op == "control") sc->control(o["share"].kind() == Json::Bool ? std::optional<bool>(o["share"].yes()) : std::nullopt, o["mode"].s());
    else if (op == "policy") sc->policy();
    else if (op == "watchStats") sc->stats(o["st"]);
    else if (op == "minimize") {
      if (win.shown && !win.minimized) win.minimized = true, sc->windowChanged();
    } else if (op == "restore") {
      if (win.minimized) win.minimized = false, sc->windowChanged();
    }
    settle();
    if (std::exchange(first, false)) win.shown = true, sc->windowChanged();
    settle();
    if (!pc) continue;
    say({"view", pc->view(), sc->view()});
  }
  return 0;
}
