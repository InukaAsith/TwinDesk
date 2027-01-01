// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/scrcpy.cpp and phoneinput.cpp for scrcpy.js: one op a line in, what came of it out, with the op's number.
#include "../crypto.h"
#include "../js.h"
#include "../scrcpy.h"
#include "hand.h"
#include "lines.h"
#include <fstream>
#include <cmath>
#ifndef _WIN32
#include <sys/stat.h>
#endif

using namespace td;

namespace {
bool file(const std::string &p) {
  struct stat s;
  return ::stat(p.c_str(), &s) == 0;
}
double num(const Json &x) { return x.kind() == Json::String ? std::strtod(x.c(), nullptr) : x.num(); } // "NaN", "Infinity"
Json of(const Scrcpy::Why &w) { return Json{{"why", w.text}, {"key", w.key}, {"vars", w.vars}}; }

void tell(Scrcpy &s, const std::string &what, const Json &a) {
  const auto d = [&](size_t k) { return num(a.at(k)); };
  const auto i = [&](size_t k) { return a.at(k).i(); };
  if (what == "touch") s.touch(i(0), int64_t(d(1)), d(2), d(3), d(4), d(5), d(6), i(7), i(8));
  else if (what == "mouse") s.mouse(i(0), d(1), d(2), d(3), d(4), i(5), i(6));
  else if (what == "scroll") s.scroll(d(0), d(1), d(2), d(3), d(4), d(5), i(6));
  else if (what == "key") s.key(i(0), i(1), i(2));
  else if (what == "tap") s.tap(i(0), i(1));
  else if (what == "text") s.text(a.at(0).s());
  else if (what == "uhidCreate") s.uhidCreate(i(0), i(1), i(2), a.at(3).s(), unhex(a.at(4).s()));
  else if (what == "uhidInput") s.uhidInput(i(0), unhex(a.at(1).s()));
  else if (what == "uhidDestroy") s.uhidDestroy(i(0));
  else if (what == "backOrScreenOn") s.backOrScreenOn(i(0));
  else if (what == "setClipboard") s.setClipboard(a.at(0).s(), a.at(1).yes());
  else if (what == "getClipboard") s.getClipboard();
  else if (what == "startApp") s.startApp(a.at(0).s());
  else if (what == "resizeDisplay") s.resizeDisplay(i(0), i(1));
  else if (what == "setDisplayPower") s.setDisplayPower(a.at(0).yes());
  else if (what == "scanFile") s.scanFile(a.at(0).s());
  else if (what == "setTorch") s.setTorch(a.at(0).yes());
  else if (what == "zoomIn") s.simple(Scrcpy::ZoomIn);
  else if (what == "zoomOut") s.simple(Scrcpy::ZoomOut);
  else if (what == "simple") s.simple(Scrcpy::Simple(i(0)));
  else abort();
}

Json hand(const Json &steps) { // PhoneInput, with a clock of its own
  Hand clock;
  Json said = Json::List{};
  PhoneInput p(clock, [&](const Json &m) { said.push(m); });
  for (const Json &x : steps.list()) {
    const std::string &op = x.at(0).s();
    const auto d = [&](size_t k) { return num(x.at(k)); };
    if (op == "pass") clock.pass(int64_t(d(1)));
    else if (op == "mouse") p.mouse(x.at(1).i(), d(2), d(3), d(4), d(5), x.at(6).i(), x.at(7).i());
    else if (op == "scroll") p.scroll(d(1), d(2), d(3), d(4), d(5), d(6));
    else if (op == "pinch") p.pinch(d(1), d(2), d(3), d(4), x.at(5).yes());
    else if (op == "key") p.key(x.at(1).i(), d(2), d(3), x.at(4).s());
    else if (op == "tap") p.tap(x.at(1).i(), x.at(2).i());
    else if (op == "system") p.system(x.at(1).s());
    else if (op == "back") p.backOrScreenOn(x.at(1).i());
    else if (op == "stop") p.stop();
    else if (op == "closed") p.closed = x.at(1).yes();
    else abort();
  }
  return said;
}
} // namespace

