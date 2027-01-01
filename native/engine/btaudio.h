// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Play phone sound here (Bluetooth): this computer as the phone's Bluetooth speaker (A2DP), shared/btaudio.js. Only while an
// Android phone is connected that's paired with this computer over classic Bluetooth, and with the switch on. Windows' helper does it
// there (A2dp.cs); here BlueZ (BtPlug, linux/a2dp.js). engine/test/btaudio.js holds both against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <memory>

namespace td {

class BtAudio {
public:
  using Done = std::function<void(const std::string &why)>; // "": it went well
  using Listed = std::function<void(const std::string &why, const Json &devices)>; // [{id, name}]
  struct Hooks {
    std::function<Json()> phone; // {name, os} of the phone that's connected, else null
    std::function<void(Listed)> list;
    std::function<void(const std::string &id, Done)> open;
    std::function<void(Done)> close;
    std::function<Json()> cfg; // settings.audio
    std::function<void(const std::string &device)> keep; // its phoneBtDevice, saved
    std::function<void()> change;
  };
  BtAudio(Clock &clock, Hooks h) : loop_(clock), on_(std::move(h)) {}
  ~BtAudio() { *alive_ = false, loop_.cancel(timer_); }
  BtAudio(const BtAudio &) = delete;

  void apply(); // the switch, a phone that connects
  void closed(); // … that went
  void hubState(const Json &m); // its hub.state
  void said(const std::string &state); // the speaker's: opened, closed
  void pick(const std::string &id); // the page's choice of the paired ones
  void stop();
  Json view() const;

private:
  void set(const char *state) { state_ = state, on_.change(); }
  bool is(const char *s) const { return state_ == s; }
  bool enabled() const { return on_.cfg()["phoneBt"].is(true); }
  bool connected() const { return on_.phone()["os"].is("android"); }
  void connect(const std::string &id);
  void retry(const std::string &why);

  Clock &loop_;
  const Hooks on_;
  Json phone_, devices_ = Json::List{}; // phone_: {name: its Bluetooth's, bonded}
  std::string state_ = "off", error_, id_;
  size_t tries_ = 0;
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Linux: BlueZ connects the phone's sound, and PipeWire or PulseAudio plays it where sound plays here.
class BtPlug {
public:
  using Run = std::function<void(const std::vector<std::string> &command, int ms, std::function<void(const std::string &why, const std::string &out)>)>;
  BtPlug(Run run, std::function<void(const std::string &state)> said) : run_(std::move(run)), said_(std::move(said)) {}
  ~BtPlug() { *alive_ = false; }
  void list(BtAudio::Listed done);
  void open(const std::string &id, BtAudio::Done done);
  void close(BtAudio::Done done);

private:
  struct Look {
    std::vector<std::pair<std::string, std::string>> all; // address, name
    Json found = Json::List{};
    BtAudio::Listed done;
  };
  void look(std::shared_ptr<Look> l, size_t k); // does this one send sound?
  void path(const std::string &mac, std::function<void(const std::string &why, const std::string &path)> done);
  const Run run_;
  const std::function<void(const std::string &)> said_;
  std::string open_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
