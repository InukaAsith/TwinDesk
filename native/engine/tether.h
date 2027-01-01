// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Internet over USB: shared/tether.js. The phone on the cable uses this computer's internet: its VPN's packets come through `adb reverse`
// to a server on 127.0.0.1 here, and both ends prove they know a secret given through the session before a packet goes.
//   computer -> phone: tether {on: true, port, token} | {on: false}
//   phone -> computer: tether.state {can, state: off | ask | starting | on | error, why?}, tether.set {on}
// The switch and the phone are on the main thread; the server and the relay (tetherrelay.h) are on one of their own.
#pragma once
#include "crypto.h"
#include "http.h"
#include "phonehub.h"
#include "tetherrelay.h"

namespace td {

class TetherServer { // on its thread
public:
  struct Hooks {
    std::function<void(std::shared_ptr<RelayCounts>)> stream; // the phone's packets come; null: no more
    std::function<void(const std::string &)> log;
    std::function<std::string(int bytes)> secret; // hex
    std::function<uint32_t()> random;
    std::function<std::string()> dns;
  };
  TetherServer(Clock &clock, Sockets &net, Hooks h) : clock_(clock), net_(net), h_(std::move(h)) {}
  ~TetherServer();
  TetherServer(const TetherServer &) = delete;
  TetherServer &operator=(const TetherServer &) = delete;
  int listen(std::string &error); // the port; 0: it can't
  void token(const std::string &t) { token_ = t; }
  void close(); // no stream, no new ones

private:
  struct Line { // one from the phone
    std::shared_ptr<TcpSock> sock;
    std::string buf, ours;
    int step = 0, timer = 0; // step 2: packets
    std::unique_ptr<Relay> relay;
    std::unique_ptr<IpPackets> packets;
  };
  using L = std::shared_ptr<Line>;
  void accept(std::shared_ptr<TcpSock> s);
  void refuse(const L &l, const char *why);
  void hello(const L &l, std::string_view d);
  void feed(const L &l, std::string_view d);
  void ended(const L &l);
  void drop(const L &l);

  Clock &clock_;
  Sockets &net_;
  const Hooks h_;
  std::unique_ptr<Sockets::Listener> server_;
  std::set<L> lines_;
  L stream_;
  std::string token_;
};

class Tether final : public PhoneHub::Part {
public:
  struct Hooks {
    std::function<std::optional<PhoneHub::Peer>()> peer;
    std::function<bool()> on; // settings.hub.tether
    std::function<void(bool on)> set; // and kept
    std::function<void(const Json &)> send;
    std::function<void()> change;
    std::function<std::string(const std::string &id)> cable; // the phone's USB serial while it's on a cable here
    std::function<void(adb::Args, int ms, Adb::Done)> adb;
    std::function<void(const std::string &)> log;
    std::function<std::string(int bytes)> secret = randomHex;
    std::function<uint32_t()> random; // may be missing
    std::function<std::string()> dns = systemDns;
    Sockets *net = nullptr; // tests: what plays the network, all of it on the caller's thread then
  };
  Tether(Clock &clock, Loop *loop, Hooks h);
  ~Tether() override;

  Json view() const override;
  void act(const std::string &a, const Json &r) override; // {a: set, on}
  void started() override;
  void stopped() override;
  void message(const Json &m) override;

private:
  struct Side; // the server's
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void sync();
  void watch();
  void say(const std::string &error);
  void start(const std::string &serial);
  void reverse(const std::string &serial, size_t at, const std::string &last);
  void offered(const std::string &serial, int port);
  void failed(const std::string &why);
  void stop(const char *why);
  void unreverse(const std::string &serial, int port);

  Clock &clock_;
  const Hooks h_;
  std::shared_ptr<Side> side_;
  std::shared_ptr<RelayCounts> stream_;
  bool can_ = false, sent_ = false, busy_ = false, listening_ = false;
  std::string state_ = "off", why_, error_, serial_; // state_, why_: the phone's; error_: ours
  int port_ = 0, phonePort_ = 0, timer_ = 0, gen_ = 0;
  int64_t tried_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
