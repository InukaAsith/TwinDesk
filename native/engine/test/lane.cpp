// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ input lane (lane.cpp) for lane.js: told what to do a line at a time, says what happened. With a folder that has
// a certificate: a whole session instead, the C++ link and server, with the lane they agree on.
#include "../crypto.h"
#include "../lane.h"
#include "../link.h"
#include "../server.h"
#include "lines.h"
#include <fstream>
#include <iostream>

using namespace td;

static void say(const Json &m) { std::cout << m.text() << std::endl; }

static int words(Loop &loop) {
  std::map<std::string, LanePtr> lanes;
  std::string partner;
  uint32_t route = 0;
  double speed = 1;
  bool ble = false;
  LanePool pool(loop);
  const auto of = [&](const std::string &id) {
    const auto x = lanes.find(id);
    return x == lanes.end() ? nullptr : x->second;
  };
  LaneMesh mesh({
    [&](const std::string &id) { const LanePtr l = of(id); return l && l->started() && !ble ? l : nullptr; }, of,
    [&] { return partner; }, [&] { return route; },
    [&](double dx, double dy, const std::string &id) { say(Json::List{"move", id, dx, dy}); },
    [&](const Json &m, const std::string &id) { say(Json::List{"deliver", id, m}); },
    [&] { return speed; },
  });
  const LaneDrive::Send wss = [](const Json &m) { say(Json::List{"wss", m}); };
  const auto ears = [&](const std::string &id) {
    lanes[id]->onUp = [id] { say(Json::List{"up", id}); };
    lanes[id]->onDown = [id] { say(Json::List{"down", id}); };
    Lane::pads(lanes[id]->id(), [&loop, id](uint32_t n, const std::string &b) { // on tdfast's thread
      Json l = Json::List{"pad", id, double(n)};
      for (const char c : b) l.push(int(uint8_t(c)));
      loop.post([l] { say(l); });
    });
  };
  lines(loop, [&](const std::string &line) {
    Json m;
    Json::parse(line, m);
    const std::string &op = m["op"].s(), &id = m["id"].s();
    const uint32_t r = uint32_t(m["route"].num());
    if (op == "new") lanes[id] = std::make_shared<Lane>(loop), ears(id);
    else if (op == "hello") say(Json::List{"hello", lanes[id]->helloField()});
    else if (op == "offer") {
      Json f;
      if (const LanePtr l = pool.offer(m["il"], m["ip"].s(), f)) lanes[id] = l, ears(id), mesh.attach(id);
      say(Json::List{"offer", f});
    } else if (op == "accept") say(Json::List{"accept", lanes[id]->accept(m["il"], m["ip"].s())}), mesh.attach(id);
    else if (op == "stop") lanes[id]->stop();
    else if (op == "close") lanes[id]->stop(), mesh.forget(id), lanes.erase(id);
    else if (op == "tcp") Lane::tcpOnly(m["on"].yes());
    else if (op == "ble") ble = m["on"].yes();
    else if (op == "take") partner = id, route = r, speed = m["speed"].num(1), mesh.take(id, r);
    else if (op == "home") mesh.home(partner), route = 0, partner.clear();
    else if (op == "hold") mesh.hold(partner, m["on"].yes());
    else if (op == "wire") say(Json::List{"wired", mesh.wire(m["m"], id)});
    else if (op == "drive") partner = id, mesh.drive.reset(r);
    else if (op == "idle") mesh.drive.idle(), partner.clear();
    else if (op == "move") {
      if (!mesh.drive.move(m["dx"].num(), m["dy"].num(), wss)) say(Json::List{"plain"});
    } else if (op == "event") mesh.drive.event(m["m"], wss);
    else if (op == "pad") {
      std::string b;
      for (const Json &x : m["b"].list()) b += char(x.i());
      say(Json::List{"padSent", Lane::pad(lanes[id]->id(), uint32_t(m["n"].num()), b)});
    } else if (op == "active") mesh.active(m["on"].yes());
    else if (op == "sync") say(Json::List{"sync", m["n"], mesh.rtt() >= 0, mesh.drive.quiet()});
  });
  return 0;
}

