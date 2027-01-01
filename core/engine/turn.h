// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/turn.js: a small TURN server (RFC 8656) over TCP, for a phone on a USB cable (adb tunnels TCP only), one on
// Tailscale, and everything through one port (oneport.h). Only what WebRTC asks for. A client too far behind loses
// packets, as on a network, rather than getting old pictures late.
#pragma once
#include "json.h"
#include "loop.h"
#include <memory>
#include <set>
#include <string>
#include <thread>

namespace td {

class Turn {
public:
  struct Options {
    std::string host = "127.0.0.1"; // where it listens and its relays are
    std::string password; // 32 hex digits
    bool shared = false; // on the session's port: each client by the address it reached us at, any network
  };
  Turn(Loop &loop, Options o);
  ~Turn();
  Turn(const Turn &) = delete;
  Turn &operator=(const Turn &) = delete;

  bool listen(int port); // false: error() says why
  int port() const { return port_; }
  const std::string &error() const { return error_; }
  void take(int fd); // a connection someone else accepted
  size_t clients() const { return conns_.size(); }

private:
  struct Conn;
  using ConnPtr = std::shared_ptr<Conn>;
  struct Message;
  void accept();
  void gone(const ConnPtr &c);
  void leave(Conn &c);
  void read(const ConnPtr &c);
  bool frames(const ConnPtr &c); // false: not one of ours, it goes
  bool stun(Conn &c, std::string_view raw);
  bool authed(Conn &c, std::string_view raw, const Message &m);
  void error(Conn &c, const Message &m, int code, const char *why, const std::string &extra = {});
  void ok(Conn &c, const Message &m, const std::string &attrs);
  void write(Conn &c, std::string_view b); // an answer
  void flush(Conn &c);
  bool relay(Conn &c, uint64_t peer, std::string_view b);
  void fromPeers(Conn &c);
  bool allowed(uint32_t ip);
  std::string refused() const; // realm and nonce

  Loop &loop_;
  const Options o_;
  const size_t behind_;
  std::string key_, nonce_, error_;
  int fd_ = -1, port_ = 0;
  uint32_t host_ = 0;
  std::set<ConnPtr> conns_;
  std::set<uint32_t> own_; // this computer's addresses
  int64_t ownAt_ = 0;
};

// The same on a thread of its own: nothing the engine does holds a picture up, and no picture the engine.
class TurnThread {
public:
  explicit TurnThread(bool shared, const std::string &host = "127.0.0.1");
  ~TurnThread();
  TurnThread(const TurnThread &) = delete;
  TurnThread &operator=(const TurnThread &) = delete;

  bool listen(int port); // waits for the answer
  int port() const { return port_; }
  const std::string &error() const { return error_; }
  void take(int fd);
  const std::string &password() const { return password_; }
  Json ice() const { return ice(host_, port_, password_); }
  static Json ice(const std::string &address, int port, const std::string &password); // an RTCConfiguration
  static constexpr const char *kUser = "td";

private:
  const std::string host_, password_;
  Loop loop_;
  Turn turn_; // its thread's, once that runs
  int port_ = 0;
  std::string error_;
  std::thread thread_;
};

} // namespace td
