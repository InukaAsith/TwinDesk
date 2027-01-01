// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › the mixer › This device: this computer's sound on more of its own speakers at once: shared/own-sound.js.
// settings.audio.ownMode: system (its default speaker, nothing here) or custom (also ownOuts [{id, vol, delay}]). What's captured is the
// sound without TwinDesk's own, so what we play is never captured again. tdsound does it. The page names the speakers as its web view
// does, tdsound as the system does: it's the same name for both. engine/test/ownsound.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include <functional>
#include <memory>

namespace td {

class OwnSound {
public:
  struct Hooks {
    std::function<Json()> cfg; // settings.audio
    std::function<void(const Json &part)> save; // of it
    std::function<void()> change;
    std::function<void(std::function<void(bool ok, const std::string &label)>)> acquire; // as Sound's
    std::function<void()> release;
    std::function<void(const Json &outs, const std::string &label)> play; // tdsound's; null: it ends
  };
  OwnSound(Hooks h, std::string unsupported) : on_(std::move(h)), why_(std::move(unsupported)) {}
  ~OwnSound() { *alive_ = false; }
  OwnSound(const OwnSound &) = delete;

  void call(const Json &v); // the page's soundOwn: a list, {mode} or {def}
  void page(const Json &list) { names_ = list, tell(); } // the speakers as the page lists them: [{id, name}]
  void system(const Json &list) { here_ = list, tell(); } // … and tdsound
  void apply();
  void failed(); // tdsound couldn't capture, or ended
  void stop();
  Json view() const;
  static Json clean(const Json &outs);

private:
  Json outs() const;
  void tell();

  const Hooks on_;
  const std::string why_;
  std::string def_, label_, unsupported_;
  Json names_, here_;
  bool asking_ = false, playing_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
