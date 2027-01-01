// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/phoneview.cpp for phoneview.js: a step a line in ({op, env, settings}), what it did out. Windows and sessions are made up.
#include "../phoneview.h"
#include "hand.h"
#include <iostream>
#include <list>

using namespace td;

namespace {
Json said = Json::List{};
void say(Json::List l) { said.push(Json(std::move(l))); }
Json env;
std::vector<std::function<void()>> *soon = nullptr; // a step's: after it, before what waits for the clock

struct Window final : PhoneWindow {
  int n;
  bool min = false, vis = false, foc = false, max = false, fil = false, tp = false;
  Box at; // with its frame, 28 on top
  void to(const char *what, Json::List a = {}) { a.insert(a.begin(), {Json("win"), Json(n), Json(what)}), say(std::move(a)); }
  bool minimized() const override { return min; }
  bool visible() const override { return vis; }
  bool focused() const override { return foc; }
  bool maximized() const override { return max; }
  bool full() const override { return fil; }
  bool top() const override { return tp; }
  Box box(bool inside) const override { return inside ? Box{at.x, at.y + 28, at.w, at.h - 28} : at; }
  void place(const Box &b, bool inside) override { at = inside ? Box{b.x, b.y - 28, b.w, b.h + 28} : b, to("place", {inside, b.x, b.y, b.w, b.h}); }
  void ratio(double r, int bar) override { to("ratio", {r, bar}); }
  void show() override { vis = true, to("show"); }
  void hide() override { vis = false, to("hide"); }
  void focus() override { foc = true, to("focus"); }
  void restore() override { min = false, to("restore"); }
  void close() override { to("close"); }
  void full(bool on) override { fil = on, to("full", {on}); }
  void top(bool on) override { tp = on, to("top", {on}); }
  void send(const std::string &what, const Json &m) override { to("send", {what, m}); }
};

struct Show final : PhoneShow {
  Clock &clock;
  int n;
  PhoneViews::Want want;
  PhoneViews::ShowHooks h;
  bool over = false, first = false;
  std::vector<std::string> log;
  std::function<void(const Scrcpy::Why *)> done;
  Show(Clock &c, int n, PhoneViews::Want w, PhoneViews::ShowHooks h) : clock(c), n(n), want(std::move(w)), h(std::move(h)) {}
  void to(const char *what, Json::List a) { a.insert(a.begin(), {Json("show"), Json(n), Json(what)}), say(std::move(a)); }
  void start(std::function<void(const Scrcpy::Why *)> d) override {
    done = std::move(d);
    say({"start", n, want.kind, want.kind == "adb" && !want.serial.empty() ? Json(want.serial) : Json(), want.options, want.relay ? want.relay : Json(), want.usb});
    if (over) clock.after(0, [this] { answer("closed"); });
  }
  void answer(const std::string &why) {
    const Scrcpy::Why w{why, "", Json()};
    if (const auto fn = std::exchange(done, nullptr)) fn(why.empty() ? nullptr : &w);
  }
  void end(const Scrcpy::Why &w) {
    if (std::exchange(over, true)) return;
    h.closed(w), answer("closed");
  }
  bool closed() const override { return over; }
  void stop() override { // its start fails later, not inside this
    if (std::exchange(over, true)) return;
    h.closed({"stopped", "", Json()});
    const auto late = [this] { answer("closed"); };
    soon ? soon->push_back(late) : void(clock.after(0, late));
  }
  bool byPlace() const override { return want.kind == "relay" || want.kind == "usb"; }
  bool android() const override { return want.kind == "relay" ? want.relay["os"].is("android") : want.kind != "usb"; }
  bool hardware() const override { return want.kind == "adb"; }
  void keyCode(const std::string &c, bool d) override { to("keyCode", {c, d}); }
  void mouse(int, double, double, double, double, int, int) override {}
  void touch(int a, int64_t p, double x, double y, double w, double t, double pr, int ab, int bs) override { to("touch", {a, double(p), x, y, w, t, pr, ab, bs}); }
  void scroll(double x, double y, double w, double t, double hs, double vs, int b) override { to("scroll", {x, y, w, t, hs, vs, b}); }
  void key(int, double, double, const std::string &) override {}
  void press(int a, int k, int m, int r) override { to("key", {a, k, m, r}); }
  void button(int k) override { to("tap", {k}); }
  void backOrScreenOn(int a) override { to("back", {a}); }
  void text(const std::string &s) override { to("text", {s}); }
  void uhidCreate(int id, int v, int p, const std::string &name, const std::string &d) override { to("uhidCreate", {id, v, p, name, int(d.size())}); }
  void uhidInput(int id, const std::string &r) override {
    Json l = Json::List{};
    for (const char c : r) l.push(int(uint8_t(c)));
    to("uhidInput", {id, l});
  }
  void simple(int k) override { to("simple", {k}); }
  void setClipboard(const std::string &s, bool paste) override { want.kind == "relay" ? text(s) : to("setClipboard", {s, paste}); }
  void setDisplayPower(bool on) override { to("setDisplayPower", {on}); }
  void setTorch(bool on) override { to("setTorch", {on}); }
  void resizeDisplay(int w, int t) override { to("resizeDisplay", {w, t}); }
  void startApp(const std::string &a) override { to("startApp", {a}); }
  std::string id() const override { return "id" + std::to_string(n); }
  std::vector<std::string> lines() const override { return log; }
  bool pictured() const override { return first; }
};
PhoneWindow::Box boxOf(const Json &b) { return {b.at(0).i(), b.at(1).i(), b.at(2).i(), b.at(3).i()}; }
} // namespace

