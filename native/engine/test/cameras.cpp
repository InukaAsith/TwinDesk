// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{vcam,camshare,phonephoto}.cpp for cameras.js: a step a line in, what they did and showed out. Windows, drivers and devices are made up.
#include "../camdriver.h"
#include "../camshare.h"
#include "../phonephoto.h"
#include "../vcam.h"
#include "../places.h"
#include "hand.h"
#include <iostream>

using namespace td;

namespace {
Json said = Json::List{}, env, cfg;
void say(Json::List l) { said.push(Json(std::move(l))); }
int windows = 0, feeds = 0;
#ifdef _WIN32
constexpr bool kWindows = true;
#else
constexpr bool kWindows = false;
#endif
std::map<int, bool> shown;
std::vector<std::function<void(const Json &)>> waits; // answers of the driver, the clipboard, the system

struct Made final : CamDriver {
  std::map<int, Of> of;
  struct Fed final : Feed {
    int n;
    explicit Fed(int x) : n(x) {}
    void write(std::string b) override { say({"write", n, int(b.size())}); }
    void letGo() override { say({"letGo", n}); }
    ~Fed() override { say({"over", n}); }
  };
  bool always() const override { return env["always"].yes(); }
  std::vector<std::pair<std::string, std::string>> targets() const override {
    if (!env["targets"].yes()) return {};
    return {{"obs", "OBS"}, {"twindesk", "TwinDesk Camera"}};
  }
  std::string name(const std::string &t) const override { return t == "obs" ? "OBS" : "TwinDesk Camera"; }
  bool removable(const std::string &t) const override { return t != "obs"; }
  void check(const std::string &t, Checked done) override {
    say({"check", t});
    waits.push_back([done](const Json &a) { done({a["supported"].yes(), a["installed"].yes(), a["message"].s(), a["error"].s()}); });
  }
  void install(std::function<void(const std::string &)> tell, const std::string &t, Done done) override {
    say({"install", t});
    waits.push_back([tell, done](const Json &a) {
      if (a["say"]) tell(a["say"].s());
      done(a["error"].s());
    });
  }
  void remove(const std::string &t, Done done) override { say({"remove", t}), waits.push_back([done](const Json &a) { done(a["error"].s()); }); }
  std::unique_ptr<Feed> feed(const std::string &t, Of o) override {
    say({"feed", ++feeds, t}), of[feeds] = std::move(o);
    return std::make_unique<Fed>(feeds);
  }
};

CamShare::Hooks common() {
  CamShare::Hooks h;
  h.save = [] { say({"save", cfg}); }, h.change = [] { say({"change"}); };
  h.popup = [](const char *kind, const std::string &text, const Json &vars) { say({"popup", kind, text, vars}); };
  h.window = [](bool sends, bool show, const std::string &) { return say({"window", ++windows, sends ? "send" : "view", show}), shown[windows] = show, windows; };
  h.in = [](int w, const Json &m) { say({"in", w, m}); };
  h.show = [](int w) { say({"show", w}), shown[w] = true; }, h.hide = [](int w) { say({"hide", w}), shown[w] = false; }, h.close = [](int w) { say({"close", w}); };
  h.visible = [](int w) { return shown[w]; };
  if (env["ask"].yes()) h.ask = [](std::function<void(bool)> then) { say({"ask"}), waits.push_back([then](const Json &a) { then(a.yes()); }); };
  return h;
}

// What today's test says of these, with the scene's places taken out.
std::string plain(std::string s) {
  for (char &c : s) if (c == '\\') c = '/';
  const std::string root = env["root"].s();
  for (const auto &[from, to] : std::initializer_list<std::pair<std::string, std::string>>{{root + "/tools", "@tools"}, {root + "/own/", "@/data/"}, {root + "/Contents", "@contents"}, {root + "/scripts", "@scripts"}, {root + "/System32", "@win/System32"}, {root + "/Applications/T.app/Contents", "@contents"}, {root, "@"}})
    for (size_t i; (i = s.find(from)) != s.npos;) s.replace(i, from.size(), to);
  return s;
}
std::unique_ptr<CamDriver> system(Clock &clock) {
  CamPlaces p{};
  const std::string root = env["root"].s();
  p.system = env["sys"].is("linux") ? CamPlaces::Linux : env["sys"].is("mac") ? CamPlaces::Mac : CamPlaces::Windows;
  p.root = root, p.tools = root + "/tools", p.arch = "x64", p.scripts = root + "/scripts", p.data = root + "/own", p.build = env["build"].i(), p.contents = root + "/Contents";
  if (p.system == CamPlaces::Mac) p.tools = p.contents + "/MacOS";
  CamRun run;
  const auto list = [](const std::vector<std::string> &c) {
    Json l = Json::List{};
    for (const auto &x : c) l.push(plain(x));
    return l;
  };
  run.run = [list](std::vector<std::string> c, int ms, std::function<void(const std::string &)> out, CamRun::Done done) {
    say({"run", list(c), ms});
    waits.push_back([out, done](const Json &a) {
      Program::Result r;
      std::string text = a["out"].s();
      if (const size_t i = text.find("@want@"); i != text.npos) {
        std::string want = env["root"].s() + (kWindows ? "\\TwinDesk\\vcam\\" : "/TwinDesk/vcam/") + env["dll"].s();
        for (char &c : want) c = char(toupper(uint8_t(c)));
        text.replace(i, 6, want);
      }
      r.code = a["code"].i(), r.err = a["err"].s();
      if (out) for (size_t i = 0; i < text.size(); i += 40) out(text.substr(i, 40));
      else r.out = text;
      if (a.has("log")) places::write(env["root"].s() + "/own/vcam-result.txt", a["log"].s());
      done(r, a["late"].yes());
    });
  };
  run.feed = [list](std::vector<std::string> c, CamDriver::Of, std::function<void(const std::string &)>) -> std::unique_ptr<CamDriver::Feed> { return say({"spawn", list(c)}), nullptr; };
  return camDriver(clock, nullptr, p, run, [](const std::string &) {});
}
} // namespace

