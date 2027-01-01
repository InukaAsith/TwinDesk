// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{airplay,airplaynet,airplaykeys,playfair}.cpp for airplay.js. "pure": a question a line, an answer a line.
// With a folder: a receiver on a port of its own, what happens to it a line each, told what to do on stdin.
#include "../airplay.h"
#include "../crypto.h"
#include "../js.h"
#include "hand.h"
#include <iostream>
#include <thread>

using namespace td;
using namespace td::airplay;

namespace {
Json json(const Plist &p, int &room) { // as airplay.js writes one
  if (--room < 0) return "…";
  switch (p.kind) {
  case Plist::Null: return Json();
  case Plist::Bool: return p.whole != 0;
  case Plist::Int: return Json(double(p.whole));
  case Plist::Big: return Json{{"big", std::to_string(p.whole)}};
  case Plist::Real: return Json{{"n", Json::number(p.real)}};
  case Plist::Date: return Json{{"date", Json::number(std::trunc(p.real * 1000))}};
  case Plist::Data: return Json{{"data", toHex(p.text)}};
  case Plist::String: return p.text;
  case Plist::Array: {
    Json l = Json::List{};
    for (const auto &x : p.list) l.push(json(*x, room));
    return l;
  }
  default: {
    Json l = Json::List{};
    for (const auto &[k, v] : p.map) l.push(Json::List{k, json(*v, room)});
    return Json{{"dict", l}};
  }
  }
}
Json pure(const Json &m) {
  const Json &op = m.at(0);
  if (op.is("plist")) {
    try {
      const auto p = parsePlist(unhex(m.at(1).s()));
      int room = 3000;
      const Json v = json(*p, room);
      return Json::List{v, room > 0 ? toHex(buildPlist(*p)) : ""};
    } catch (const std::exception &) { return "bad"; }
  }
  if (op.is("dmap")) {
    const Meta t = dmapMeta(unhex(m.at(1).s()));
    return Json::List{t.title, t.artist, t.album};
  }
  if (op.is("srv")) return srvPort(unhex(m.at(1).s()), m.at(2).s());
  if (op.is("fp")) {
    FairPlay f;
    Json l = Json::List{};
    for (const Json &b : m.at(1).list()) { const auto r = f.setup(unhex(b.s())); l.push(r ? Json(toHex(*r)) : Json()); }
    try { l.push(toHex(f.decrypt(unhex(m.at(2).s())))); } catch (const std::exception &) { l.push("bad"); }
    return l;
  }
  const auto txt = [](const Json &j) { Txt t; for (const auto &[k, v] : j.map()) t.emplace_back(k, v.s()); return t; };
  const Records r{m.at(1)["name"].s(), m.at(1)["host"].s(), m.at(1)["raopName"].s(), m.at(1)["port"].i(), txt(m.at(1)["airplayTxt"]), txt(m.at(1)["raopTxt"])};
  if (op.is("hello")) return Json::List{toHex(r.hello(m.at(2).s())), toHex(r.goodbye(m.at(2).s()))};
  std::vector<Near> l;
  for (const Json &i : m.at(5).list()) l.push_back({i["address"].s(), i["netmask"].s()});
  Json o = Json::List{};
  for (const auto &s : r.answer(unhex(m.at(2).s()), m.at(3).s(), m.at(4).i(), l)) o.push(Json::List{toHex(s.bytes), s.by, s.to, s.port});
  return o;
}
} // namespace

int main(int argc, char **argv) {
  std::string line;
  if (argc > 1 && std::string(argv[1]) == "pure") {
    while (std::getline(std::cin, line)) if (Json m; Json::parse(line, m)) std::cout << pure(m).text() << std::endl;
    return 0;
  }
  if (argc < 2) return 1;
  Loop loop;
  const auto say = [](Json::List l) { std::cout << Json(std::move(l)).text() << "\n" << std::flush; };
  Receiver::Hooks h;
  h.session = [&](const Info &i) { say({"session", i.name, i.model, i.ip, i.mirroring}); };
  h.config = [&](const std::string &a, const std::string &c, int w, int t) { say({"config", toHex(a), c, w, t}); };
  h.frame = [&](std::string d, bool key) { say({"frame", sha256Hex(d), key}); };
  h.audio = [&](int ct, int spf, std::string d, int seq) { say({"audio", ct, spf, toHex(d), seq}); };
  h.volume = [&](double db) { say({"volume", Json::number(db)}); };
  h.meta = [&](const Meta &t) { say({"meta", t.title, t.artist, t.album}); };
  h.art = [&](const std::string &d, const std::string &t) { d.empty() ? say({"art"}) : say({"art", toHex(d), t}); };
  h.progress = [&](double p, double d) { say({"progress", p, d}); };
  h.flush = [&] { say({"flush"}); }, h.end = [&] { say({"end"}); };
  std::unique_ptr<Receiver> rx;
  h.change = [&] { if (rx) { const Json v = rx->view(); say({"change", v["on"], v["error"], v["name"], v["session"]["name"], v["port"].num() > 0}); } };
  Receiver::Options o;
  o.name = "Test PC", o.dir = argv[1], o.port = 0, o.advertise = false;
  rx = std::make_unique<Receiver>(loop, o, h);
  rx->start();
  say({"port", rx->view()["port"]});
  std::thread in([&] {
    std::string s;
    while (std::getline(std::cin, s)) loop.post([&, s] {
      if (s == "end") rx->end();
      else if (s == "stop") rx->stop();
      else if (s == "music" || s == "nomusic") rx->allowMusic = s == "music";
      say({"did", s});
    });
    loop.stop();
  });
  loop.run();
  rx.reset();
  loop.after(1200, [&] { loop.stop(); });
  loop.run();
  in.join();
  return 0;
}
