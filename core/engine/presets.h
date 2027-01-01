// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keyboard › Key presets and Modifier keys, for whichever computer drives this one: shared/preset-input.js and what it uses
// of shared/key-presets.js and shared/modmap.js. The presets' codes (TD1), examples and recorder are the settings page's.
// engine/test/presets.js holds it against those.
#pragma once
#include "json.h"
#include <functional>
#include <optional>
#include <string>
#include <vector>

namespace td {

namespace modmap {
Json clean(const Json &v, bool keepIdentity = false); // settings.keys.modMap, checked
}
namespace presets {
Json clean(const Json &v); // settings.keys.presets, checked; or null
}
std::string otherPlatformKey(const std::string &code); // Swap Ctrl and Command

class PresetInput {
public:
  enum Os { Mac, Win, Linux };
  struct Key {
    std::string output;
    bool mapped = false, managed = false; // managed: this preset switches the input language, the helper doesn't
  };
  using Record = std::function<void(const std::string &key, const std::vector<std::string> &physical)>;
  PresetInput(Os os, std::function<void(const Json &)> send, std::function<void()> refresh) : os_(os), send_(std::move(send)), refresh_(std::move(refresh)) {}

  void reset(bool keepRecorder = false);
  void record(Record done); // null: none; the one before it is told it got nothing
  void interrupt() { tap_.reset(); } // a click: what's held isn't a tap
  // settings: settings.keys. What to press or let go of here; none: nothing, or it's done already.
  std::optional<Key> key(bool down, const std::string &code, const Json &settings, bool swap, bool phone);

private:
  struct Held : Key {
    std::string code;
    bool alias = false; // another key here is already pressing that one
  };
  struct Tap {
    std::string key, dst;
    int record = 0; // which recorder it's for; 0: none
    std::vector<std::string> physical;
  };
  void recorded(Record next, const std::string &key = "", const std::vector<std::string> &physical = {});
  bool owns(const std::string &output) const;
  std::string chord() const;
  std::vector<std::string> modifiers() const; // those held, as they're pressed
  void fire(const std::string &dst, const std::string &last = "");

  const Os os_;
  std::function<void(const Json &)> send_;
  std::function<void()> refresh_;
  std::vector<Held> held_; // as they went down
  std::optional<Tap> tap_;
  Record recording_;
  int recorder_ = 0;
};

} // namespace td
