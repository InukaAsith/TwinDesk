// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// See alerts.h: {battery,disconnect,task}-alerts.js, function by function.
#include "alerts.h"
#include "jstext.h"
#include <algorithm>

namespace td {

namespace {
constexpr double kLowAt = 15, kLowAgain = 20, kFullAt = 100, kFullAgain = 95;
constexpr int64_t kTaskMs = 24LL * 60 * 60 * 1000;
Json answer(int code, Json body) { return Json{{"code", code}, {"body", std::move(body)}}; }
Json refused(int code, const char *why) { return answer(code, Json{{"ok", false}, {"error", why}}); }
bool taskId(const Json &v) {
  return v.kind() == Json::String && v.s().size() == 32 && v.s().find_first_not_of("0123456789abcdef") == std::string::npos;
}
} // namespace

// ---- battery ----

void BatteryAlerts::sync() {
  const bool on = on_();
  if (on == enabled_) return;
  enabled_ = on;
  if (!on) states_.clear();
}
void BatteryAlerts::begin(const Session &s) {
  sync();
  if (s.id.empty() || js::length(s.id) > 200) return;
  if (const auto was = current_.find(s.id); was != current_.end() && was->second != s.key) states_[s.id].erase(was->second);
  current_[s.id] = s.key, named_[s.id] = js::cut(s.name, 80);
}
void BatteryAlerts::end(const Session &s) {
  const auto was = current_.find(s.id);
  if (was == current_.end() || was->second != s.key) return;
  states_[s.id].erase(s.key), current_.erase(was);
}
void BatteryAlerts::forget(const std::string &id) {
  if (!id.empty()) states_.erase(id), current_.erase(id);
}
void BatteryAlerts::info(const Json &m, const Session &s) {
  sync();
  if (!enabled_) return;
  const auto was = current_.find(s.id);
  if (was == current_.end() || was->second != s.key) return;
  if (!s.name.empty()) named_[s.id] = js::cut(s.name, 80);
  const Json &b = m["battery"], &c = m["charging"];
  if (b.kind() != Json::Number || !(b.num() >= 0 && b.num() <= 100) || c.kind() != Json::Bool) return;
  const double battery = b.num();
  const bool charging = c.yes();
  State &st = states_[s.id][s.key];
  bool low = false, full = false;
  if (st.low) {
    if (battery >= kLowAgain || charging) st.low = false;
  } else if (battery <= kLowAt && !charging) st.low = low = true;
  if (charging && battery >= kFullAt) {
    if (st.ready && !st.full) st.full = full = true, st.ready = false;
  } else {
    // Again only after leaving the full zone: unplugged, or down to 95%.
    if (st.full && (!charging || battery <= kFullAgain)) st.full = false, st.ready = true;
    // One that's already at 100% and plugged in when it comes hasn't been seen below full: no alert.
    if (!st.full && battery < kFullAt) st.ready = true;
  }
  const std::string name = named_[s.id];
  if (low) notify_({false, s.id, s.key, name, battery});
  if (full) notify_({true, s.id, s.key, name, battery});
}

// ---- one that dropped ----

DisconnectWatch::~DisconnectWatch() {
  for (const auto &x : waiting_) clock_.cancel(x.second);
}
void DisconnectWatch::cancel(const std::string &id) {
  if (const auto x = waiting_.find(id); x != waiting_.end()) clock_.cancel(x->second), waiting_.erase(x);
}
void DisconnectWatch::unshow(const std::string &id) {
  const auto x = shown_.find(id);
  if (x == shown_.end()) return;
  const int n = x->second;
  shown_.erase(x), h_.unnote(n);
}
void DisconnectWatch::begin(const Session &s) {
  if (s.id.empty()) return;
  begun_.insert(s.key), live_[s.id] = s.key;
  cancel(s.id), unshow(s.id); // back: "disconnected" isn't true any more
}
void DisconnectWatch::end(const Session &s) {
  if (s.id.empty() || ended_.count(s.key)) return;
  const auto now = live_.find(s.id);
  const bool mine = now != live_.end() && now->second == s.key, begun = begun_.count(s.key);
  if (begun && !mine) return; // the late close of one that a newer one replaced
  ended_.insert(s.key), live_.erase(s.id);
  if (!s.authed || s.meant) return;
  cancel(s.id);
  if (!h_.enabled()) return;
  waiting_[s.id] = clock_.after(kDelayMs, [this, id = s.id, name = js::cut(s.name, 80)] {
    waiting_.erase(id);
    if (!h_.enabled() || live_.count(id)) return;
    if (const int n = h_.notify(id, name)) shown_[id] = n;
  });
}
void DisconnectWatch::reset() {
  live_.clear();
  while (!waiting_.empty()) cancel(std::string(waiting_.begin()->first));
  std::vector<std::pair<int, std::string>> all; // the oldest first
  for (const auto &x : shown_) all.emplace_back(x.second, x.first);
  std::sort(all.begin(), all.end());
  for (const auto &x : all) unshow(x.second);
}

// ---- a command that ended ----

void TaskAlerts::policy(const Json &m, const std::string &id, const void *socket) {
  if (m["on"].kind() != Json::Bool || !h_.live(id, socket)) return;
  const auto x = std::find_if(owners_.begin(), owners_.end(), [&](const auto &o) { return o.first == id; });
  const bool on = m["on"].yes(), changed = x != owners_.end() && (x->second != socket || !on);
  if (on) x != owners_.end() ? void(x->second = socket) : void(owners_.emplace_back(id, socket));
  else if (x != owners_.end()) owners_.erase(x);
  prune(changed);
}
void TaskAlerts::prune(bool changed) {
  const size_t was = owners_.size();
  owners_.erase(std::remove_if(owners_.begin(), owners_.end(), [&](const auto &o) { return !h_.live(o.first, o.second); }), owners_.end());
  if ((changed || owners_.size() != was) && owners_.empty()) tasks_.clear();
}
bool TaskAlerts::label(std::string &title) {
  title = js::trim(title);
  if (title.empty() || js::length(title) > 80) return false;
  for (size_t k = 0; k < title.size();) if (const uint32_t u = js::letter(title, k); js::unseen(u) || u == 0x2028 || u == 0x2029) return false;
  return true;
}
Json TaskAlerts::act(const std::string &what, const Json &body) {
  if (what == "start") {
    std::string title = body["title"].kind() == Json::String ? body["title"].s() : "";
    if (!label(title)) return refused(400, "Invalid task label");
    if (!phones()) return refused(409, "Connect a phone and turn on Task alerts on it");
    const int64_t now = h_.now();
    for (auto x = tasks_.begin(); x != tasks_.end();) x = x->second.until <= now ? tasks_.erase(x) : std::next(x);
    if (tasks_.size() >= kTasks) return refused(429, "Too many pending task alerts");
    const std::string id = h_.id();
    tasks_[id] = {title, now + kTaskMs};
    return answer(200, Json{{"ok", true}, {"id", id}});
  }
  const Json &id = body["id"];
  if (!taskId(id) || (what == "finish" && body["ok"].kind() != Json::Bool)) return refused(400, "Invalid task alert");
  const auto x = tasks_.find(id.s());
  const std::optional<Task> task = x == tasks_.end() ? std::nullopt : std::optional<Task>(x->second);
  if (task) tasks_.erase(x);
  if (what == "cancel") return answer(200, Json{{"ok", true}});
  if (!task || task->until <= h_.now() || !phones()) return refused(409, "Task alert session ended; start a new watch");
  for (const auto &o : owners_) h_.send(o.first, Json{{"t", "task.alert"}, {"id", id}, {"title", task->title}, {"ok", body["ok"]}});
  return answer(200, Json{{"ok", true}});
}

} // namespace td
