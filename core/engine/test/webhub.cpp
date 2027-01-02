// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// webhub.cpp with everything around it made up, for webhub.js: [op, …] on stdin, what it does as lines on stdout.
#include "../https.h"
#include "../webhub.h"
#include <iostream>
using namespace td;

int main(int argc, char **argv) {
  if (argc < 6) return 2;
  Loop loop;
  const auto say = [](Json j) { std::cout << j.text() << std::endl; };
  Json self, cfg, dev = Json{{"volume", 0.5}}, media = Json{{"title", "Song"}, {"playing", true}}, smb;
  std::string clip;
  bool extend = true, flick = true, readable = true;
  {
    Net net;
    Disk disk(loop);
    WebHub::Hooks h;
    h.self = [&] { return self; };
    h.cfg = [&] { return cfg; };
    h.receivedDir = [&] { return std::string(argv[2]); };
    h.readClip = [&](std::function<void(const std::string *)> fn) { loop.post([&, fn] { fn(readable ? &clip : nullptr); }); };
    h.writeClip = [&](const std::string &t) { clip = t, say(Json::List{"write", t}); };
    h.received = [&](const std::string &p, const Json &d, const Json &i) { (void)i, say(Json::List{"received", p, d["name"]}); };
    h.say = [&](const std::string &a, const std::string &b) { say(Json::List{"say", a, b}); };
    h.change = [] {};
    h.image = [&](const std::string &p, const Json &d) { say(Json::List{"image", p, d["name"]}); };
    h.wantNotifs = [&](bool on) { say(Json::List{"want", on}); };
    h.devCan = [] { return Json{{"ring", true}, {"lock", false}}; };
    h.devState = [&](std::function<void(Json)> fn) { fn(dev); };
    h.devDo = [&](const Json &m, std::function<void(const std::string &)> fn) { say(Json::List{"do", m}), fn(m["do"].is("lock") ? "It can’t be locked" : ""); };
    h.smb = [&] { return smb; };
    h.media = [&] { return media; };
    h.mediaDo = [&](const std::string &c) { say(Json::List{"media", c}); };
    h.flickOn = [&] { return flick; };
    h.flick = [&](const Json *m, const std::string &d) { say(Json::List{"flick", m ? *m : Json(), d}); };
    h.extendable = [&] { return extend; };
    h.touch = true;
    h.log = [](const std::string &s) { std::cerr << s << std::endl; };
    WebHub::Capture c;
    c.start = [&](const Json &o) { say(Json::List{"cap.start", o}); };
    c.stop = [&] { say(Json::List{"cap.stop"}); };
    c.remote = [&](const Json &m) { say(Json::List{"cap.remote", m}); };
    std::map<std::string, std::string> holds;
    WebHub::Receiver r;
    r.from = [&](const Json &d, const Json &m, const Json &a) {
      const std::string t = m["t"].s();
      if (t.substr(4) == "offer") holds[t.substr(0, 3)] = d["id"].s();
      say(Json::List{"recv", d["name"], m, a["camera"]});
    };
    r.stopAll = [&] { holds.clear(), say(Json::List{"recv.all"}); };
    r.stopDevice = [&](const std::string &d) {
      for (auto &x : holds) if (x.second == d) x.second.clear();
      say(Json::List{"recv.dev", d});
    };
    r.stop = [&](const std::string &k) { holds[k].clear(), say(Json::List{"recv.stop", k}); };
    r.holder = [&](const std::string &k) { return holds[k]; };
    r.options = [&](const Json &a) { say(Json::List{"recv.opts", a["scrFull"]}); };
    r.view = [&] { return Json{{"cam", holds["cam"]}}; };
    WebHub hub(loop, disk, &net, {std::filesystem::u8path(argv[1]), std::filesystem::u8path(argv[3]), std::filesystem::u8path(argv[4]), std::filesystem::u8path(argv[5]), "linux"}, std::move(h), std::move(c), std::move(r));
    const auto bus = [&](const char *name, WebHub::Bus &b) {
      b.message = [&, name](const Json &m) { say(Json::List{name, m, b.current}); };
      b.closed = [&, name] { say(Json::List{std::string(name) + ".closed", b.current}); };
    };
    bus("remote", hub.remote), bus("input", hub.input);
    WebHub::Apps a;
    a.make = [&] { say(Json::List{"apps.make"}); };
    a.client = [&](const Json &x) { say(Json::List{"apps.client", x}); };
    a.message = [&](const Json &m) { say(Json::List{"apps", m}); };
    a.closed = [&] { say(Json::List{"apps.closed"}); };
    a.shutdown = [&] { say(Json::List{"apps.shutdown"}); };
    WebHub::Plugins p;
    p.message = [&](const Json &m, const std::string &d) { say(Json::List{"plugin", m, d}); };
    p.up = [&](const std::string &d) {
      Json page{{"p", "clock"}, {"title", "Clock"}, {"html", "a b/index.html"}, {"files", Json::List{"x"}}}, pages = Json::List{};
      pages.push(page);
      hub.pluginSend(d, Json{{"t", "plugin.ph"}, {"k", "pages"}, {"pages", pages}, {"scenes", 1}});
    };
    p.down = [&](const std::string &d) { say(Json::List{"plugin.down", d}); };
    p.file = [&](const std::string &, const std::string &, const std::string &name) -> std::optional<WebHub::Plugins::Page> {
      if (name.find("..") != std::string::npos || name == "none") return {};
      return WebHub::Plugins::Page{std::string(argv[2]) + "/../page/" + name, name.size() > 5 && name.substr(name.size() - 5) == ".html"};
    };
    hub.setPlugins(std::move(p));

    std::thread in([&] {
      for (std::string l; std::getline(std::cin, l);) loop.post([&, l] {
        Json q;
        if (!Json::parse(l, q)) return loop.stop();
        const std::string op = q.at(0).s();
        const Json &x = q.at(1), &y = q.at(2);
        if (op == "self") self = x;
        else if (op == "cfg") cfg = x;
        else if (op == "start") hub.start();
        else if (op == "stop") hub.stop();
        else if (op == "view") say(Json::List{"view", hub.view()});
        else if (op == "peers") say(Json::List{"peers", hub.peers(x.s())});
        else if (op == "allow") hub.setAllow(x.s(), y);
        else if (op == "newCode") hub.newCode();
        else if (op == "forget") hub.forget(x.s());
        else if (op == "disconnect") hub.disconnect(x.s());
        else if (op == "rename") hub.rename(x.s(), y);
        else if (op == "stopScreen") hub.stopScreen(x.s());
        else if (op == "text") hub.sendText(x.s(), y.s());
        else if (op == "files") {
          std::vector<std::string> f;
          for (const Json &z : y.list()) f.push_back(z.s());
          hub.sendFiles(x.s(), f, q.at(3).yes());
        } else if (op == "delete") hub.deleteItem(x.s(), y.s());
        else if (op == "clear") hub.clearChat(x.s());
        else if (op == "copy") clip = x.s();
        else if (op == "readable") readable = x.yes();
        else if (op == "notif") hub.notif(x);
        else if (op == "captured") hub.captured(x);
        else if (op == "status") hub.captureStatus(x.s());
        else if (op == "recv") hub.received(x.s(), y);
        else if (op == "media") media = x, hub.mediaChanged();
        else if (op == "smb") smb = x;
        else if (op == "flick") flick = x.yes();
        else if (op == "deck") {
          if (x.yes()) hub.deck([&](const Json &m) { say(Json::List{"deck", m, hub.deckBus().current}); }, [&] { say(Json::List{"deck.closed", hub.deckBus().current}); });
          else hub.deck({}, {});
        } else if (op == "apps") hub.setApps(a);
        else if (op == "appsSend") hub.appsSend(x);
        else if (op == "appsShutdown") hub.appsShutdown();
        else if (op == "pluginSend") say(Json::List{"sent", hub.pluginSend(x.s(), y)});
        else if (op == "sync") say(Json::List{"sync"});
        else if (op == "turn") loop.after(5, [&say] { say(Json::List{"turn"}); });
        else if (op == "roots") https::roots = x.s();
      });
      loop.post([&] { loop.stop(); });
    });
    loop.run();
    in.join();
  }
}
