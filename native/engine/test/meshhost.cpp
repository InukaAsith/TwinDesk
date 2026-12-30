// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ host for several devices (meshserver.cpp, meshpairing.cpp) for meshserver.js: told what to do a line at a time,
// says what happened. meshhost.js is the JavaScript one behind the same words.
#include "../crypto.h"
#include "../meshserver.h"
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
  const std::string dir = argv[1], os = argv[2];
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Loop loop;
  {
    Quiet quiet(loop);
    std::unique_ptr<MeshPairing> pairing;
    std::unique_ptr<MeshServer> server;
    bool fx = false;
    MeshServer::Hooks h;
    h.preauth = [&](const MeshSessionPtr &c, const Json &m) { pairing->message(c, m); };
    h.client = [&](const MeshSessionPtr &c) { say(Json::List{"client", c->name, c->os, c->deviceId}); };
    h.closed = [&](const MeshSessionPtr &c, bool unexpected) { pairing->closed(c), say(Json::List{"closed", c->authed, unexpected, c->deviceId}); };
    h.message = [&](const Json &m, const MeshSessionPtr &c, const MeshSockPtr &) { say(Json::List{"message", m, c->deviceId}); };
    h.phoneInfo = [&](const MeshSessionPtr &c, const Json &m) { say(Json::List{"phoneInfo", m, c->deviceId}); };
    h.transport = [&](const MeshSessionPtr &c) { say(Json::List{"transport", c->ble ? "ble" : "ip", bool(c->alt), c->deviceId}); };
    h.parted = [&](const MeshSessionPtr &c) { say(Json::List{"parted", c->deviceId}); };
    h.forget = [&](const std::string &id) { say(Json::List{"forget", id}); };
    h.listening = [&] { say(Json::List{"listening", server->port()}); };
    h.listenError = [&](const std::string &e) { say(Json::List{"listenError", e}); };
    h.fx2Port = [] { return 4242; };
    h.fx2Wait = [&](int, std::function<void()> done) { return fx && (loop.after(60, std::move(done)), true); };
    h.randomHex = randomHex;
    server = std::make_unique<MeshServer>(loop, quiet, file(dir + "/key.pem"), file(dir + "/cert.pem"), atoi(argv[3]), os, h);
    MeshPairing::Hooks p;
    p.change = [] {};
    p.request = [&] { say(Json::List{"request", pairing->pendingView()}); };
    p.randomHex = randomHex;
    p.welcome = [&](Json &w, const std::string &) { w.set("lanPort", server->port()); };
    pairing = std::make_unique<MeshPairing>(*server, loop, MeshStore(Store(dir), os == "mac"), MeshPairing::Host{"HOST", "Höst", file(dir + "/fp"), os}, p);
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
        const std::string &id = o["id"].s();
        if (op == "respond") pairing->respond(o["allow"].yes());
        else if (op == "forget") pairing->forget(id);
        else if (op == "grant") say(Json::List{"grant", pairing->grantFor(o["who"])});
        else if (op == "release") server->release(id.empty() ? server->primary() : server->find(id));
        else if (op == "releasePhone") server->releasePhone(id);
        else if (op == "primary") server->setPrimary(id);
        else if (op == "busy") server->setBusy(id, o["on"].yes());
        else if (op == "sleep") {
          Json l = Json::List{};
          for (const auto &x : server->sleep(o["on"].yes())) l.push(x);
          say(Json::List{"slept", l});
        } else if (op == "hold") quiet.hold(o["key"].s(), o["on"].yes());
        else if (op == "send") server->send(id.empty() ? server->primary() : server->find(id), o["m"]);
        else if (op == "fx") fx = o["on"].yes();
        else if (op == "ble") server->blePorts[o["port"].i()] = 0;
        else if (op == "status") {
          Json l = Json::List{};
          for (const auto &c : server->clients()) l.push(c->deviceId);
          say(Json::List{"status", int(server->sockets()), l, server->primary() ? server->primary()->deviceId : ""});
        }
      }
    });
    loop.run();
    loop.unwatch(0);
  }
  return 0;
}
