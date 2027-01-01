// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Your own relay, shared/relay.js: a server the person runs, that a phone away from this network connects through. Off until an address is
// set. This computer keeps one idle connection to it and opens another for each phone that asks; that one goes into the session's server like
// any other, so what the relay passes on is TLS with the pinned certificate. The wire is in shared/relay.js.
#pragma once
#include "json.h"
#include "loop.h"
#include <set>

namespace td {

class RelayHost {
public:
  struct To { std::string host; int port = 0; };
  static To parse(const std::string &addr); // "host", "host:port", "[v6]:port"; no host: it's none
  static std::string key(const std::string &k); // as it goes on the line
  static std::string idOf(const std::string &fp); // what a phone asks for: from this computer's certificate, not its name

  struct Times { int ping = 60000, dead = 150000, take = 10000, first = 5000; }; // test/relay.js has them short
  // give: a phone's connection, the caller's now. state: view() changed.
  RelayHost(Loop &loop, const std::string &addr, const std::string &key, std::string id, std::function<void(int fd, const std::string &from)> give, std::function<void()> state, Times times);
  ~RelayHost();
  RelayHost(const RelayHost &) = delete;
  RelayHost &operator=(const RelayHost &) = delete;

  void start();
  void stop();
  Json view() const { return Json{{"state", state_}, {"error", error_}}; }
  const To &to() const { return to_; }

private:
  class Dial;
  void set(const char *state, const std::string &error = {});
  void connect();
  void fail(const std::string &why);
  void hear(const std::string &more);
  void read();
  void ping();
  void take(const std::string &n);

  Loop &loop_;
  const To to_;
  const std::string key_, id_;
  const std::function<void(int, const std::string &)> give_;
  const std::function<void()> changed_;
  const Times times_;
  std::string state_ = "off", error_, in_; // off, connecting, ready, failed
  std::shared_ptr<Dial> dial_; // on its way
  std::set<std::shared_ptr<Dial>> takes_;
  int fd_ = -1, timer_ = 0, pinger_ = 0, wait_;
  int64_t last_ = 0;
  bool running_ = false;
};

// The app's one: started, changed and stopped with settings.net.relay.
class HomeRelay {
public:
  HomeRelay(Loop &loop, std::string fp, std::function<void(int fd)> give, std::function<void()> changed, RelayHost::Times times) : loop_(loop), fp_(std::move(fp)), give_(std::move(give)), changed_(std::move(changed)), times_(times) {}
  void apply(const Json &relay); // {addr, key}, as the settings keep it
  Json view() const;    // {state, error, addr}
  Json welcome() const; // what a device is told as it connects; null: none
  bool brought(const std::string &address) const { return from_.count(address) != 0; } // never this network, for unlocking

private:
  Loop &loop_;
  const std::string fp_;
  const std::function<void(int)> give_;
  const std::function<void()> changed_;
  const RelayHost::Times times_;
  std::string applied_, addr_, key_;
  std::set<std::string> from_;
  std::unique_ptr<RelayHost> host_;
};

} // namespace td
