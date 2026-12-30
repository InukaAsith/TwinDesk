// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ host (server.cpp, pairing.cpp) for server.js: told what to do a line at a time, says what happened.
// host.js is the JavaScript one behind the same words.
#include "../crypto.h"
#include "../server.h"
#include <fcntl.h>
#include <iostream>
#include <sstream>
#include <unistd.h>

using namespace td;

static std::string file(const std::string &p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), {});
}

int main(int, char **argv) { // folder, os, port
  const std::string dir = argv[1], os = argv[2], word = os == "win" ? "PC" : "computer";
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Loop loop;
  {
    Quiet quiet(loop);
    std::unique_ptr<Pairing> pairing;
    std::unique_ptr<Server> server;
    bool fx = false;
    Net net;
    Server::Hooks h;
    h.preauth = [&](const SessionPtr &c, const Json &m) { pairing->message(c, m); };
    h.client = [&](const SessionPtr &c) { pairing->rememberReturn(c), say(Json::List{"client", c->name, c->os, c->deviceId}); };
    h.closed = [&](const SessionPtr &c, bool unexpected) { pairing->closed(c), say(Json::List{"closed", c->authed, unexpected}); };
    h.message = [&](const Json &m, const SessionPtr &, const SockPtr &) { say(Json::List{"message", m}); };
    h.transport = [&](const SessionPtr &c) { say(Json::List{"transport", c->ble ? "ble" : "ip", bool(c->alt)}); };
    h.forget = [&](const std::string &id) { say(Json::List{"forget", id}); };
    h.noreclaim = [&](const std::string &id) { pairing->clearReturn(id), say(Json::List{"noreclaim", id}); };
    h.phoneFree = [&] { say(Json::List{"phoneFree"}); };
    h.listening = [&] { say(Json::List{"listening", server->port()}); };
    h.listenError = [&](const std::string &e) { say(Json::List{"listenError", e}); };
    h.fxOn = [&] { return fx; };
    h.fx2Port = [] { return 4242; };
    h.fx2Wait = [&](int, std::function<void()> done) { return loop.after(60, std::move(done)), true; };
    h.request = [&](const HttpServer::AskedPtr &a) { return a->request.path == "/there" && (a->answer(200), true); };
    h.net = &net;
    h.randomHex = randomHex;
    server = std::make_unique<Server>(loop, quiet, file(dir + "/key.pem"), file(dir + "/cert.pem"), atoi(argv[3]), word, h);
    Pairing::Hooks p;
    p.change = [] {};
    p.request = [&] { say(Json::List{"request", pairing->pendingView()}); };
    p.busy = p.keep = [] { return false; };
    p.yieldTo = [] {};
    p.randomHex = randomHex;
    p.welcome = [&](Json &w) { w.set("lanPort", atoi(argv[3])), w.set("relay", Json()); };
    pairing = std::make_unique<Pairing>(*server, loop, Store(dir), Pairing::Host{"HOST", "Höst", file(dir + "/fp"), os, word}, p);
    if (getenv("ONE_PORT")) server->onePort();
    server->listen();

    std::string in;
    fcntl(0, F_SETFL, O_NONBLOCK);
    loop.watch(0, false, [&](bool, bool) {
      char b[65536];
      const ssize_t n = read(0, b, sizeof b);
      if (n == 0) return loop.stop();
      if (n > 0) in.append(b, size_t(n));
      for (size_t e; (e = in.find('\n')) != std::string::npos; in.erase(0, e + 1)) {
        Json o;
        Json::parse(in.substr(0, e), o);
        const std::string &op = o["op"].s();
        if (op == "respond") pairing->respond(o["allow"].yes());
        else if (op == "forget") pairing->forget(o["id"].s());
        else if (op == "expect") pairing->expect(o["id"].s());
        else if (op == "release") server->release();
        else if (op == "releasePending") server->releasePending(o["id"].s());
        else if (op == "sleep") say(Json::List{"slept", server->sleep(o["on"].yes())});
        else if (op == "hold") quiet.hold(o["key"].s(), o["on"].yes());
        else if (op == "send") server->sendToClient(o["m"]);
        else if (op == "fx") fx = o["on"].yes();
        else if (op == "ble") server->blePorts[o["port"].i()] = 0;
        else if (op == "status") say(Json::List{"status", int(server->sockets()), bool(server->current), server->phoneHolds()});
      }
    });
    loop.run();
    loop.unwatch(0);
    server->current = nullptr;
  }
  return 0;
}
