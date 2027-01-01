// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A whole computer with several devices, as far as its connections go (hub.cpp and what's under it), for hub.js: told what
// to do a line at a time, says what happened. hubjs.js is today's behind the same words.
#include "../crypto.h"
#include "../hub.h"
#include "lines.h"
#include <fstream>
#include <iostream>

using namespace td;

static std::string file(const std::string &p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), {});
}

int main(int, char **argv) { // folder, id, name, os
  const std::string dir = argv[1], id = argv[2], name = argv[3], os = argv[4];
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Loop loop;
  {
    Quiet quiet(loop);
    bool join = true;
    std::unique_ptr<MeshPairing> pairing;
    std::unique_ptr<MeshServer> server;
    std::unique_ptr<MeshHub> hub;
    MeshHub::Options o{id, name, os, [] { return std::vector<std::string>{"127.0.0.1"}; }, [&] { return join; }, randomHex};
    MeshHub::Hooks on;
    on.selected = [&](const std::string &x) { say(Json::List{"selected", x}); };
    on.up = [&](MeshHub::Session &s, bool again) { say(Json::List{"up", s.id, s.name(), s.os(), s.mesh(), s.hosting(), again}); };
    on.down = [&](MeshHub::Session &s, bool replaced) { say(Json::List{"down", s.id, replaced}); };
    on.message = [&](MeshHub::Session &s, const Json &m, const void *sock) { say(Json::List{"message", s.id, m, sock && sock == s.socket()}); };
    on.log = [&](const std::string &x) { std::cerr << x << std::endl; };
    Links::Options lo;
    lo.inboundWait = 600;
    hub = std::make_unique<MeshHub>(loop, quiet, MeshStore(Store(dir), os == "mac"), lo, o, on);
    MeshServer::Hooks h;
    h.preauth = [&](const MeshSessionPtr &c, const Json &m) { pairing->message(c, m); };
    h.client = [&](const MeshSessionPtr &c) { hub->client(c); };
    h.closed = [&](const MeshSessionPtr &c, bool) { pairing->closed(c), hub->closed(c); };
    h.message = [&](const Json &m, const MeshSessionPtr &c, const MeshSockPtr &s) { hub->message(m, c, s); };
    h.parted = [&](const MeshSessionPtr &c) { hub->parted(c); };
    h.transport = [&](const MeshSessionPtr &c) { hub->transport(c); };
    h.listening = [&] { hub->hostState(true, ""), say(Json::List{"listening", server->port()}); };
    h.randomHex = randomHex;
    server = std::make_unique<MeshServer>(loop, quiet, file(dir + "/key.pem"), file(dir + "/cert.pem"), 0, os, h);
    MeshPairing::Hooks p;
    p.change = [] {};
    p.request = [&] { say(Json::List{"request", pairing->pendingView()["code"]}); };
    p.randomHex = randomHex;
    pairing = std::make_unique<MeshPairing>(*server, loop, MeshStore(Store(dir), os == "mac"), MeshPairing::Host{id, name, file(dir + "/fp"), os}, p);
    hub->attach(*server, *pairing, file(dir + "/fp"));
    server->listen(), hub->start();
    lines(loop, [&](const std::string &line) {
      Json m;
      Json::parse(line, m);
      const std::string &op = m["op"].s(), &who = m["id"].s();
      if (op == "pair") hub->links().startPairing({"127.0.0.1", m["name"].s(), "", "", m["port"].i()});
      else if (op == "confirm") hub->links().confirmCode();
      else if (op == "respond") hub->respond(m["allow"].yes());
      else if (op == "cancel") hub->cancelPair();
      else if (op == "forget") hub->forget(who);
      else if (op == "select") say(Json::List{"chosen", hub->select(who)});
      else if (op == "disconnect") hub->disconnect();
      else if (op == "connect") hub->connect(m["over"].yes());
      else if (op == "busy") hub->setBusy(who, m["on"].kind() == Json::Bool ? std::optional<bool>(m["on"].yes()) : std::nullopt);
      else if (op == "send") say(Json::List{"sent", hub->send(who, m["m"])});
      else if (op == "join") join = m["on"].yes();
      else if (op == "view") {
        Json k = Json::List{};
        for (const auto &x : hub->pool()) k.push(Json::List{x.id, x.mesh});
        say(Json::List{"view", hub->snapshot(), k, hub->selectedId()});
      }
    });
    hub->links().close();
  }
  return 0;
}
