// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appcallwin.h"
#include "js.h"

namespace td {
namespace {

constexpr int kW = 360, kH = 124, kOff = 12;
constexpr int kEndedMs = 2000, kMissedMs = 6000; // "Missed call" stays a little longer
#ifdef _WIN32
constexpr bool kBottom = true; // the corner notifications use
#else
constexpr bool kBottom = false;
#endif

} // namespace

Json AppCallWin::view() const {
  if (!from_.view) return {};
  const Json v = from_.view(), &c = v["call"];
  const bool ring = js::truthy(v["callRing"]) && js::truthy(c) && c["state"].is("ringing") && !js::truthy(c["silenced"]) && !js::truthy(c["quiet"]) && !from_.quiet();
  return Json{{"call", c}, {"ended", v["ended"]}, {"muted", v["muted"]}, {"audio", v["audio"]}, {"link", js::truthy(v["callAudio"]) ? v["link"] : Json()}, {"phone", v["name"]}, {"ring", ring}, {"ringOut", v["ringOut"].s()}};
}

void AppCallWin::make() {
  Pages::Want o;
  o.page = p_.app / ".." / "shared" / "callpop.html", o.preload = p_.app / ".." / "shared" / "preload-callpop.js", o.title = "Call";
  const std::string &lang = p_.settings()["ui"]["language"].s();
  o.query = {{"language", lang.empty() ? "en" : lang}};
  Json a{{"x", 0}, {"y", 0}, {"width", 1280}, {"height", 720}};
  for (const Json &d : p_.system()["displays"].list()) if (d["primary"].yes()) a = d["workArea"];
  o.at = {a["x"].i() + a["width"].i() - kW - kOff, a["y"].i() + (kBottom ? a["height"].i() - kH - kOff : kOff), kW, kH};
  const Json &theme = p_.settings()["ui"]["theme"];
  o.background = theme.is("dark") || (!theme.is("light") && p_.system()["dark"].yes()) ? "#2a2a2c" : "#ffffff";
  o.top = o.autoplay = true, o.taskbar = o.resizable = o.minimizable = o.maximizable = false; // autoplay: it rings
  Pages::Heard x;
  x.said = [this](const std::string &channel, const Json &args) {
    if (channel == "callpop:act") { if (const auto act = from_.act) act(args.at(0)); }
    else if (channel == "callpop:open") p_.open(from_.page);
    else if (channel == "callpop:close") close();
  };
  x.asked = [this](const std::string &, const Json &, std::function<void(const Json &)> answer) { answer(view()); };
  x.happened = [this](const std::string &what, const Json &m) {
    if (what == "closed") const auto was = std::move(page_);
    else if (what == "load" && m["at"].is("done") && page_) page_->show(false); // never takes the keyboard from what you're typing in
  };
  page_ = p_.pages.open(o, std::move(x));
}

void AppCallWin::close() {
  p_.loop.cancel(timer_), timer_ = 0;
  const auto was = std::move(page_);
}

void AppCallWin::update(const From &from) {
  from_ = from;
  const Json v = from_.view();
  if (js::truthy(v["call"]) && !from_.quiet()) {
    p_.loop.cancel(timer_), timer_ = 0;
    if (!page_) make();
  } else if (page_ && !timer_) timer_ = p_.loop.after(js::truthy(v["ended"]["missed"]) ? kMissedMs : kEndedMs, [this] { close(); });
  if (page_) page_->tell("callpop:state", view());
}

} // namespace td