int main() {
  Hand clock;
  std::unique_ptr<VirtualCam> vcam;
  std::unique_ptr<CamShare> one;
  std::unique_ptr<CamMulti> many;
  std::unique_ptr<PhonePhoto> photo;
  std::unique_ptr<CamDriver> driver;
  Made *made = nullptr;
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    if (!Json::parse(line, q)) return 1;
    said = Json::List{}, env = q["env"];
    const Json &s = q["step"], &w = s.at(0), &a = s.at(1);
    Json value;
    if (w.is("new")) {
      vcam.reset(), one.reset(), many.reset(), photo.reset(), driver.reset(), waits.clear(), shown.clear(), windows = feeds = 0;
      clock.timers.clear(), clock.at = int64_t(s.at(3).num()), cfg = s.at(2), said = Json::List{};
      if (a.is("driver")) driver = system(clock);
      else if (a.is("vcam")) {
        VirtualCam::Hooks h;
        h.save = [] { say({"save", cfg}); }, h.change = [] { say({"change"}); }, h.ready = [](bool r) { say({"ready", r}); };
        h.tell = [](int n, const Json &m) { say({"tell", n, m}); }, h.page = [](const std::string &b) { say({"page", int(b.size())}); };
        auto d = env["none"].yes() ? nullptr : std::make_unique<Made>();
        made = d.get(), vcam = std::make_unique<VirtualCam>(clock, cfg, std::move(d), h);
      } else if (a.is("one")) {
        CamShare::Hooks h = common();
        h.connected = [] { return env["connected"].yes(); }, h.ble = [] { return env["ble"].yes(); }, h.peer = [] { return env["name"].s(); }, h.ice = [] { return env["ice"]; };
        h.send = [](const Json &m) { say({"send", m}); };
        one = std::make_unique<CamShare>(cfg, h);
      } else if (a.is("many")) {
        CamMulti::Hooks h;
        h.rest = common();
        h.peer = [](const std::string &id) -> std::optional<CamMulti::Peer> {
          for (const Json &p : env["peers"].list()) if (p["id"].is(id)) return CamMulti::Peer{id, p["name"].s(), p["os"].s(), p["up"].yes(), p["ble"].yes()};
          return std::nullopt;
        };
        h.connected = [] {
          std::vector<std::string> l;
          for (const Json &p : env["peers"].list()) if (p["up"].yes()) l.push_back(p["id"].s());
          return l;
        };
        h.send = [](const std::string &id, const Json &m) { say({"send", id, m}); }, h.ice = [](const std::string &) { return env["ice"]; };
        many = std::make_unique<CamMulti>(cfg, h);
      } else {
        PhonePhoto::Hooks h;
        h.send = [](const Json &m) { say({"send", m}); }, h.phone = [] { return env["phone"].yes(); };
        h.popup = [](const std::string &t, const Json &v) { say({"popup", t, v}); };
        h.copy = [](const std::string &f, std::function<void(const std::string &)> done) { say({"copy", f}), waits.push_back([done](const Json &e) { done(e["error"].s()); }); };
        photo = std::make_unique<PhonePhoto>(clock, h);
      }
    } else if (w.is("pass")) clock.pass(a.i());
    else if (w.is("answer")) {
      const auto fn = std::move(waits.front());
      waits.erase(waits.begin()), fn(a);
    } else if (driver) {
      const auto over = [](const std::string &e) { say({"done", e.empty() ? Json() : Json(plain(e))}); };
      if (w.is("check")) driver->check(a.s(), [](const CamDriver::Is &r) { say({"done", Json{{"supported", r.supported}, {"installed", r.installed}, {"message", r.message}}}); });
      else if (w.is("install")) driver->install([](const std::string &t) { say({"say", t}); }, a.s(), over);
      else if (w.is("removeIt")) driver->remove(a.s(), over);
      else driver->feed(a.s(), {});
    } else if (vcam) {
      if (w.is("check")) vcam->check();
      else if (w.is("setOn")) vcam->setOn(a.yes());
      else if (w.is("removeIt")) vcam->remove();
      else if (w.is("turn")) vcam->turn();
      else if (w.is("setMirror")) vcam->setMirror(a.yes());
      else if (w.is("setTarget")) vcam->setTarget(a.s());
      else if (w.is("frame")) vcam->frame(std::string(size_t(a.i()), 'x'));
      else if (w.is("preview")) vcam->preview(std::string(size_t(a.i()), 'x'));
      else if (w.is("hello")) vcam->hello(a.i());
      else if (w.is("gone")) vcam->gone(a.i());
      else if (w.is("exit")) { if (const auto f = made->of[a.i()].exit) f(); }
      else if (w.is("drain")) { if (const auto f = made->of[a.i()].drain) f(); }
      else if (w.is("stop")) vcam->stop();
    } else if (photo) {
      if (w.is("take")) value = photo->take();
      else if (w.is("scan")) value = photo->scan();
      else if (w.is("ended")) photo->ended();
      else if (w.is("can")) value = PhonePhoto::can(a.s(), s.at(2));
      else if (w.is("arrived")) {
        std::vector<std::string> l;
        for (const Json &f : a.list()) l.push_back(f.s());
        value = photo->arrived(l);
      }
    } else {
      CamShare *const by = one ? one.get() : many->of(a.i());
      if (w.is("message")) one ? one->message(a) : void(many->message(a.s(), s.at(2)));
      else if (w.is("welcome")) one ? one->welcome() : many->welcome(a.s());
      else if (w.is("closed")) one ? one->closed() : many->closed(a.s());
      else if (w.is("share")) one ? one->setShare(a.yes()) : many->setShare(a.yes());
      else if (w.is("shareTo")) one ? one->setShareTo(a) : many->setShareTo(a);
      else if (w.is("device")) one ? one->setDevice(a) : many->setDevice(a);
      else if (w.is("devices")) one ? one->listDevices() : many->listDevices();
      else if (w.is("stop")) one ? one->stopSending() : many->stopSending(a.s());
      else if (w.is("policy")) one ? one->sendPolicy() : many->sendPolicy();
      else if (w.is("view")) one ? one->view(a.yes()) : many->view(a.yes());
      else if (w.is("closeView")) one ? one->closeView() : many->closeView();
      else if (w.is("from")) many->setFrom(a);
      else if (w.is("out")) { if (by) by->out(a.i(), s.at(2)); }
      else if (w.is("press")) { if (by && !by->closing(a.i())) say({"goes", a}); }
      else if (w.is("gone")) { if (by) by->gone(a.i()); }
      else if (w.is("on")) cfg.set("on", a);
    }
    const Json view = driver ? Json() : vcam ? vcam->view() : photo ? photo->view() : one ? one->state() : many->state();
    std::cout << Json{{"said", said}, {"value", value}, {"view", view}}.text() << std::endl;
  }
}
