// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone on a USB cable: its whole session goes through it, and pairing too (*/wired.js, */mesh/wired.js, shared/phonehop.js). adb sees a
// phone with TwinDesk on it: `adb reverse` gives it this server and the relay (turn.h) on its own 127.0.0.1, and a broadcast only adb's
// shell may send tells the app to connect there. A session from 127.0.0.1 is such a phone: its WebRTC goes through the relay. Unplugged, it
// comes back over Wi-Fi by itself. Plugging in connects once; Disconnect holds until it's plugged in again.
#pragma once
#include "adb.h"
#include "inorder.h"

namespace td {

class PhoneHop { // docs/phone-hop.md: a phone that reaches us through another one on our cable. What the hop says of itself in our folder
public:
  PhoneHop(Clock &clock, Loop *loop, std::string folder) : clock_(clock), folder_(std::move(folder)), disk_(loop) { look(); }
  void look(); // at its note, on the disk's thread: with every poll
  Json match(const std::string &address) const; // {at: [addresses], turn: port}; null: not through one
  static Json ice(Json base, const Json &hop);  // with the relay at the hop's addresses

private:
  Clock &clock_;
  const std::string folder_;
  Json hop_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  InOrder disk_;
};

class Wired {
public:
  static constexpr int kRelay = 47802;
  struct Phone { // one that's connected
    std::string id, name, os, address;
    bool ble = false, ice = false; // ice: its session has the relay, which iceFor gave it
    const void *session = nullptr;
  };
  struct Hooks {
    std::string id;
    std::function<std::string()> name;     // this computer's
    std::function<int()> port;             // the server's
    std::function<std::vector<Phone>()> phones;
    std::function<bool()> paired;          // is there one at all: else the cable isn't looked at. Missing: always
    std::function<bool()> adbThere;
    std::function<void(std::function<void(std::vector<adb::Device>)>)> devices;
    std::function<void(adb::Args, int ms, Adb::Done)> adb;
    std::function<void(std::function<void(bool)>)> present; // UsbAdb's
    std::function<void(std::function<void(bool)>)> relay;   // starts it on kRelay; false: it can't now
    std::function<Json()> ice;                              // the relay's
    std::function<void(const void *session, const Json &ice)> give; // to a session that began without
    std::function<void()> change;
    std::function<void(const std::string &)> log;
    std::function<std::string(int bytes)> secret; // hex
    std::string app = "com.twindesk.android";
    bool emulator = false; // TWINDESK_EMULATOR
  };
  Wired(Clock &clock, Hooks h, PhoneHop *hop = nullptr);
  ~Wired();
  Wired(const Wired &) = delete;
  Wired &operator=(const Wired &) = delete;

  void poll(); // by itself every 2 s; and when a cable comes or goes (AdbTrack, UsbAdb)
  Json iceFor(const Phone &p); // for its session as it begins; null: none
  void said(const std::string &id, const std::string &name, const Json &nonce); // phone.wired
  bool knows(const Json &nonce) const; // one of ours, to a phone that's still on the cable: a pairing through it
  std::string serialOf(const std::string &id) const; // of a phone connected through its cable, or ""
  std::string cableSerial(const std::string &id) const; // whichever way its session goes
  bool toCable(const std::string &id); // it's on Bluetooth or Wi-Fi: asked onto its cable. false: none
  bool connect(const std::string &id);
  bool wired() const; // one is
  std::vector<std::string> known() const { // the phones known to be on a cable here
    std::vector<std::string> l;
    for (const auto &x : byDevice_) l.push_back(x.first);
    return l;
  }
  void relay() { relay([] {}); } // for an iPhone too

private:
  struct Plugged {
    std::string serial, nonce;
    int64_t at = 0;
    bool linked = false, noApp = false;
  };
  using Then = std::function<void(const std::string &error)>;
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  Plugged *find(const std::string &serial);
  void put(Plugged p);
  void hops();
  void took(const std::vector<adb::Device> &l);
  void each(std::vector<std::string> usb, size_t at);
  void over(const std::string &error);
  void relay(std::function<void()> then);
  Json ice() const;
  void tell(const std::vector<adb::Device> *l);
  void shell(const std::string &serial, const std::string &command, int ms, Adb::Done done) { h_.adb({"-s", serial, "shell", command}, ms, safe(std::move(done))); }
  void reverse(const std::string &serial, int port, std::function<void(int port, const std::string &error)> done);
  void tcpip(const std::string &serial, std::function<void()> done);
  void invite(const std::string &serial, Then done);
  void inviteNow(const std::string &serial) { invite(serial, [this](const std::string &e) { if (!e.empty()) h_.log(e); }); }

  Clock &clock_;
  const Hooks h_;
  PhoneHop *const hop_;
  std::vector<Plugged> plugged_; // in the order they came
  std::vector<std::pair<std::string, std::string>> byDevice_; // a phone's id, its serial
  std::vector<const void *> asked_; // sessions not on the cable that were asked onto it once
  std::vector<std::function<void()>> starting_; // wait for the relay
  std::string seen_;
  bool polling_ = false, relay_ = false;
  int phoneTurn_ = kRelay, timer_ = 0; // phoneTurn_: the relay's port on the phone
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
