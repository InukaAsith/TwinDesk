// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "helper.h"

namespace td {

constexpr int kRestartMs = 1000;
constexpr size_t kLine = 64 * 1024 * 1024; // a picture

Helper::~Helper() {
  *alive_ = false;
#ifdef __APPLE__
  if (child_) child_->finishHelper();
#endif
  loop_.cancel(again_);
  for (const auto &x : pending_) loop_.cancel(x.second.timer);
}

void Helper::start() {
  stopped_ = false;
  if (child_) return;
  loop_.cancel(again_);
  again_ = 0;
  if (const std::string why = o_.canRun ? o_.canRun() : ""; !why.empty()) {
    error_ = why;
    const auto l = onExit;
    for (const auto &fn : l) fn();
    return;
  }
  up_ = false;
  child_ = std::make_unique<Child>(loop_, o_.command(), [this](const Json &m) { said(m); }, [this] { gone(); }, kLine);
}
void Helper::stop() {
  stopped_ = true;
  loop_.cancel(again_);
  again_ = 0;
  if (!child_) return;
#ifdef __APPLE__
  child_->finishHelper();
#endif
  child_ = nullptr;
  failAll("helper exited");
}

void Helper::gone() {
  child_ = nullptr;
  failAll("helper exited");
  if (error_.empty()) error_ = "The helper stopped";
  fails_ = up_ ? 0 : fails_ + 1; // ends right after starting: tried less often
  const auto alive = alive_;
  const auto l = onExit;
  for (const auto &fn : l) {
    fn();
    if (!*alive) return;
  }
  if (!stopped_ && !child_ && !again_) again_ = loop_.after(kRestartMs * std::min(30, 1 + fails_ * fails_), [this] { again_ = 0, start(); });
}
void Helper::failAll(const char *why) {
  const auto l = std::move(pending_);
  pending_.clear();
  for (const auto &x : l) {
    loop_.cancel(x.second.timer);
    loop_.post([fn = x.second.done, why] { fn(why, Json()); });
  }
}

void Helper::ready() {
  const auto l = onReady;
  for (const auto &fn : l) fn();
}
void Helper::event(const std::string &name, const Json &m) {
  const auto l = onEvent;
  for (const auto &fn : l) fn(name, m);
}
void Helper::said(const Json &m) {
  if (m["event"].is("ready")) return error_.clear(), fails_ = 0, up_ = true, composited_ = m["composited"].yes(), ready();
  if (m["event"].kind() == Json::String && !m["event"].s().empty()) return event(m["event"].s(), m);
  const auto x = m["id"].kind() == Json::Number ? pending_.find(m["id"].i()) : pending_.end();
  if (x == pending_.end()) return;
  const Pending p = std::move(x->second);
  pending_.erase(x);
  loop_.cancel(p.timer);
  const std::string &why = m["error"].s();
  p.done(m["ok"] ? "" : why.empty() ? "failed" : why, m);
}

bool Helper::send(const std::string &cmd, Json args) {
  if (!child_) return false;
  args.set("cmd", cmd);
  child_->say(args);
  return true;
}
void Helper::request(const std::string &cmd, Json args, Reply done, int ms) {
  if (!child_) return loop_.post([done = std::move(done)] { done("helper not running", Json()); });
  const int id = next_++;
  args.set("id", id);
  const int timer = loop_.after(ms, [this, id, cmd] {
    const Pending p = std::move(pending_[id]);
    pending_.erase(id);
    p.done("helper: " + cmd + " timed out", Json());
  });
  pending_[id] = {std::move(done), timer};
  send(cmd, std::move(args));
}

} // namespace td
