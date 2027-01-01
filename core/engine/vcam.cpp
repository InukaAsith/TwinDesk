// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "vcam.h"
#include <algorithm>

namespace td {
namespace {
constexpr int kIdle = 5000; // no frames this long: the feed goes (it starts again with the next one)
constexpr int kLive = 2000;
} // namespace

VirtualCam::VirtualCam(Clock &clock, Json &cfg, std::unique_ptr<CamDriver> driver, Hooks h) : clock_(clock), cfg_(cfg), driver_(std::move(driver)), h_(std::move(h)) { is_.supported = bool(driver_); }
VirtualCam::~VirtualCam() {
  alive_.reset();
  for (const int t : {idle_, live_, picture_}) if (t) clock_.cancel(t);
}

int VirtualCam::rotate() const {
  const Json &r = cfg_["rotate"];
  return r.is(90) || r.is(180) || r.is(270) ? r.i() : 0;
}
void VirtualCam::setMirror(bool on) {
  cfg_.set("mirror", on);
  h_.save(), tellAll(), change();
}
void VirtualCam::turn() {
  cfg_.set("rotate", (rotate() + 90) % 360);
  h_.save(), tellAll(), change();
}
void VirtualCam::hello(int window) { windows_.insert(window), tell(window); }
void VirtualCam::tell(int window) { h_.tell(window, Json{{"vcam", ready()}, {"rotate", rotate()}, {"mirror", mirror()}}); }
void VirtualCam::tellAll() {
  const auto l = windows_;
  for (const int w : l) tell(w);
}

std::string VirtualCam::target() const { // the first unless another is chosen
  const auto l = driver_ ? driver_->targets() : std::vector<std::pair<std::string, std::string>>{};
  if (l.empty()) return "";
  return std::any_of(l.begin(), l.end(), [&](const auto &x) { return cfg_["target"].is(x.first); }) ? cfg_["target"].s() : l[0].first;
}
void VirtualCam::setTarget(const std::string &t) { // it's checked, and fed from the next frame
  const auto l = driver_ ? driver_->targets() : std::vector<std::pair<std::string, std::string>>{};
  if (std::none_of(l.begin(), l.end(), [&](const auto &x) { return x.first == t; }) || t == target() || !is_.busy.empty()) return;
  cfg_.set("target", t);
  h_.save(), stopFeed();
  is_.installed = false, is_.message = "", set();
  check();
}

void VirtualCam::check() {
  if (!driver_) return is_.checked = true, is_.supported = false, is_.message = "Not on this computer", set();
  driver_->check(target(), safe([this](const CamDriver::Is &r) {
    is_.checked = true;
    if (r.error.empty()) is_.supported = r.supported, is_.installed = r.installed, is_.message = r.message;
    else is_.message = "Couldn’t check the virtual camera: " + r.error;
    set();
    if (on() && is_.supported && !is_.installed && is_.busy.empty()) install();
  }));
}
void VirtualCam::setOn(bool on) {
  cfg_.set("virtual", on), h_.save();
  if (on && !is_.checked) return check();
  if (on && is_.supported && !is_.installed) return install();
  if (!on) is_.message = "";
  set();
}
void VirtualCam::install() {
  if (!is_.busy.empty() || !driver_) return;
  is_.busy = "install", is_.message = "", set();
  const auto over = safe([this](const std::string &error) {
    if (!error.empty()) return is_.message = error, is_.busy = "", set();
    driver_->check(target(), safe([this](const CamDriver::Is &r) {
      if (!r.error.empty()) is_.message = r.error;
      else is_.installed = r.installed, is_.message = r.installed ? "" : !r.message.empty() ? r.message : "It didn’t install";
      is_.busy = "", set();
    }));
  });
  driver_->install(safe([this](const std::string &text) { is_.message = text, set(); }), target(), over);
}
void VirtualCam::remove() { // the switch goes off with it
  if (!is_.busy.empty() || !driver_) return;
  cfg_.set("virtual", false), h_.save();
  is_.busy = "remove", is_.message = "", set();
  stopFeed();
  driver_->remove(target(), safe([this](const std::string &error) {
    if (error.empty()) is_.installed = false;
    else is_.message = "Couldn’t remove it: " + error;
    driver_->check(target(), safe([this](const CamDriver::Is &r) {
      if (r.error.empty()) is_.installed = r.installed;
      is_.busy = "", set();
    }));
  }));
}

void VirtualCam::frame(std::string b) {
  if (!ready() || b.size() != kFrame) return;
  const int64_t was = std::exchange(lastFrame_, clock_.now());
  if (lastFrame_ - was > kLive) change(); // the tab's "live" comes and goes with the frames
  if (live_) clock_.cancel(live_);
  live_ = clock_.after(kLive + 100, [this] { live_ = 0, change(); });
  startFeed();
  if (idle_) clock_.cancel(std::exchange(idle_, 0));
  if (!driver_->always()) idle_ = clock_.after(kIdle, [this] { idle_ = 0, stopFeed(); });
  if (!feed_ || blocked_) return; // the one before is still on its way: this one is left out
  blocked_ = true;
  feed_->write(std::move(b));
}
void VirtualCam::preview(const std::string &b) {
  if (b.size() > 2000000) return;
  const int64_t was = std::exchange(lastPreview_, clock_.now());
  if (lastPreview_ - was > kLive) change(); // the tab's picture came
  if (picture_) clock_.cancel(picture_);
  picture_ = clock_.after(kLive + 100, [this] { picture_ = 0, change(); }); // … or stopped
  h_.page(b);
}

void VirtualCam::startFeed() {
  if (feed_ || !ready()) return;
  const int n = ++fed_;
  CamDriver::Of of;
  of.exit = safe([this, n] {
    leaving_.erase(n);
    if (n != fed_ || !feed_) return;
    feed_.reset(), blocked_ = false;
    if (driver_->always()) clock_.after(2000, safe([this] { sync(); })); // Linux: again a moment after it stops
  });
  of.drain = safe([this, n] { if (n == fed_) blocked_ = false; });
  feed_ = driver_->feed(target(), of);
}
void VirtualCam::stopFeed() {
  if (idle_) clock_.cancel(std::exchange(idle_, 0));
  blocked_ = false;
  if (!feed_) return;
  feed_->letGo();
  leaving_[fed_] = std::move(feed_);
  clock_.after(1000, safe([this, n = fed_] { leaving_.erase(n); }));
}
void VirtualCam::sync() { // the windows feed the camera while it's ready; Linux's feed runs all that while
  const bool is = ready();
  if (driver_ && driver_->always() && is) startFeed();
  else if (!is) stopFeed();
  if (is == wasReady_) return;
  wasReady_ = is;
  tellAll();
  if (h_.ready) h_.ready(is);
}

Json VirtualCam::view() const {
  Json targets;
  if (driver_) for (const auto &[value, label] : driver_->targets()) targets.push(Json{{"value", value}, {"label", label}});
  const std::string t = target();
  return Json{{"checked", is_.checked}, {"supported", is_.supported}, {"installed", is_.installed}, {"busy", is_.busy}, {"message", is_.message}, {"on", on()}, {"ready", ready()},
    {"name", driver_ ? driver_->name(t) : ""}, {"targets", targets}, {"target", t}, {"removable", !driver_ || driver_->removable(t)},
    {"live", ready() && clock_.now() - lastFrame_ < kLive}, {"picture", clock_.now() - lastPreview_ < kLive}, {"rotate", rotate()}, {"mirror", mirror()}};
}

} // namespace td
