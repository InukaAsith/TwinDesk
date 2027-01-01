// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Microphone: a computer's microphone on the other one, each way on its own switch (shared/mic.js). The sender captures it and
// offers it (`mic.offer`) once the other side's `mic.policy` accepts; the receiver plays it into an output that apps there take as a
// microphone: on Linux one TwinDesk makes itself (a null sink and a source remapped from its monitor), elsewhere a virtual audio cable or
// the output picked. What captures, connects and plays (today's hidden window) is behind the hooks: open, toWin, close.
// MicRoute: several devices, which one it's with (the hub's audioRoute). test/mic.js holds both against the JavaScript.
#pragma once
#include "json.h"
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace td {

class Mic {
public:
  using Done = std::function<void(bool ok, const std::string &out)>;
  struct Hooks {
    std::function<Json()> cfg; // settings.audio
    std::function<bool()> connected;
    std::function<void(const Json &)> send;
    std::function<Json()> ice;
    std::function<void()> change;
    std::function<void()> open, close; // the window or program: it says ready() first
    std::function<void(const Json &)> toWin;
    std::function<void(const std::vector<std::string> &args, Done)> pactl; // Linux
    std::function<void(std::function<void()>)> soon; // later in this turn
    std::function<std::string()> current; // several devices: the one it's with …
    std::function<void(const std::string &id)> sticky; // … where a live microphone stays; "": nowhere
    std::function<void(std::function<void(bool)>)> ask; // the Mac: may we have the microphone?
  };
  enum Os { Windows, Linux, Mac };
  Mic(Hooks h, Os os); // apply(true) next
  ~Mic() { *alive_ = false; }
  Mic(const Mic &) = delete;

  void welcome(), closed(), leave(); // leave: the route is about to move, and the device it leaves hears it stop
  void message(const Json &m);       // mic.*
  void fromWin(const Json &m);       // {t: mic.offer …} for the other side; {state}
  void ready(), gone();              // the window's page is up; it ended by itself
  void apply(bool ask = false);      // after a settings change. ask: the other side says its policy again
  void shutdown();
  Json view() const;
  bool sending() const { return status_["sending"].yes(); }

private:
  void policy(bool ask);
  void on(), off(std::function<void()> then); // Linux: the microphone apps pick
  void rest(); // apply's, once that's there
  void stopSend(bool tell), startSend();
  void toWin(const Json &m);
  void create(), close();
  void sync();
  Json devices() const;

  const Hooks on_;
  const Os os_;
  bool win_ = false, ready_ = false, accepts_ = false, making_ = false, ended_ = false;
  std::vector<Json> queue_;
  int counter_ = 0, session_ = 0; // session_: while our microphone goes over
  std::string device_;
  std::vector<std::string> modules_;
  std::vector<std::function<void()>> waiting_; // for the microphone that's being made
  Json status_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// The device whose mouse last reached this computer, or the one this one's mouse went to (mesh-graph.js InputPeer).
class InputPeer {
public:
  double dwell = 2000;
  std::string id;
  std::optional<std::pair<std::string, double>> pending; // id, since
  bool note(bool home, const std::string &partner, double now);
  bool take(const std::string &next);
  void forget(const std::string &gone);
};

class MicRoute {
public:
  struct Hooks {
    std::function<bool(const std::string &id)> connected, phone;
    std::function<std::string()> selected;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<void()> welcome, closed, leave; // the microphone's
    std::function<void(const Json &)> message;
  };
  explicit MicRoute(Hooks h) : on_(std::move(h)) {}

  const std::string &target() const { return target_; }
  void refresh(), down(const std::string &id);
  void heard(const std::string &id, const Json &m); // mic.* of any device
  bool send(const Json &m);
  void sticky(const std::string &id);
  void inputPeer(const std::string &id, bool follow);

private:
  std::string pick() const;
  bool there(const std::string &id) const { return !id.empty() && on_.connected(id); }
  std::string follow() const { return there(input_) && !on_.phone(input_) ? input_ : ""; }
  void drop();
  const Hooks on_;
  std::string target_, sticky_, input_;
  bool follow_ = false;
  std::map<std::string, Json> policies_; // what each said last
  std::string told_; // the device we said we'd take its microphone
};

} // namespace td
