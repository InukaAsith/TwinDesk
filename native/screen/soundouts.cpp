// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "soundouts.h"
#include <chrono>

namespace td {

int64_t soundClock() { return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

void SoundOuts::relist() {
  auto l = system_.speakers();
  list_ = std::move(l);
  {
    std::lock_guard<std::mutex> l2(lock_);
    for (const auto &x : outs_) if (x.second->stream && x.second->stream->dead()) x.second->stream.reset(); // apply() makes it again
  }
  apply();
}

// Where it plays: the route's speakers that are here, else the default one at the Volume.
std::vector<SoundOuts::Target> SoundOuts::targets() const {
  if (route_.kind() != Json::Array) return {{"", master_, 0}};
  std::vector<Target> out;
  for (const Json &o : route_.list()) {
    std::string id = o["id"].s();
    if (std::none_of(list_.begin(), list_.end(), [&](const Speaker &s) { return s.id == id; })) {
      // A route saved by the app before this one has Chromium's own name for a speaker: 64 digits that say nothing here.
      // The default speaker, not silence.
      if (id.size() == 64 && id.find_first_not_of("0123456789abcdef") == std::string::npos) id.clear();
      else if (!id.empty()) continue;
    }
    if (std::none_of(out.begin(), out.end(), [&](const Target &t) { return t.id == id; })) out.push_back({id, o["vol"].num(), o["delay"].num()});
  }
  return out;
}

void SoundOuts::apply() {
  const auto want = playing_ ? targets() : std::vector<Target>();
  std::vector<std::shared_ptr<Out>> gone; // ended without the lock: their threads may wait for it
  {
    std::lock_guard<std::mutex> l(lock_);
    for (auto it = outs_.begin(); it != outs_.end();) {
      if (std::any_of(want.begin(), want.end(), [&](const Target &t) { return t.id == it->first; })) ++it;
      else gone.push_back(std::move(it->second)), it = outs_.erase(it);
    }
  }
  gone.clear();
  for (const Target &t : want) {
    std::shared_ptr<Out> o;
    {
      std::lock_guard<std::mutex> l(lock_);
      auto &x = outs_[t.id];
      if (!x) x = std::make_shared<Out>();
      o = x;
    }
    o->gain = float(std::clamp(t.vol, 0.0, 1.0)), o->more = std::clamp(t.delay, 0.0, 1000.0);
    if (o->stream) continue;
    o->stream = system_.play(t.id, [x = o.get()](float *b, size_t frames, int64_t after) {
      x->playout.pull(b, frames, soundClock(), after);
      const float to = x->gain, from = x->now < 0 ? to : x->now; // no click when it's turned
      for (size_t k = 0; k < frames; k++) {
        const float g = from + (to - from) * float(k) / float(frames);
        b[k * 2] *= g, b[k * 2 + 1] *= g;
      }
      x->now = to;
    });
  }
  hold();
}

// Keep speakers in sync: network + wait = sync. Off: the Sound buffer, else as small as it can be.
void SoundOuts::hold() {
  std::lock_guard<std::mutex> l(lock_);
  for (const auto &x : outs_) x.second->playout.hold(sync_ > 0 ? std::clamp(sync_ - oneWay_, 0.0, 4000.0) : buffer_, x.second->more);
}

void SoundOuts::play() {
  stop();
  playing_ = true;
  relist();
}

void SoundOuts::stop() {
  playing_ = false, lat_ = 0, oneWay_ = 0;
  apply();
}

void SoundOuts::feed(int64_t time, const uint8_t *opus, size_t len) {
  const int64_t now = soundClock();
  std::lock_guard<std::mutex> l(lock_);
  for (const auto &x : outs_) x.second->playout.push(time, opus, len, now);
}

void SoundOuts::route(const Json &m) {
  route_ = m["outs"].kind() == Json::Array ? m["outs"] : Json();
  if (m["volume"].kind() == Json::Number) master_ = m["volume"].num();
  sync_ = m["sync"].num(), buffer_ = std::clamp(m["buffer"].num(), 0.0, 1000.0);
  apply();
}

void SoundOuts::volume(const Json &v) { master_ = std::clamp(v.num(), 0.0, 1.0), apply(); }

bool SoundOuts::measure(double rtt) {
  if (!playing_) return false;
  if (list_.empty()) relist(); // no sound server: is it back?
  double waited = 0;
  {
    std::lock_guard<std::mutex> l(lock_);
    if (!outs_.empty()) waited = outs_.begin()->second->playout.stats().waited;
  }
  oneWay_ = rtt / 2;
  if (sync_ > 0) hold();
  const int next = int(std::floor(oneWay_ + waited + 0.5));
  return std::abs(next - lat_) >= 3 && (lat_ = next, true);
}

Json SoundOuts::info() const {
  Json outs = Json::List{};
  for (const Speaker &s : list_) {
    Json x{{"id", s.id}, {"name", s.name.empty() ? "Speaker" : s.name}};
    if (s.def) x.set("def", true);
    outs.push(x);
  }
  if (outs.list().empty()) outs.push(Json{{"id", ""}, {"name", "Speakers"}, {"def", true}});
  return Json{{"outs", outs}, {"lat", playing_ ? lat_ : 0}};
}

} // namespace td
