// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Mac's helper is asked to watch, and what it draws: the app or window in front (ReZume: mac/main.js' watch), a phone on the cable
// (shared/usbadb.js' watch) and a plugin's crossing animation (shared/crossanim.js). The crossing has a helper of its own here.
#pragma once
#include "helper.h"
#include "rezume.h"
#include "usbadb.h"

namespace td::mac {

std::unique_ptr<ReZume::Watch> frontWatch(Helper &helper); // helper outlives it

// It tells `usb` while what it returns is kept, which goes before `usb`.
std::shared_ptr<void> usbWatch(Helper &helper, UsbAdb &usb);

// The crossing's helper draws the crossings, the other one the previews: both have to know it, also after they started again.
class CrossAnim {
public:
  using Send = std::function<void(const std::string &cmd, Json args)>;
  CrossAnim(Send crossing, Send previews) : crossing_(std::move(crossing)), previews_(std::move(previews)) {}
  void set(const Json &anim); // null: ours
  void crossingReady() const { if (anim_) tell(crossing_); }
  void previewsReady() const { if (anim_) tell(previews_); }

private:
  void tell(const Send &to) const { to("crossAnim", Json{{"anim", anim_}}); }
  const Send crossing_, previews_;
  Json anim_;
};

} // namespace td::mac
