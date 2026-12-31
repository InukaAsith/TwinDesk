// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "kdeframes.h"
#include "../engine/js.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace td::kde {

namespace {
constexpr int kFirst = 1800, kLeaves = 2800; // a menu's first picture, and it on its way
constexpr int kReplay = 220, kSlow = 500;
constexpr int kSlack = 2; // scales that aren't whole, and even sizes of video
// Sizes come in bursts while a window is resized. A menu needs its picture soon, also when it's wholly inside its window
// and the size never changes.
constexpr int kResizeWait = 350, kMenuWait = 85, kMenuRefresh = 180;

double round(double v) { return std::floor(v + 0.5); }

struct Rect {
  double x, y, width, height; // whole pixels
};
struct Plane {
  size_t at;
  int width, height;
};
void planes(int width, int height, Plane (&p)[3]) {
  const int w = (width + 1) / 2, h = (height + 1) / 2;
  const size_t y = size_t(width) * height;
  p[0] = {0, width, height}, p[1] = {y, w, h}, p[2] = {y + size_t(w) * h, w, h};
}

// The part of it that is `rect`. What a menu above covers stays as it last was; the rest goes on, also with a submenu open.
std::shared_ptr<Picture> extract(const Picture &frame, const Rect &rect, const Rect *covers, size_t count, const PicturePtr &previous) {
  const auto out = std::make_shared<Picture>(int(rect.width), int(rect.height));
  out->bt709 = frame.bt709;
  const bool restore = previous && previous->width == out->width && previous->height == out->height;
  Plane src[3], dst[3];
  planes(frame.width, frame.height, src), planes(out->width, out->height, dst);
  for (int p = 0; p < 3; p++) {
    const auto &[start, sw, sh] = src[p];
    const auto &[at, w, h] = dst[p];
    const int x = std::min(sw - w, int(rect.x) >> (p ? 1 : 0)), y = std::min(sh - h, int(rect.y) >> (p ? 1 : 0));
    for (int row = 0; row < h; row++) memcpy(out->data.get() + at + size_t(row) * w, frame.data.get() + start + size_t(y + row) * sw + x, size_t(w));
    if (!restore) continue;
    const double step = p ? 2 : 1;
    for (const Rect *c = covers; c < covers + count; c++) {
      const int left = int(std::max(0.0, std::floor((c->x - rect.x) / step))), right = int(std::min(double(w), std::ceil((c->x + c->width - rect.x) / step)));
      if (right <= left) continue;
      const int top = int(std::max(0.0, std::floor((c->y - rect.y) / step))), bottom = int(std::min(double(h), std::ceil((c->y + c->height - rect.y) / step)));
      for (int row = top; row < bottom; row++) {
        const size_t pos = at + size_t(row) * w;
        memcpy(out->data.get() + pos + left, previous->data.get() + pos + left, size_t(right - left));
      }
    }
  }
  return out;
}
bool fits(const Picture &f, const Rect &r) {
  return r.width > 0 && r.height > 0 && r.width <= f.width && r.height <= f.height && r.x + r.width <= f.width + kSlack && r.y + r.height <= f.height + kSlack;
}
// How far the menus go left of the window and above it: 0 or less.
std::pair<double, double> origin(const Info &i) {
  double x = 0, y = 0;
  for (const auto &m : i.menus) x = std::min(x, m.x), y = std::min(y, m.y);
  return {x, y};
}
} // namespace

bool Frames::took(size_t n) {
  used_ += n;
  if (left()) return true;
  used_ = 0;
  if (!picture_) {
    const auto u32 = [&](int at) { return uint32_t(head_[at]) | uint32_t(head_[at + 1]) << 8 | uint32_t(head_[at + 2]) << 16 | uint32_t(head_[at + 3]) << 24; };
    const uint32_t w = u32(0), h = u32(4);
    if (!w || !h || w > 8192 || h > 8192 || w * h > 16777216) return false;
    picture_ = std::make_shared<Picture>(int(w), int(h));
    picture_->bt709 = h > 576;
    return true;
  }
  const PicturePtr p = std::move(picture_);
  picture_ = nullptr;
  width = p->width, height = p->height;
  got_(p);
  return true;
}

