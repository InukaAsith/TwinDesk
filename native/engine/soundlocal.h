// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's speakers for the Audio page: shared/sound-local.js, their volume (the mixer's "This computer" row), and "Mute
// this computer while sending" on Windows and the Mac: windows/syscapture.js, mac/audiohub.js. There the capture has the sound
// before the mute; on Linux loopback.h does it another way. engine/test/soundlocal.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace td {

class SoundLocal {
public:
  using Done = std::function<void(bool ok, const std::string &textOrError)>;
  struct Hooks {
    std::function<void(const std::vector<std::string> &args, Done)> pactl; // Linux: Loopback::Hooks::pactl; else missing
    std::function<void(const char *cmd, Json args, int ms, std::function<void(bool ok, const Json &)>)> request; // the others: the helper
    std::function<void(const char *cmd, Json args)> send; // … told without waiting
    std::function<void(std::function<void()>)> later; // a turn from now
  };
  explicit SoundLocal(Hooks h) : on_(std::move(h)) {}
  SoundLocal(const SoundLocal &) = delete;
  ~SoundLocal() { *alive_ = false; }

  // level: 0–1 to set it, else (not a number) only read. {volume, muted}; volume null when it can't be read.
  void volume(const Json &level, std::function<void(const Json &)> done);

  // Windows and the Mac, as Loopback's: counted, there while something sends.
  void acquire(Done done);
  void release();
  void setMute(bool on);
  void shutdown(); // at quit: the speakers back

  static Json parseSinks(const std::string &list, const std::string &name); // pactl list sinks: {volume, muted} of that one

private:
  void read(std::function<void(const Json &)> done);
  void apply();

  const Hooks on_;
  int users_ = 0;
  bool want_ = false, muted_ = false; // muted_: by us
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