int main() {
  setvbuf(stdout, nullptr, _IOLBF, 65536);
  Loop loop;
  std::map<std::string, std::unique_ptr<Adb>> adbs; // by their folders
  std::map<int, std::unique_ptr<Scrcpy>> sessions;
  lines(loop, [&](const std::string &line) {
    Json m;
    if (!Json::parse(line, m)) return;
    const std::string &op = m["op"].s();
    const double id = m["id"].num();
    const int n = m["n"].i();
    const auto say = [id](Json r) { printf("%s\n", Json{{"id", id}, {"r", std::move(r)}}.text().c_str()); };
    const std::string dir = m["dir"].s();
    if (op == "adb") {
      Adb::Options o;
      o.where = {adb::Linux, [dir](const char *n) { return !strcmp(n, "ADB") ? dir + "/adb" : std::string(); }, "/nohome", dir, "", file, {}};
      o.exists = file, o.port = 1;
      o.found = [say] { say(true); };
      adbs[dir] = std::make_unique<Adb>(loop, o);
      if (adbs[dir]->available()) say(true);
    } else if (op == "make") {
      Scrcpy::Hooks h;
      const auto ev = [say](const char *k, Json v) { say(Json::List{k, std::move(v)}); };
      const auto frame = [ev](const char *k) {
        return [ev, k](Scrcpy::Frame &&f) { ev(k, Json{{"config", f.config}, {"key", f.key}, {"pts", double(f.pts)}, {"size", f.data.size()}, {"sum", sha256Hex(f.data)}}); };
      };
      h.ready = [ev] { ev("ready", {}); };
      h.name = [ev](const std::string &s) { ev("name", s); };
      h.clipboard = [ev](const std::string &s) { ev("clipboard", s); };
      h.size = [ev](uint32_t w, uint32_t h) { ev("size", Json::List{w, h}); };
      h.video = frame("video"), h.audio = frame("audio");
      h.audioCodec = [ev](uint32_t c) { ev("audioCodec", c); };
      h.closed = [ev](const Scrcpy::Why &w) { ev("closed", of(w)); };
      h.log = [ev](const std::string &s) { ev("log", s); };
      h.relays = {dir + "/vendor/twindesk-relay.jar"};
      // The phone's own TwinDesk (scrcpyown.js): what came over TdStream is in a file by now.
      h.host = m["host"].s();
      if (m["udp"]) h.sound = [ev](const std::string &host, int port, int ms, const std::string &key) {
        ev("sound", Json::List{host, port, ms, key});
        return std::shared_ptr<void>(nullptr, [ev](void *) { ev("unsound", {}); });
      };
      if (m["udp"]) h.take = [ev, &loop, dir](const std::string &host, int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone) {
        ev("take", Json::List{host, port, key.size()});
        loop.after(200, [bytes, dir] {
          std::ifstream f(dir + "/udp.bin", std::ios::binary);
          bytes(std::string(std::istreambuf_iterator<char>(f), {}));
        });
        loop.after(500, gone);
        struct Line final : PhoneLine {
          std::function<void(const char *, const Json &)> ev;
          ~Line() override { ev("untaken", {}); }
          void tell(std::string_view b) override { ev("line", js::base64(b)); }
        };
        const auto line = std::make_shared<Line>();
        line->ev = [ev](const char *k, const Json &v) { ev(k, v); };
        return line;
      };
      sessions[n] = std::make_unique<Scrcpy>(loop, *adbs.at(dir), m["serial"].s(), Scrcpy::options(m["opts"]), h);
      ev("id", sessions[n]->id());
    } else if (op == "start") sessions.at(n)->start([say](const Scrcpy::Why *e) { say(e ? of(*e) : Json(true)); });
    else if (op == "tell") {
      for (const Json &x : m["calls"].list()) tell(*sessions.at(n), x.at(0).s(), x.at(1));
      say(true);
    } else if (op == "stop") sessions.at(n)->stop(), say(true);
    else if (op == "drop") sessions.erase(n), say(true);
    else if (op == "cameras" || op == "listCameras") {
      const auto told = [say](const std::vector<Scrcpy::Camera> &l) {
        Json o = Json::List{};
        for (const auto &c : l) {
          Json s = Json::List{};
          for (const auto &x : c.sizes) s.push(x);
          o.push(Json{{"id", c.id}, {"facing", c.facing}, {"sizes", s}});
        }
        say(o);
      };
      op == "cameras" ? told(Scrcpy::cameras(m["text"].s())) : Scrcpy::listCameras(loop, *adbs.at(dir), m["serial"].s(), told);
    } else if (op == "hand") say(hand(m["steps"]));
    else if (op == "keys") {
      android::KeyState k;
      Json o = Json::List{};
      for (const Json &x : m["steps"].list()) {
        if (x.at(0).s().empty()) k.clear();
        const auto e = k.event(x.at(0).s(), x.at(1).yes());
        o.push(Json::List{e.keycode, e.meta, k.meta()});
      }
      say(o);
    } else if (op == "modes") {
      const Json &ph = m["ph"];
      const auto is = [&](const char *k) { return m[k].yes(); };
      Json caps = Json::List{};
      for (const auto &c : phonemodes::caps(m["info"])) caps.push(c);
      Json o = Json::List{phonemodes::need(ph, is("known"), is("setup"), is("adbOnly")), caps};
      for (const auto x : {phonemodes::inputPicked(ph), phonemodes::picked(ph, "mirror"), phonemodes::picked(ph, "soundVia")}) o.push(phonemodes::name(x)), o.push(phonemodes::name(phonemodes::resolve(x, is("ready"), is("nativeOk"))));
      say(o);
    }
  });
  return 0;
}
