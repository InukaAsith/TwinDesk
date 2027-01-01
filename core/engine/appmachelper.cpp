// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmachelper.h"
#include "js.h"

namespace td::mac {

std::unique_ptr<ReZume::Watch> frontWatch(Helper &helper) {
  const auto changed = std::make_shared<std::function<void()>>(); // none: not watched
  const std::weak_ptr<std::function<void()>> weak = changed;
  helper.onEvent.push_back([weak](const std::string &name, const Json &) {
    const auto f = name == "front" ? weak.lock() : nullptr;
    if (const auto fn = f ? *f : std::function<void()>()) fn();
  });
  helper.onReady.push_back([weak, &helper] { // one that started again watches again
    const auto f = weak.lock();
    if (f && *f) helper.request("frontWatch", Json{{"on", true}}, [](const std::string &, const Json &) {});
  });
  auto w = std::make_unique<ReZume::Watch>();
  w->start = [changed, &helper](std::function<void()> fn, ReZume::Yes answered) {
    *changed = std::move(fn);
    helper.request("frontWatch", Json{{"on", true}}, [answered = std::move(answered)](const std::string &why, const Json &m) { answered(why.empty() && js::truthy(m["ax"])); });
  };
  w->stop = [changed, &helper] { *changed = nullptr, helper.send("frontWatch", Json{{"on", false}}); };
  return w;
}

std::shared_ptr<void> usbWatch(Helper &helper, UsbAdb &usb) {
  const auto kept = std::make_shared<UsbAdb *>(&usb);
  const std::weak_ptr<UsbAdb *> weak = kept;
  const auto arm = [weak, &helper] {
    if (!weak.expired()) helper.request("usbWatch", Json(std::initializer_list<std::pair<std::string, Json>>{}), [weak](const std::string &why, const Json &m) {
      if (const auto u = weak.lock()) (*u)->answered(why.empty() ? std::optional<bool>(js::truthy(m["present"])) : std::nullopt); // an older helper: the system is asked
    }, 5000);
  };
  helper.onEvent.push_back([weak](const std::string &name, const Json &m) {
    if (const auto u = name == "usbAdb" ? weak.lock() : nullptr) (*u)->event(js::truthy(m["present"]));
  });
  helper.onExit.push_back([weak] { if (const auto u = weak.lock()) (*u)->answered({}); });
  helper.onReady.push_back(arm);
  if (helper.running()) arm();
  return kept;
}

void CrossAnim::set(const Json &anim) {
  anim_ = anim;
  tell(crossing_), tell(previews_);
}

} // namespace td::mac
