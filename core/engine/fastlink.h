// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General, Direct Wi-Fi for big files (off by default): while big files go between this computer and an Android phone over the
// same Wi-Fi, this computer hosts a Wi-Fi Direct network beside its own and the phone joins it too, so the bytes go straight to the
// other one instead of twice through the router. Only ranges of files that can go on where they stopped move onto it: the session
// stays where it is, and nothing waits for the link or is lost with it. docs/protocol.md, "A direct link for big files".
// The session through Bluetooth has its own (netlink.h); never both.
#pragma once
#include "crypto.h"
#include "json.h"
#include "loop.h"
#include <functional>
#include <memory>
#include <string>

namespace td {

class FastLink {
public:
  struct Options {
    std::function<void(const Json &)> send;
    std::function<bool()> on;    // the switch
    std::function<bool()> able;  // a session with an Android phone over an ordinary network, and this computer can host beside it now
    std::function<void(const std::string &ssid, const std::string &pass, std::function<void(const std::string &error)>)> host; // answers later
    std::function<void()> unhost, change;
    std::function<void(const std::string &)> log;
  };
  static constexpr int64_t kBig = 200 * 1000 * 1000; // less is there before the link is
  static constexpr int kFirstMs = 3000, kAnswerMs = 5000, kJoinMs = 60000, kIdleMs = 20000;

  FastLink(Clock &clock, Options o) : clock_(clock), o_(std::move(o)) {}
  ~FastLink() { clock_.cancel(ticker_); }
  FastLink(const FastLink &) = delete;
  FastLink &operator=(const FastLink &) = delete;

  void started() { // a session, with any device
    ended();
    hello();
  }
  void ended() {
    down(false);
    error_.clear(), told_ = given_ = false, want_ = 0;
  }
  void changed() { // the switch
    if (!o_.on()) down(true), given_ = false, error_.clear();
    hello();
  }
  void moved() { // the session runs another way now
    if (state_ != Idle && !o_.able()) down(true);
    hello();
  }
  void offered(double size) { // a file, either way
    if (!o_.on() || !(size > 0)) return;
    const int64_t now = clock_.now();
    if (state_ == Idle && now - last_ > kIdleMs) want_ = 0, first_ = 0;
    last_ = now, want_ += int64_t(size < 1e15 ? size : 1e15);
  }
  void bytes() { // some moved
    if (!want_) return;
    const int64_t now = clock_.now();
    last_ = now;
    if (!first_) first_ = now;
    if (state_ != Idle || given_ || want_ < kBig || now - first_ < kFirstMs || !o_.on() || !o_.able()) return;
    set(Asked), since_ = now;
    o_.send(Json{{"t", "net.fast"}, {"ask", true}});
  }
  bool message(const Json &m) {
    if (!m["t"].is("net.fast")) return false;
    if (state_ == Asked && m.has("can")) {
      if (m["can"].yes()) start();
      else if (m["later"].yes()) down(false), want_ = 0; // not worth it now, or its Wi-Fi is busy
      else give(why(m, "the phone can’t"), false);
    } else if (state_ == Offered && m["ok"].yes()) set(Up), log("files go straight to the phone");
    else if ((state_ == Offered || state_ == Up) && m["off"].yes()) give(why(m, "the phone left it"), false);
    return true;
  }
  bool up() const { return state_ == Up; }
  Json view() const {
    static const char *const names[] = {"idle", "asking", "starting", "joining", "up"};
    return Json{{"state", names[state_]}, {"error", error_}};
  }

private:
  enum State { Idle, Asked, Hosting, Offered, Up };

  void hello() { // once: the phone cuts big files into smaller ranges, so one on its way can move too
    if (told_ || !o_.on() || !o_.able()) return;
    told_ = true;
    o_.send(Json{{"t", "net.fast"}, {"on", true}});
  }
  void start() {
    set(Hosting);
    const int mine = ++turn_;
    const std::string ssid = "DIRECT-TD-" + randomHex(3), pass = randomHex(12);
    o_.host(ssid, pass, [this, mine, ssid, pass, alive = std::weak_ptr<bool>(alive_)](const std::string &error) {
      if (!alive.lock() || mine != turn_ || state_ != Hosting) return;
      if (!error.empty()) return give("couldn’t host: " + error, false);
      since_ = clock_.now();
      set(Offered);
      o_.send(Json{{"t", "net.fast"}, {"ssid", ssid}, {"pass", pass}});
    });
  }
  // Not again in this session: tried over and over it can hang a phone's Wi-Fi.
  void give(const std::string &error, bool tell) {
    log(error);
    given_ = true, error_ = error;
    down(tell);
  }
  void down(bool tell) {
    const State was = state_;
    if (was == Idle) return;
    turn_++;
    set(Idle);
    if (tell && was >= Offered) o_.send(Json{{"t", "net.fast"}, {"off", true}});
    if (was >= Hosting) o_.unhost();
  }
  void tick() {
    const int64_t now = clock_.now();
    if (state_ == Asked && now - since_ > kAnswerMs) give("the phone’s TwinDesk is too old for it", false);
    else if (state_ == Offered && now - since_ > kJoinMs) give("the phone didn’t join in time", true);
    else if (state_ == Up && now - last_ > kIdleMs) want_ = 0, first_ = 0, log("no more files: the link goes"), down(true);
  }
  void set(State s) {
    if (state_ == s) return;
    state_ = s;
    if (s == Idle) clock_.cancel(ticker_), ticker_ = 0;
    else if (!ticker_) arm();
    if (o_.change) o_.change();
  }
  void arm() {
    ticker_ = clock_.after(1000, [this] {
      ticker_ = 0;
      tick();
      if (state_ != Idle && !ticker_) arm();
    });
  }
  static std::string why(const Json &m, const char *other) {
    const std::string &e = m["error"].s();
    return e.empty() ? other : e.substr(0, 200);
  }
  void log(const std::string &s) const { if (o_.log) o_.log("[fastlink] " + s); }

  Clock &clock_;
  const Options o_;
  State state_ = Idle;
  std::string error_;
  bool told_ = false, given_ = false;
  int64_t want_ = 0, first_ = 0, last_ = 0, since_ = 0;
  int ticker_ = 0, turn_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