Info::Info(const Json &m) : width(m["width"].num()), height(m["height"].num()), scale(m["scale"].num()) {
  const auto area = [](const Json &r) { return Area{r["x"].num(), r["y"].num(), r["width"].num(), r["height"].num()}; };
  if (js::truthy(m["capture"])) capture = area(m["capture"]);
  for (const Json &x : m["menus"].list()) {
    Menu e;
    static_cast<Area &>(e) = area(x);
    e.uuid = x["uuid"].s(), e.excluded = js::truthy(x["excluded"]);
    menus.push_back(std::move(e));
  }
}
bool Info::matches(int w, int h) const {
  const Area a = whole();
  return std::fabs(w - a.width * scale) <= kSlack && std::fabs(h - a.height * scale) <= kSlack;
}

// ---- one stream ----

void Layer::to(Send send) {
  send_ = std::move(send);
  flush();
}
void Layer::publish(PicturePtr p) {
  if (!previous_ && started_) clock_.cancel(std::exchange(initial_, 0)), elapsed("first frame");
  previous_ = std::move(p), pending_ = true;
  flush();
}
void Layer::elapsed(const char *stage) {
  const int64_t ms = clock_.now() - *started_;
  if (ms >= kSlow && log_) log_("slow popup " + std::string(stage) + " " + std::to_string(ms) + " ms");
}
void Layer::refresh() {
  if (started_) {
    elapsed("WebRTC connected");
    connected_ = true;
    // The line can be up before the other side has its decoder.
    clock_.cancel(replay_);
    replay_ = clock_.after(kReplay, [this] {
      replay_ = 0;
      if (previous_) publish(previous_);
    });
  }
  if (previous_) publish(previous_);
}
void Layer::flush() {
  if (!pending_ || !send_) return;
  pending_ = false;
  send_(previous_);
}
void Layer::clear() {
  for (int *t : {&initial_, &outbound_, &replay_}) clock_.cancel(std::exchange(*t, 0));
}

// ---- all of them ----

LayerPtr Layers::popup(const std::string &uuid, Fail fail) {
  const auto l = std::make_shared<Layer>(clock_, log_);
  l->started_ = clock_.now();
  if (fail) { // without a picture nobody may be left with a menu that can't be seen: it goes, never its window
    const auto late = [this, uuid, fail, me = l.get()](const std::string &why) {
      const auto i = menus_.find(uuid);
      if (i == menus_.end() || i->second.get() != me) return;
      const LayerPtr keep = i->second;
      const Fail say = fail; // clear() lets go of this
      keep->clear();
      say(why);
    };
    l->initial_ = clock_.after(kFirst, [late] { late("KWin did not provide a popup frame"); });
    l->outbound_ = clock_.after(kLeaves, [late, me = l.get()] { late(me->connected_ ? "Popup video did not start sending" : "Popup WebRTC handshake timed out"); });
  }
  menus_[uuid] = l;
  // A new connection doesn't make a menu that stands still draw itself.
  if (const auto had = cached_.find(uuid); had != cached_.end()) l->publish(had->second);
  return l;
}
void Layers::stop(const std::string &uuid, const LayerPtr &l) {
  l->clear();
  l->send_ = nullptr;
  if (const auto i = menus_.find(uuid); i != menus_.end() && i->second == l) menus_.erase(i);
}
void Layers::stopAll() {
  for (const auto &[uuid, l] : std::map(menus_)) stop(uuid, l);
}

bool Layers::geometry(const Info &info) {
  for (auto i = cached_.begin(); i != cached_.end();) {
    const bool there = std::any_of(info.menus.begin(), info.menus.end(), [&](const Info::Menu &m) { return m.uuid == i->first && !m.excluded; });
    i = there ? std::next(i) : cached_.erase(i);
  }
  if (info_ && !info_->menus.empty()) lastMenu_ = info_;
  info_ = info;
  return waiting_ && push(PicturePtr(waiting_), false);
}

// A PipeWire node opened again can keep the size it had with the menus: cut at where the window was in it. Of an unknown
// size it's still good for a window alone.
void Layers::recover(const PicturePtr &frame) {
  if (lastMenu_ && lastMenu_->matches(frame->width, frame->height)) {
    const auto [x, y] = origin(*lastMenu_);
    const Rect r{round(-x * lastMenu_->scale), round(-y * lastMenu_->scale), round(info_->width * info_->scale), round(info_->height * info_->scale)};
    if (fits(*frame, r)) return main->publish(extract(*frame, r, nullptr, 0, nullptr));
  }
  main->publish(frame);
}

