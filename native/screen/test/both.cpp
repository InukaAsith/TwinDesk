// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One of the two computers of both.js: the C++ engine's session (server and pairing, or link) with Share screen on it.
//   both-test host <folder with key.pem, cert.pem, fp> <tdscreen>   |   both-test guest - <tdscreen>
// Told what to do a line at a time; says what happened.
#include "../../engine/crypto.h"
#include "../../engine/link.h"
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
  const bool host = std::string(argv[1]) == "host";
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
    Sharing::Config cfg;
    std::string last;

    Screens::Hooks s;
    s.connected = [&] { return host ? server && server->current && server->current->authed : link && link->authed(); };
    s.tds = [&] { return has && (host ? server->current && server->current->tds : there); };
    s.address = [&] { return host ? server->current ? server->current->address : "" : paired["address"].s(); };
    s.transport = [&]() -> std::string { return (host ? server && server->current && std::static_pointer_cast<Session>(server->current)->ble : link && link->ble()) ? "ble" : "ip"; };
    s.peerOs = [] { return "linux"; };
    s.peerName = [&] { return host ? "Guest" : "Host"; };
    s.send = [&](const Json &m) {
      say(Json::List{"sent", m});
      if (host) server->sendToClient(m);
      else link->send(m);
    };
    s.config = [&] { return cfg; };
    s.log = [&](const std::string &t) { say(Json::List{"log", t}); };
    s.change = [&] {
      if (!screens) return;
      const std::string t = Json(Json::List{"view", screens->view()}).text();
      if (t != last) std::cout << (last = t) << std::endl;
    };

    if (host) {
      Server::Hooks h;
      h.preauth = [&](const SessionPtr &c, const Json &m) { pairing->message(c, m); };
      h.client = [&](const SessionPtr &c) { pairing->rememberReturn(c), say(Json::List{"connected"}), screens->welcome(); };
      h.closed = [&](const SessionPtr &c, bool) {
        pairing->closed(c);
        if (c->authed) screens->closed();
      };
      h.message = [&](const Json &m, const SessionPtr &, const SockPtr &) { if (Screens::ours(m)) screens->message(m); };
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
    } else {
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
      for (const char *t : {"tds.offer", "tds.answer", "tds.stop", "tds.leave", "screen.state", "screen.policy", "screen.ctl", "stream.info", "stream.stop", "stream.input", "in.move"}) link->on(t, [&](const Json &m) { screens->message(m); });
      link->onState([&, was = std::string()]() mutable {
        const auto *p = link->pairState();
        if (p && p->phase + p->code != was) was = p->phase + p->code, say(Json::List{"pair", p->phase, p->code});
      });
    }
    screens = std::make_unique<Screens>(loop, program, s);
    if (host) server->listen();
    else link->start();

    std::string in;
    fcntl(0, F_SETFL, O_NONBLOCK);
    loop.watch(0, false, [&](bool, bool) {
      char b[65536];
      const ssize_t n = read(0, b, sizeof b);
      if (n == 0) return loop.stop();
      if (n > 0) in.append(b, size_t(n));
      for (size_t e; (e = in.find('\n')) != std::string::npos; in.erase(0, e + 1)) {
        Json m;
        Json::parse(in.substr(0, e), m);
        const std::string &op = m["op"].s();
        if (op == "has") has = m["on"].yes();
        else if (op == "pair") link->startPairing({"127.0.0.1", "Host", "HOST", "", m["port"].i()});
        else if (op == "confirm") link->confirmCode();
        else if (op == "respond") pairing->respond(true);
        else if (op == "open") screens->watching().open();
        else if (op == "close") screens->watching().close();
        else if (op == "mode") screens->sharing().setMode(m["mode"].s());
        else if (op == "disconnect") link->disconnect();
        else if (op == "connect") link->connect();
        else if (op == "config") cfg.maxHeight = m["maxHeight"].i(), screens->sharing().apply();
        else if (op == "hear") screens->message(m["m"]); // as if the other side had said it
      }
    });
    loop.run();
    loop.unwatch(0);
    screens.reset();
    if (server) server->current = nullptr;
  }
  return 0;
}