// Hello, welcome, the lane both ways, and its end with the session.
static int session(Loop &loop, const std::string &dir, const std::string &fp, bool wants) {
  const auto file = [&](const char *n) {
    std::ifstream f(dir + n, std::ios::binary);
    return std::string((std::istreambuf_iterator<char>(f)), {});
  };
  Quiet quiet(loop);
  LanePool pool(loop);
  LanePtr host, guest = std::make_shared<Lane>(loop);
  std::unique_ptr<Server> server;
  std::unique_ptr<Link> link;
  int ups = 0, bad = 1;
  const auto finish = [&](int b) { bad = b, loop.stop(); };
  double x = 0;
  bool clicked = false;
  const auto check = [&] { // both up: a click and two moves from the guest, on the lane
    if (++ups < 2) return;
    host->onMove = [&](double dx, double) {
      x += dx;
      if (x != 9) return;
      if (!clicked) return finish(3); // the second one waits for the click
      host->onDown = [&] { finish(guest->started() ? 4 : 0); };
      guest->onDown = [&] { say(Json::List{"guest down"}); };
      loop.post([&] { link->disconnect(); });
    };
    host->onEvent = [&](const Json &m) {
      if (clicked) return; // sent again, in case it was lost
      if (!m["t"].is("k.md") || !m["es"].is(1)) return finish(2);
      clicked = true, host->done(1);
    };
    host->driven(1, 1);
    guest->route(1);
    Lane::Totals t;
    guest->move(4, 0, t);
    guest->event("{\"t\":\"k.md\"}", guest->fence(t));
    guest->move(5, 0, t);
  };
  Server::Hooks h;
  h.preauth = [&](const SessionPtr &c, const Json &m) {
    if (!m["t"].is("hello")) return;
    c->ilWanted = m["il"];
    server->authenticate(c, {"GUEST", "Guest", "linux"}, Json{{"t", "welcome"}, {"macId", "HOST"}, {"macName", "Host"}, {"os", "linux"}}, nullptr);
  };
  h.ilOffer = [&](const SessionPtr &c) {
    Json f;
    host = pool.offer(c->ilWanted, c->address, f);
    if (host) host->onUp = check;
    return f;
  };
  h.closed = [&](const SessionPtr &, bool) { if (host) host->stop(); };
  h.randomHex = randomHex;
  h.listening = [&] {
    Link::Options o;
    o.id = "GUEST", o.name = "Guest";
    o.load = [&, port = server->port()] { return Json{{"macId", "HOST"}, {"macName", "Host"}, {"address", "127.0.0.1"}, {"port", port}, {"fp", fp}, {"token", "a1"}, {"os", "linux"}}; };
    o.save = [](const Json &) {};
    o.clear = [] {};
    o.resolve = [](const std::string &) { return Json(); };
    o.blocked = [] { return false; };
    o.hello = [&](Json &m, bool ble) { if (const Json f = ble || !wants ? Json() : guest->helloField()) m.set("il", f); };
    link = std::make_unique<Link>(loop, quiet, o);
    link->on("welcome", [&](const Json &m) {
      const bool on = !link->ble() && guest->accept(m["il"], link->pairing()["address"].s());
      if (on != wants || m.has("il") != wants) finish(5);
      else if (!on) finish(guest->started() || host ? 6 : 0);
    });
    link->on("closed", [&](const Json &) { guest->stop(); });
    guest->onUp = check;
    link->start();
  };
  server = std::make_unique<Server>(loop, quiet, file("/key.pem"), file("/cert.pem"), 0, "computer", h);
  server->listen();
  loop.after(8000, [&] { finish(7); });
  loop.run();
  if (host) host->onDown = nullptr;
  if (guest) guest->onDown = nullptr;
  link = nullptr, server->current = nullptr;
  say(Json::List{"session", bad});
  return bad;
}

int main(int n, char **argv) {
  Loop loop;
  return n > 3 ? session(loop, argv[1], argv[2], std::string(argv[3]) == "il") : words(loop);
}
