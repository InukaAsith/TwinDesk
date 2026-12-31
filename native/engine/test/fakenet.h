// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A network that a test plays: what's asked of it is said, what comes from it is a step. fakenet.js is Node's side of the same.
#pragma once
#include "../crypto.h"
#include "../json.h"
#include "../sockets.h"
#include <map>

namespace td {

struct FakeNet final : Sockets {
  std::function<void(Json::List)> say;
  int next = 0, port = 40000;
  std::string refuse; // listen's error
  struct S final : TcpSock {
    S(FakeNet &n, int i) : net(n), id(i) {}
    ~S() override { S::destroy(); }
    void write(std::string b) override { if (!dead && !ending) net.say({"write", id, toHex(b)}); }
    size_t waiting() const override { return queued; }
    void end() override { if (!dead && !ending) ending = true, net.say({"end", id}); }
    void pause(bool on) override { if (!dead && paused != on) paused = on, net.say({on ? "pause" : "resume", id}); }
    void destroy() override { if (!dead) dead = true, net.say({"destroy", id}); }
    FakeNet &net;
    const int id;
    size_t queued = 0;
    bool dead = false, ending = false, paused = false, ended = false, open = false;
  };
  struct U final : Datagrams {
    U(FakeNet &n, int i) : net(n), id(i) {}
    ~U() override { net.say({"destroy", id}); }
    void send(const std::string &ip, int port, std::string b) override { net.say({"send", id, ip, port, toHex(b)}); }
    FakeNet &net;
    const int id;
  };
  struct Li final : Listener {
    explicit Li(FakeNet &n) : net(n) {}
    ~Li() override { net.say({"unlisten", port}), net.taker = nullptr; }
    FakeNet &net;
  };
  std::map<int, std::weak_ptr<S>> socks;
  std::map<int, std::weak_ptr<U>> grams;
  std::function<void(std::shared_ptr<TcpSock>)> taker;

  std::shared_ptr<TcpSock> tcp(const std::string &ip, int p) override {
    say({"tcp", ++next, ip, p});
    const auto s = std::make_shared<S>(*this, next);
    return socks[next] = s, s;
  }
  std::shared_ptr<TcpSock> local(const std::string &path) override { return tcp(path, 0); }
  std::shared_ptr<Datagrams> udp() override {
    const auto u = std::make_shared<U>(*this, ++next);
    return grams[next] = u, u;
  }
  std::unique_ptr<Listener> listen(int p, std::function<void(std::shared_ptr<TcpSock>)> fn, std::string &error) override {
    say({"listen", p});
    if (!refuse.empty()) return error = refuse, nullptr;
    auto l = std::make_unique<Li>(*this);
    l->port = p ? p : ++port;
    taker = std::move(fn);
    return l;
  }
  void step(const Json &s) { // [what, id, …]
    if (s.at(0).is("accept")) {
      if (!taker) return;
      const auto c = std::make_shared<S>(*this, ++next);
      socks[next] = c, c->open = true;
      return taker(c);
    }
    if (s.at(0).is("gram")) {
      const auto u = grams[s.at(1).i()].lock();
      if (u && u->onData) u->onData(unhex(s.at(2).s()));
      return;
    }
    const auto c = socks[s.at(1).i()].lock();
    if (!c || c->dead) return;
    const Json &w = s.at(0);
    if (w.is("waiting")) c->queued = size_t(s.at(2).num());
    else if (w.is("open")) { if (!c->open) { c->open = true; if (c->onOpen) c->onOpen(); } }
    else if (w.is("drain")) { if (c->open && c->onDrain) c->onDrain(); }
    else if (w.is("data")) { if (c->open && !c->paused && !c->ended && c->onData) c->onData(unhex(s.at(2).s())); }
    else if (w.is("over")) { if (c->open && !c->paused && !c->ended) { c->ended = true; if (c->onEnd) c->onEnd(); c->ending = true; } }
    else if (w.is("close")) { c->dead = true; if (c->onClose) c->onClose(s.at(2).s()); }
  }
};

} // namespace td