int main() {
  Hand clock;
  std::map<int, Window *> windows; // by the number it is in this scene
  std::map<int, std::shared_ptr<Show>> shows;
  std::set<int> trays;
  int base = 1, made = 0, sessions = 0;
  std::list<Adb::Done> shells;
  std::list<std::function<void(const std::string &)>> serials;
  std::list<std::function<void(bool, const std::string &)>> fingers;
  std::list<std::function<void(const Json &)>> iphones;
  std::vector<std::shared_ptr<int>> kept;
  std::vector<std::pair<int, std::function<void(const std::string &)>>> turned; // the conversions
  std::unique_ptr<PhoneViews> p;
  const auto end = [&] { // a window that opened at the very end is still starting
    p.reset();
    for (auto &[n, s] : shows) s->done = nullptr;
    shows.clear();
  };
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    if (m.has("env")) env = m["env"];
    const Json &op = m["op"], &a = op.at(1), &b = op.at(2), &c = op.at(3);
    const std::string &what = op.at(0).s();
    said = Json::List{};
    std::vector<std::function<void()>> after;
    soon = &after;
    if (what == "new") {
      end(), after.clear();
      clock.timers.clear(), windows.clear(), trays.clear(), shells.clear(), serials.clear(), fingers.clear(), iphones.clear(), turned.clear();
      said = Json::List{};
      base += made, made = 0, sessions = 0;
      PhoneViews::Hooks h;
      h.window = [&](int id, const Json &how) {
        if (id - base != made) std::cerr << "ids\n", exit(1);
        auto w = std::make_unique<Window>();
        w->n = made++, windows[w->n] = w.get();
        const int wd = how["width"].i(), ht = how["height"].i();
        w->at = {100, 50, wd, how["inside"] ? ht + 28 : ht};
        say({"window", w->n, how});
        return w;
      };
      h.show = [&](int, PhoneWindow &, const PhoneViews::Want &w, PhoneViews::ShowHooks sh) {
        auto s = std::make_shared<Show>(clock, sessions, w, std::move(sh));
        shows[sessions++] = s;
        return s;
      };
      h.peer = []() -> std::optional<PhoneViews::Peer> {
        const Json &x = env["peer"];
        if (!x) return std::nullopt;
        return PhoneViews::Peer{x["id"].s(), x["name"].s(), x["os"].s(), x["transport"].s(), x["session"].i(), x["up"].yes()};
      };
      h.bridge = [] {
        const Json &x = env["bridge"], &k = x["control"];
        return PhoneViews::Bridge{x["state"].s(), x["serial"].s(), x["via"].s(), x["native"].yes(), {k["n"].i(), k["serial"].s(), k["closed"].yes()}};
      };
      h.phone = [] { const Json &x = env["phone"]; return PhoneViews::Phone{x["info"], x["apps"], x["users"], x["profiles"]}; };
      h.screen = [] { const Json &x = env["screen"]; return PhoneViews::Screen{x.at(0).i(), x.at(1).i(), x.at(2).num()}; };
      h.display = [](const PhoneWindow::Box &) { return boxOf(env["display"]); };
      h.send = [](const Json &v) { say({"send", v}); };
      h.popup = [](const std::string &w, const Json &v) { say({"popup", w, v}); };
      h.t = [](const std::string &t, const Json &v) { return "<" + t + (v["name"] ? "|" + v["name"].s() : "") + ">"; };
      h.save = [](const Json &v) { say({"save", v}); };
      h.change = [] { say({"tell"}), say({"sound"}), say({"change"}); };
      h.focus = [] { say({"focus"}); };
      h.tell = [] { say({"tell"}); };
      h.sound = [] { say({"sound"}); };
      h.waitSerial = [&](int ms, std::function<void(const std::string &)> fn) { say({"waitSerial", ms}), serials.push_back(std::move(fn)); };
      h.shell = [&](const std::string &s, const std::string &l, int ms, Adb::Done fn) { say({"shell", s, l, ms}), shells.push_back(std::move(fn)); };
      h.finger = [&] {
        return phonelock::Finger{env["finger"].s(), [&](std::function<void(bool, const std::string &)> fn) { say({"finger"}), fingers.push_back(std::move(fn)); }};
      };
      h.tap = [](int n, int k) { say({"control", n, "tap", k}); };
      h.power = [](int n, bool on) { say({"control", n, "power", on}); };
      h.rail = [&](int id, const Json &v) {
        if (v["t"].is("tray")) {
          if (v["a"].is("open")) trays.insert(id);
          return true;
        }
        if (!v["t"].is("rail")) return false;
        return say({"rail", id - base, v}), true;
      };
      h.ours = [&](int id, const std::string &f) { return trays.count(id) && f.find("tray") != std::string::npos; };
      h.gone = [&](int id) { say({"gone", id - base}); };
      h.files = [](const std::vector<std::string> &l) {
        Json x = Json::List{};
        for (const auto &f : l) x.push(f);
        say({"files", x});
        return env["files"].s();
      };
      if (b["gate"]) h.gate = [] { return env["gate"].yes(); };
      if (b["noAdb"]) h.noAdb = [](const Json &v) { say({"noAdb", v}); return env["noAdb"].yes(); };
      if (b["cable"]) h.cable = [](const std::string &) { return env["cable"]; };
      if (b["usbScreen"]) h.usbScreen = [](const std::string &u) { say({"usbScreen", u}); };
      h.iphones = [&](std::function<void(const Json &)> fn) { say({"iphones"}), iphones.push_back(std::move(fn)); };
      h.h264 = [&](int id, std::function<void(const std::string &)> ended) {
        for (const auto &x : turned) if (x.first == id && x.second) return false;
        return say({"h264"}), turned.emplace_back(id, std::move(ended)), true;
      };
      h.vcam = [] { return env["vcam"].yes(); };
      p = std::make_unique<PhoneViews>(clock, a.is("mac") ? PhoneViews::Mac : a.is("windows") ? PhoneViews::Windows : PhoneViews::Linux, m["settings"], h, b["wayland"].yes());
    }
    if (m.has("settings")) p->settings(m["settings"]);
    Window *const w = windows.count(a.i(-1)) ? windows[a.i()] : nullptr;
    const std::shared_ptr<Show> s = shows.count(a.i(-1)) ? shows[a.i()] : nullptr;
    const auto answer = [](auto &l, auto &&...x) { const auto fn = std::move(l.front()); l.pop_front(), fn(x...); };
    if (what == "openScreen") p->openScreen();
    if (what == "openIosScreen") p->openIosScreen();
    if (what == "openCamera") p->openCamera(a);
    if (what == "openApp") p->openApp(a.s(), b.s());
    if (what == "openNotified") p->openNotified(a.s(), b.s());
    if (what == "openRelay") p->openRelay(a);
    if (what == "openCable") say({p->openCable(a.s(), b.s())});
    if (what == "screenAct") p->screenAct(a.s());
    if (what == "close") p->close(base + a.i());
    if (what == "closeAll") p->closeAll();
    if (what == "sound") p->sound(a.yes());
    if (what == "mic") p->mic(a.yes(), b.s());
    if (what == "netSound") p->netSound(a.yes());
    if (what == "netMic") p->netMic(a.yes(), b.s());
    if (what == "netAudio") p->netAudio(a);
    if (what == "netMicAudio") p->netMicAudio(a);
    if (what == "message") p->message(a);
    if (what == "closed") p->closed();
    if (what == "bridged") p->bridged();
    if (what == "applyOpts") p->applyOpts();
    if (what == "applyControls") p->applyControls();
    if (what == "panel") p->panelPreferenceChanged();
    if (what == "state") {
      if (b.has("min")) w->min = b["min"].yes();
      if (b.has("vis")) w->vis = b["vis"].yes();
      if (b.has("foc")) w->foc = b["foc"].yes();
      if (b.has("max")) w->max = b["max"].yes();
      if (b.has("fil")) w->fil = b["fil"].yes();
      if (b.has("box")) w->at = boxOf(b["box"]);
    }
    if (what == "event") {
      if (b.is("closed")) windows.erase(a.i());
      if (!p->window(base + a.i(), b.s())) say({"prevented"});
    }
    if (what == "said") p->said(base + a.i(), b);
    if (what == "dropped") p->dropped(base + a.i(), b);
    if (what == "turned") std::exchange(turned.at(size_t(a.i())).second, nullptr)(b.s());
    if (what == "started") s->answer(b.s());
    if (what == "end") s->end({b.s(), c.s(), Json()});
    if (what == "size") s->h.size(uint32_t(b.i()), uint32_t(c.i()));
    if (what == "waiting") s->h.waiting();
    if (what == "noOpus") s->h.noOpus();
    if (what == "pictured") s->first = true;
    if (what == "log") s->log.push_back(b.s());
    if (what == "answer" && !shells.empty()) answer(shells, Adb::Result{a["code"].i(), a["out"].s(), a["err"].s()});
    if (what == "serial" && !serials.empty()) answer(serials, a.s());
    if (what == "fingered" && !fingers.empty()) answer(fingers, a.yes(), b.s());
    if (what == "iphones" && !iphones.empty()) answer(iphones, a);
    if (what == "ask") {
      Json l = p->list(), sides = Json::List{};
      for (Json &x : l.items()) x.set("id", x["id"].i() - base);
      for (const char *side : {"", "left", "right", "top", "bottom", "none"}) sides.push(p->blocksEdge(side));
      say({l, p->focused(), sides, p->cameraState(), p->nativeScreenSound(), p->screenWithSound(), p->usbSession("u1") != nullptr, p->anyAdb()});
    }
    soon = nullptr;
    for (const auto &fn : after) fn();
    clock.pass(what == "pass" ? a.i() : 0);
    std::cout << said.text() << '\n';
  }
  end();
}
