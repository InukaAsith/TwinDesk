// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One of the two computers of both.js: the C++ engine's session (server and pairing, or link) with Share screen on it.
//   both-test host <folder with key.pem, cert.pem, fp> <tdscreen>   |   both-test guest - <tdscreen>
//   both-test alone - <tdscreen>: no session, what it would send is said and `hear` is what comes (today.js)
// Told what to do a line at a time; says what happened.
#include "../../engine/crypto.h"
#include "../../engine/link.h"
#include "../../engine/role.h"
#include "../../engine/screens.h"
#include "../../engine/server.h"
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

using namespace td;

static std::string file(const std::string &p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), {});
}

int main(int, char **argv) {
  const bool host = std::string(argv[1]) == "host", alone = std::string(argv[1]) == "alone";
  const std::string dir = argv[2], program = argv[3];
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Loop loop;
  {
    Quiet quiet(loop);
    std::unique_ptr<Pairing> pairing;
    std::unique_ptr<Server> server;
    std::unique_ptr<Link> link;
    std::unique_ptr<Screens> screens;
    Json paired;
    bool has = true, there = false; // TdStream here; and there
    PcScreen::Config cfg;
    std::string last, sound; // sound: the source that goes with the screen
    bool mute = false;
    RoleSwap in, out; // linux/peer.js: the one that hosts

    Screens::Hooks s;
    s.connected = [&] { return alone ? there : host ? server && server->current && server->current->authed : link && link->authed(); };
    s.tds = [&] { return !alone && has && (host ? server->current && server->current->tds : there); };
    s.address = [&] { return host ? server->current ? server->current->address : "" : paired["address"].s(); };
    s.transport = [&]() -> std::string { return (host ? server && server->current && std::static_pointer_cast<Session>(server->current)->ble : link && link->ble()) ? "ble" : "ip"; };
    bool android = false; // a phone in full screen, that may ask for more detail
    s.peerOs = [&] { return android ? "android" : "linux"; };
    s.screenSocket = [&]() -> const void * { return &android; };
    s.peerName = [&] { return host ? "Guest" : "Host"; };
    s.send = [&](const Json &m) {
      say(Json::List{"sent", m});
      if (host) for (const Json &x : out(m)) server->sendToClient(x);
      else if (link) link->send(m);
    };
    s.inputAllowed = [] { return true; };
    s.input = [&](const Json &m, const ScreenRect &) { say(Json::List{"input", m}); };
    s.config = [&] { return cfg; };
    bool viaRtc = false; // Receive screen's own
    s.viaRtc = [&] { return viaRtc; };
    s.field = [](std::function<void(bool)> fn) { fn(true); };
    s.windowState = [&](int n, const std::string &status, const std::string &error) { say(Json::List{"window", Json{{"session", n}, {"status", status}, {"error", error}}}); };
    s.windowStats = [&](int, const Json &m) { say(Json::List{"window", m}); };
    std::string kdeCapture;
    s.kdeCapture = [&] { return kdeCapture; };
    s.sound = [&](auto fn) { fn(sound, ""); };
    s.playing = [&] { return Json{{"on", !mute}, {"volume", 1}}; };
    s.log = [&](const std::string &t) { say(Json::List{"log", t}); };
    s.change = [&] {
      if (!screens) return;
      const std::string t = Json(Json::List{"view", screens->view()}).text();
      if (t != last) std::cout << (last = t) << std::endl;
    };

    if (host) {
      Server::Hooks h;
      h.preauth = [&](const SessionPtr &c, const Json &m) { pairing->message(c, m); };
      h.client = [&](const SessionPtr &c) { pairing->rememberReturn(c), android = c->os == "android", in = out = {}, in.name = out.name = c->name, say(Json::List{"connected"}), screens->welcome(); };
      h.closed = [&](const SessionPtr &c, bool) {
        pairing->closed(c);
        if (c->authed) screens->closed();
      };
      h.message = [&](const Json &m, const SessionPtr &, const SockPtr &) { for (const Json &x : in(m)) if (Screens::ours(x)) screens->message(x); };
      h.transport = [&](const SessionPtr &) { screens->transport(); };
      h.welcome = [&](const SessionPtr &c, Json &w) { if (has && c->tds) w.set("tds", 1); };
      h.noreclaim = [&](const std::string &id) { pairing->clearReturn(id); };
      h.listening = [&] { say(Json::List{"listening", server->port()}); };
      h.randomHex = randomHex;
      server = std::make_unique<Server>(loop, quiet, file(dir + "/key.pem"), file(dir + "/cert.pem"), 0, "computer", h);
      Pairing::Hooks p;
      p.change = [] {};
      p.request = [&] { say(Json::List{"request", pairing->pendingView()}); };
      p.busy = p.keep = [] { return false; };
      p.yieldTo = [] {};
      p.randomHex = randomHex;
      pairing = std::make_unique<Pairing>(*server, loop, Store(dir), Pairing::Host{"HOST", "Host", file(dir + "/fp"), "linux", "computer"}, p);
    } else if (!alone) {
      Link::Options o;
      o.id = "GUEST", o.name = "Guest";
      o.load = [&] { return paired; };
      o.save = [&](const Json &p) { paired = p; };
      o.clear = [&] { paired = Json(); };
      o.resolve = [](const std::string &) { return Json(); };
      o.blocked = o.busy = o.partner = o.tailnet = [] { return false; };
      o.hello = [&](Json &m, bool) { if (has) m.set("tds", 1); };
      link = std::make_unique<Link>(loop, quiet, o);
      link->on("welcome", [&](const Json &m) { there = m["tds"].is(1), say(Json::List{"connected"}), screens->welcome(); });
      link->on("closed", [&](const Json &) { screens->closed(); });
      link->on("transport", [&](const Json &) { screens->transport(); });
      for (const char *t : {"tds.offer", "tds.answer", "tds.stop", "tds.leave", "screen.state", "screen.policy", "screen.ctl", "stream.info", "stream.stop", "stream.input", "in.move", "rtc.offer", "rtc.ice", "rtc.detail", "rtc2.answer", "rtc2.ice"}) link->on(t, [&](const Json &m) { screens->message(m); });
      link->onState([&, was = std::string()]() mutable {
        const auto *p = link->pairState();
        if (p && p->phase + p->code != was) was = p->phase + p->code, say(Json::List{"pair", p->phase, p->code});
      });
    }
    screens = std::make_unique<Screens>(loop, program, s);
    if (host) server->listen();
    else if (link) link->start();

    std::string lines;
    fcntl(0, F_SETFL, O_NONBLOCK);
    loop.watch(0, false, [&](bool, bool) {
      char b[65536];
      const ssize_t n = read(0, b, sizeof b);
      if (n == 0) return loop.stop();
      if (n > 0) lines.append(b, size_t(n));
      for (size_t e; (e = lines.find('\n')) != std::string::npos; lines.erase(0, e + 1)) {
        Json m;
        Json::parse(lines.substr(0, e), m);
        const std::string &op = m["op"].s();
        if (op == "has") has = m["on"].yes();
        else if (op == "pair") link->startPairing({"127.0.0.1", "Host", "HOST", "", m["port"].i()});
        else if (op == "confirm") link->confirmCode();
        else if (op == "respond") pairing->respond(true);
        else if (op == "open") screens->screen().open();
        else if (op == "close") screens->screen().close();
        else if (op == "mode") screens->pcScreen().setMode(m["mode"].s());
        else if (op == "android") android = m["on"].yes();
        else if (op == "welcome") there = true, screens->welcome();
        else if (op == "closed") there = false, screens->closed();
        else if (op == "disconnect") link->disconnect();
        else if (op == "connect") link->connect();
        else if (op == "config") {
          if (m.has("maxHeight")) cfg.maxHeight = m["maxHeight"].i();
          if (m.has("codec")) cfg.codec = m["codec"].s();
          if (m.has("sound")) sound = m["sound"].s(), cfg.sound = !sound.empty();
          if (m.has("mute")) mute = m["mute"].yes(), screens->applyAudio();
          if (m.has("steady")) cfg.steady = m["steady"].yes();
          if (m.has("webrtc")) cfg.webrtc = m["webrtc"].yes();
          if (m.has("viaRtc")) viaRtc = m["viaRtc"].yes(), screens->screen().wayChanged();
          screens->pcScreen().apply();
        }
        else if (op == "window") kdeCapture = m["o"]["kdeCapture"].s(), say(Json::List{"started", screens->window(m["o"])});
        else if (op == "geometry") screens->windowGeometry(m["session"].i(), m["info"]);
        else if (op == "inset") screens->windowInset(m["session"].i(), m["inset"]);
        else if (op == "stop") screens->windowStop(m["session"].i());
        else if (op == "hear") screens->message(m["m"], &android); // as if the other side had said it
      }
    });
    loop.run();
    loop.unwatch(0);
    screens.reset();
    if (server) server->current = nullptr;
  }
  return 0;
}
