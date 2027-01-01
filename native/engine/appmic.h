// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's microphone to and from another computer (Audio › Microphone): mic.h with what the app has around it. Linux: tdsound does it
// (native/screen/mic.h). Windows: today's hidden page (shared/mic.html), whose web view has the echo canceller, the devices and WebRTC.
#pragma once
#include "apppart.h"
#include "child.h"
#include "mic.h"

namespace td {

class AppMic {
public:
  struct Hooks {
    std::string program; // tdsound
    std::function<Json(const std::string &id)> ice;
    std::function<void(const std::vector<std::string> &args, Mic::Done)> pactl; // Linux
    // Several devices. selected missing: one at a time.
    std::function<std::string()> selected;
    std::function<std::optional<std::pair<bool, std::string>>()> crossing; // whether the mouse is home, and the other one
  };
  AppMic(AppPart part, Hooks h);
  ~AppMic();
  AppMic(const AppMic &) = delete;

  void welcome(const std::string &id), closed(const std::string &id), selected();
  bool message(const std::string &from, const Json &m); // true: it was the microphone's
  void apply(); // settings.audio
  Json view() const { return mic_ ? mic_->view() : Json(); }
  void stop();

private:
  void load(); // when first on: off, none of this is in memory
  void tick();
  std::string with() const;
  void open();
  void tell(const Json &m);

  AppPart p_;
  const Hooks h_;
  std::unique_ptr<MicRoute> route_;
  std::unique_ptr<Mic> mic_;
  std::unique_ptr<Child> program_;
  std::unique_ptr<Pages::Page> page_;
  InputPeer peer_; // the device that uses this computer
  std::unique_ptr<InputPeer> follows_; // the microphone's own, while it follows: its wait is its alone
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
