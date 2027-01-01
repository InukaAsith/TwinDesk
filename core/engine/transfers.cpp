// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "transfers.h"
#include <algorithm>
#include <cmath>

namespace td {

constexpr int kTickMs = 500;
constexpr int64_t kWindowMs = 4000; // the speed is over this long
constexpr size_t kMostFinished = 30;

double Transfers::Live::moved() const {
  double n = bytesDone;
  for (const auto &f : now) n += f.moved;
  return std::min(n, bytes ? bytes : n);
}
void Transfers::Live::add(double n, int64_t t) {
  if (!marks.empty() && t - marks.back().first < 200) marks.back().second += n;
  else marks.emplace_back(t, n);
  while (!marks.empty() && t - marks.front().first > kWindowMs) marks.pop_front();
}
double Transfers::Live::speed(int64_t t) const {
  double n = 0;
  for (const auto &[when, bytes_] : marks) if (t - when <= kWindowMs) n += bytes_;
  return std::floor(n * 1000 / double(std::max<int64_t>(1000, std::min(kWindowMs, t - at))) + 0.5);
}

Transfers::Live *Transfers::find(const std::string &key) {
  for (auto &t : live_) if (t.key == key) return &t;
  return nullptr;
}
void Transfers::start(Live t) {
  t.at = clock_.now();
  if (Live *had = find(t.key)) *had = std::move(t);
  else live_.push_back(std::move(t));
  tick();
  changed();
}
void Transfers::file(const std::string &key, const std::string &id, const std::string &name, double size, double held) {
  Live *t = find(key);
  if (!t) return;
  const Moving m{id, name, size, held};
  const auto x = std::find_if(t->now.begin(), t->now.end(), [&](const Moving &f) { return f.id == id; });
  if (x != t->now.end()) *x = m;
  else t->now.push_back(m);
}
void Transfers::add(const std::string &key, const std::string &id, double n) {
  Live *t = find(key);
  if (!t) return;
  for (auto &f : t->now) if (f.id == id) f.moved = std::min(f.size, f.moved + n);
  t->add(n, clock_.now());
}
void Transfers::fileEnd(const std::string &key, const std::string &id, bool ok, double size) {
  Live *t = find(key);
  if (!t) return;
  const auto x = std::find_if(t->now.begin(), t->now.end(), [&](const Moving &f) { return f.id == id; });
  if (x != t->now.end()) size = x->size, t->now.erase(x);
  if (ok) t->filesDone++, t->bytesDone += size;
}
bool Transfers::stop(const std::string &key) {
  const auto x = std::find_if(live_.begin(), live_.end(), [&](const Live &t) { return t.key == key; });
  if (x == live_.end()) return false;
  live_.erase(x);
  changed();
  return true;
}
void Transfers::finish(const std::string &key, const std::string &state, const std::string &error, const std::string &path) {
  const Live *t = find(key);
  if (!t) return;
  Finished f{"f:" + std::to_string(++n_), t->dir, t->peer, t->peerName, t->name, state, error, path, t->files, t->bytes, state == "done" ? t->bytes : t->moved(), t->filesDone, clock_.now()};
  stop(key);
  finished.push_front(std::move(f));
  if (finished.size() > kMostFinished) finished.pop_back();
  changed();
}
Json Transfers::progress(const std::string &key) const {
  for (const auto &t : live_) {
    if (t.key != key) continue;
    const double speed = t.speed(clock_.now()), m = t.moved();
    Json::List now;
    for (size_t k = t.now.size() > 4 ? t.now.size() - 4 : 0; k < t.now.size(); k++) now.push_back(Json{{"name", t.now[k].name}, {"size", t.now[k].size}, {"moved", t.now[k].moved}});
    return Json{{"moved", m}, {"filesDone", t.filesDone}, {"speed", speed}, {"left", speed > 0 && t.bytes > m ? Json(std::ceil((t.bytes - m) / speed)) : Json()}, {"now", now}};
  }
  return {};
}
void Transfers::tick() {
  if (timer_) return;
  timer_ = clock_.after(kTickMs, [this] {
    timer_ = 0;
    if (live_.empty()) return;
    if (!on_.shown || on_.shown()) changed();
    tick();
  });
}

} // namespace td
