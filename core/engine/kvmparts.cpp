// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "kvmparts.h"

namespace td {
namespace kvmpart {

void Gestures::combo(const std::vector<const char *> &codes) { // as they are: no Ctrl and Command swap for these
  for (const char *c : codes) o_.helper("inject", Json{{"ev", Json{{"t", "k.kd"}, {"code", c}}}});
  for (auto c = codes.rbegin(); c != codes.rend(); ++c) o_.helper("inject", Json{{"ev", Json{{"t", "k.ku"}, {"code", *c}}}});
}
void Gestures::on(const Json &m) {
  const std::string &g = m["g"].s();
  const Json &phase = m["phase"];
  const auto pinch = [this](double v, const char *p) { o_.helper("gesture", Json{{"kind", "zoom"}, {"v", v}, {"phase", p}}); };
  if (mac_ && !o_.keys && g == "dock" && o_.dockSwipes) { // real swipes: macOS moves Spaces with the fingers
    const int motion = isInt(m["motion"]) ? m["motion"].i() : 0;
    if (motion < 1 || motion > 4) return;
    const bool good = phase.is("begin") || phase.is("change") || phase.is("end") || phase.is("cancel");
    return o_.helper("gesture", Json{{"kind", "dock"}, {"motion", motion == 4 ? 3 : motion}, {"v", finite(m["v"])}, {"exit", finite(m["exit"])}, {"phase", good ? phase : Json("change")}});
  }
  if (mac_ && !o_.keys && g == "zoom") { // one from a PC may have no phases: begun here, and ended when the steps stop
    if (!pinching_ || phase.is("begin")) pinching_ = true, pinch(0, "begin");
    if (!phase.is("begin")) pinch(finite(m["v"]), "change");
    clock_.cancel(pinch_), pinch_ = 0;
    const auto end = [this, pinch] { pinch_ = 0, pinching_ = false, pinch(0, "end"); };
    if (phase.is("end")) end();
    else pinch_ = clock_.after(250, end);
    return;
  }
  if (g == "dock") { // a system swipe acts once, at its end, on what it meant
    if (phase.is("end") && m["mean"].kind() == Json::String && !m["mean"].is("dock")) on(Json{{"g", m["mean"]}});
    return;
  }
  if (g == "zoom") { // for every 0.15 of it one step
    if (phase.is("begin")) zoom_ = 0;
    const double v = finite(m["v"]);
    zoom_ += o_.atOnce ? std::max(-10.0, std::min(10.0, v)) : v;
    int notches = 0; // the wheel up makes it bigger
    if (o_.atOnce) notches = -int(zoom_ / 0.15), zoom_ += notches * 0.15;
    for (; !o_.atOnce && zoom_ >= 0.15; zoom_ -= 0.15) mac_ ? combo({"MetaLeft", "Equal"}) : void(notches--);
    for (; !o_.atOnce && zoom_ <= -0.15; zoom_ += 0.15) mac_ ? combo({"MetaLeft", "Minus"}) : void(notches++);
    if (!notches) return;
    const auto inject = [this](Json ev) { o_.helper("inject", Json{{"ev", std::move(ev)}}); };
    inject(Json{{"t", "k.kd"}, {"code", "ControlLeft"}});
    inject(Json{{"t", "k.wh"}, {"dx", 0}, {"dy", notches}, {"mode", "line"}});
    return inject(Json{{"t", "k.ku"}, {"code", "ControlLeft"}});
  }
  const auto click = [this](int b) { for (const char *t : {"k.md", "k.mu"}) o_.helper("inject", Json{{"ev", Json{{"t", t}, {"b", b}}}}); };
  if (g == "smartZoom") return combo({mac_ ? "MetaLeft" : "ControlLeft", "Digit0"});
  if (g == "back") return mac_ ? combo({"MetaLeft", "BracketLeft"}) : click(3);
  if (g == "forward") return mac_ ? combo({"MetaLeft", "BracketRight"}) : click(4);
  if (g == "overview") return mac_ ? o_.missionControl("") : win_ ? combo({"MetaLeft", "Tab"}) : combo({"MetaLeft"});
  if (g == "appWindows" || g == "desktop") return mac_ ? o_.missionControl(g == "desktop" ? "1" : "2") : combo({"MetaLeft", "KeyD"});
  if (g == "spaceLeft" || g == "spaceRight") {
    const char *arrow = g == "spaceLeft" ? "ArrowLeft" : "ArrowRight";
    return mac_ ? combo({"ControlLeft", arrow}) : combo({"ControlLeft", win_ ? "MetaLeft" : "AltLeft", arrow});
  }
  if (g != "launcher") return; // turning means nothing everywhere
  if (!mac_) return win_ ? combo({"MetaLeft"}) : combo({"MetaLeft", "KeyA"});
  o_.launcher([this, a = std::weak_ptr<int>(alive_)] { if (a.lock()) combo({"MetaLeft", "Space"}); });
}

} // namespace kvmpart
} // namespace td
