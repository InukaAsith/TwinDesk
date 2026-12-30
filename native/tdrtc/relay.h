// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A relay (TURN, RFC 8656) over TCP, for where UDP finds no way: a phone on the USB cable or Tailscale, everything through one
// port. What Chromium does with `iceServers`; the other end of it is engine/turn.cpp, or an older TwinDesk's shared/turn.js.
#pragma once
#include "../engine/json.h"
#include "../engine/loop.h"
#include "stun.h"
#include <map>
#include <memory>

namespace td::rtc {

struct Ice { // an RTCConfiguration, as far as we use it
  struct Server {
    Address at;
    std::string user, password;
  };
  std::vector<Server> relays; // those over TCP, each by its address
  bool only = false; // iceTransportPolicy relay: nothing but through them
  static Ice parse(const Json &j);
};

class Relay : public std::enable_shared_from_this<Relay> {
public:
  static std::shared_ptr<Relay> make(Loop &loop, const Ice::Server &server);
  ~Relay() { close(); }
  Relay(const Relay &) = delete;

  std::function<void(const Address &)> onReady; // where the others reach us: once
  std::function<void(const Address &from, View)> onPacket;

  bool start(); // false: no way there at all
  void send(const Address &to, View b); // lost when the line is far behind, as on a network
  void close();

private:
  struct Channel {
    int number = 0;
    bool bound = false, no = false;
    std::vector<Bytes> waits; // until it is
  };
  Relay(Loop &loop, const Ice::Server &s) : loop_(loop), server_(s) {}
  void ask(int type, const Bytes &attrs, const Address &about = {});
  void bind(const Address &peer, int number);
  void read();
  bool answer(View b); // false: it's no use
  void data(const Channel &c, View b);
  void flush();
  void renew();

  struct Asked { int type; Bytes attrs; Address about; bool again; };
  Loop &loop_;
  const Ice::Server server_;
  int fd_ = -1, timer_ = 0;
  bool connecting_ = true, ready_ = false;
  Bytes in_, out_, key_, realm_, nonce_; // key_: once the realm is known
  size_t sent_ = 0;
  std::map<Bytes, Asked> asked_; // by id
  std::map<Address, Channel> channels_;
  std::map<int, Address> numbers_;
};

} // namespace td::rtc
