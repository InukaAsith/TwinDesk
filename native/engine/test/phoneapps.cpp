// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{phoneapps,nativescreen}.cpp for phoneapps.js: a question a line in, the answer out.
#include "../nativescreen.h"
#include "../phoneapps.h"
#include "../js.h"
#include "hand.h"
#include <iostream>
#include <list>

using namespace td;

int main() {
  Hand clock;
  Json said = Json::List{};
  const auto say = [&](Json v) { said.push(std::move(v)); };
  std::optional<phoneapps::Shape> shape;
  std::list<std::function<void(const Json &)>> asked;
  bool live = true;
  NativeScreens all;
  std::map<int, std::unique_ptr<NativeScreen>> screens;
  std::map<int, int> streams;
  Json peer;
  const auto wh = [](std::pair<int, int> p) { return Json(Json::List{p.first, p.second}); };
  std::string line;
  while (std::getline(std::cin, line)) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    const std::string &what = m.at(0).s();
    const Json &a = m.at(1), &b = m.at(2), &c = m.at(3);
    said = Json::List{};
    if (what == "key") {
      const auto k = phoneapps::parseKey(a.s());
      say(k ? Json{{"pkg", k->pkg}, {"user", k->user}} : Json());
    }
    if (what == "users") say(phoneapps::parseUsers(a.s(), b.s()));
    if (what == "activities") for (const auto &s : phoneapps::parseActivities(a.s())) say(s);
    if (what == "profiles") say(phoneapps::cleanProfiles(a));
    if (what == "find") say(phoneapps::find(a["apps"], a["users"], a["profiles"], b.s(), [](const std::string &s) { return "<" + s + ">"; }));
    if (what == "size") say(wh(phoneapps::size(a.num(), b.num())));
    if (what == "display") {
      const auto d = phoneapps::displayId(a.s());
      say(d ? Json(*d) : Json());
    }
    if (what == "shape") shape.emplace(std::make_pair(a.num(), b.num()));
    if (what == "sized") {
      std::optional<phoneapps::Shape::Box> w;
      if (m.at(4)) w = {m.at(4).at(0).i(), m.at(4).at(1).i(), m.at(4).at(2).i(), m.at(4).at(3).i()};
      const auto to = shape->sized(a.num(), b.num(), c.yes(), w);
      say(to ? Json(Json::List{to->x, to->y, to->w, to->h}) : Json());
    }
    if (what == "resized") say(wh(shape->resized(a)));
    if (what == "start") {
      asked.clear(), live = true;
      phoneapps::Start s;
      s.app = a["app"].s(), s.maker = a["maker"].s();
      if (a["display"].kind() == Json::Number) s.display = a["display"].i();
      s.scrcpy = [&](const std::string &app) { say(Json::List{"scrcpy", app}); };
      if (a["adb"].yes()) s.shell = [&](const std::string &l, int ms, Adb::Done done) {
        say(Json::List{"shell", l, ms});
        asked.push_back([done](const Json &r) { done({r["code"].i(), r["out"].s(), r["err"].s()}); });
      };
      s.live = [&] { return live; };
      s.fail = [&](const std::string &k) { say(Json::List{"fail", k}); };
      phoneapps::start(std::move(s));
    }
    if (what == "live") live = a.yes();
    if (what == "answer" && !asked.empty()) {
      const auto fn = std::move(asked.front());
      asked.pop_front(), fn(a);
    }
    // the phone's own screen
    if (what == "peer") peer = a;
    if (what == "pass") clock.pass(a.i());
    if (what == "all") all.state(a);
    if (what == "closeAll") all.closeAll();
    const int n = a.i();
    if (what == "open") {
      NativeScreen::Hooks h;
      h.peer = [&]() -> std::optional<NativeScreen::Peer> {
        if (!peer) return std::nullopt;
        return NativeScreen::Peer{peer["os"].s(), peer["transport"].is("ble")};
      };
      h.send = [&](const Json &v) { say(Json::List{"send", v}); };
      h.airplay = [&] { return std::make_pair(peer["airplay"].s(), false); };
      h.waiting = [&, n] { say(Json::List{n, "waiting"}); };
      h.size = [&, n](uint32_t w, uint32_t t) { say(Json::List{n, "size", double(w), double(t)}); };
      h.video = [&, n](Scrcpy::Frame &&f) { say(Json::List{n, "video", f.config, f.key, double(f.pts), js::base64(f.data)}); };
      h.closed = [&, n](const Scrcpy::Why &w) { say(Json::List{n, "closed", w.text, w.key}); };
      NativeScreen::Options o;
      o.maxSize = b["maxSize"].i(), o.videoBitRate = b["videoBitRate"].i(), o.maxFps = b["maxFps"].i();
      screens[n] = std::make_unique<NativeScreen>(clock, all, o, std::move(h), c.s());
      screens[n]->start([&, n](const Scrcpy::Why *w) { say(w ? Json(Json::List{n, "failed", w->text}) : Json(Json::List{n, "started"})); });
    }
    NativeScreen *s = screens.count(n) ? screens[n].get() : nullptr;
    if (what == "stop") s->stop();
    if (what == "stream") {
      if (NativeScreen *f = all.find(b.s())) streams[n] = f->stream([&, n] { say(Json::List{n, "dropped"}); });
      else say(403);
    }
    if (what == "feed") if (!s->feed(streams[n], js::unbase64(b.s()))) say(Json::List{n, "dropped"});
    if (what == "end") s->end(streams[n]);
    if (what == "touch") s->touch(b.at(0).i(), b.at(1).i(), b.at(2).num(), b.at(3).num(), b.at(4).num(), b.at(5).num());
    if (what == "mouse") s->mouse(b.at(0).i(), b.at(1).num(), b.at(2).num(), b.at(3).num(), b.at(4).num(), b.at(5).i(), b.at(6).i());
    if (what == "scroll") s->scroll(b.at(0).num(), b.at(1).num(), b.at(2).num(), b.at(3).num(), b.at(4).num(), b.at(5).num());
    if (what == "tap") s->tap(b.i(), c.i());
    if (what == "back") s->backOrScreenOn(b.i());
    if (what == "simple") s->simple(Scrcpy::Simple(b.i()));
    std::cout << said.text() << '\n';
  }
}