bool Layers::push(const PicturePtr &frame, bool reopened) {
  waiting_ = nullptr;
  if (!info_ || !info_->capture) return main->publish(frame), true;
  const Info &g = *info_;
  // PipeWire's word and KWin's come in any order: never a larger picture shown as it was laid out before.
  if (!g.matches(frame->width, frame->height)) {
    if (reopened && g.menus.empty()) recover(frame);
    else waiting_ = frame;
    return false;
  }
  if (g.menus.empty()) return lastMenu_.reset(), main->publish(frame), true;
  const auto [left, top] = origin(g);
  const auto pixel = [&](double n) { return round(n * g.scale); };
  std::vector<Rect> regions;
  const auto region = [&, left = left, top = top](const Area &r) {
    regions.push_back({std::max(0.0, pixel(r.x - left)), std::max(0.0, pixel(r.y - top)), std::min(double(frame->width), pixel(r.width)), std::min(double(frame->height), pixel(r.height))});
  };
  region({0, 0, g.width, g.height});
  for (const auto &m : g.menus) region(m);
  for (size_t i = 0; i < regions.size(); i++) {
    const Info::Menu *menu = i ? &g.menus[i - 1] : nullptr;
    if (menu && menu->excluded) continue;
    const auto at = menu ? menus_.find(menu->uuid) : menus_.end();
    const LayerPtr layer = !menu ? main : at != menus_.end() ? at->second : nullptr;
    Rect &r = regions[i];
    if (!layer || !fits(*frame, r)) continue;
    r.x = std::min(r.x, frame->width - r.width), r.y = std::min(r.y, frame->height - r.height);
    const PicturePtr had = layer->previous_, p = extract(*frame, r, regions.data() + i + 1, regions.size() - i - 1, had);
    // What lights up in a menu mostly leaves its window as it was.
    if (had && had->width == p->width && had->height == p->height && !memcmp(p->data.get(), had->data.get(), p->size)) continue;
    if (menu) cached_[menu->uuid] = p;
    layer->publish(p);
  }
  return true;
}

// ---- the capture ----

Capture::Capture(Clock &clock, Open open, Log log) : clock_(clock), open_(std::move(open)), log_(std::move(log)), layers_(clock, log_) { start(); }

void Capture::start() {
  frames_ = std::make_shared<Frames>([this, turn = ++turn_](const PicturePtr &p) { if (!stopped_ && turn == turn_) distribute(p); });
  close_ = open_(frames_);
}
void Capture::distribute(const PicturePtr &p) {
  const bool accepted = layers_.push(p, reopened_);
  if (!info_ || info_->matches(p->width, p->height)) {
    if (accepted) clearWatch();
    reopened_ = false;
  } else watch(info_->menus.empty() ? kResizeWait : kMenuWait);
}

// Opened again at most once for each change that doesn't settle. The connections stay, and what's on its way from before goes.
void Capture::watch(int ms) {
  if (timer_ || reopened_ || stopped_) return;
  timer_ = clock_.after(ms, [this] {
    timer_ = 0, reopened_ = true;
    const Area a = info_->whole();
    if (log_) log_("refreshing capture: " + std::to_string(frames_->width) + "x" + std::to_string(frames_->height) + ", expected " + js::str(Json(round(a.width * info_->scale))) + "x" + js::str(Json(round(a.height * info_->scale))) + ", " + std::to_string(info_->menus.size()) + " menus");
    close_();
    layers_.forget();
    start();
  });
}

void Capture::geometry(const Info &next) {
  if (stopped_) return;
  const auto same = [](const Info::Menu &a, const Info::Menu &b) { return a.uuid == b.uuid; };
  const size_t had = info_ ? info_->menus.size() : 0;
  const bool transition = had != next.menus.size() || (had && !std::equal(next.menus.begin(), next.menus.end(), info_->menus.begin(), same));
  const Area now = next.whole(), old = info_ ? info_->whole() : now;
  if (transition || !info_ || info_->scale != next.scale || old.width != now.width || old.height != now.height) clearWatch(), reopened_ = false;
  info_ = next;
  if (layers_.geometry(next)) return clearWatch();
  if (frames_->width && !next.matches(frames_->width, frames_->height)) watch(transition || !next.menus.empty() ? kMenuWait : kResizeWait);
  else if (transition) watch(kMenuRefresh);
}

void Capture::stop() {
  if (std::exchange(stopped_, true)) return;
  clearWatch();
  layers_.stopAll();
  close_();
}

} // namespace td::kde
