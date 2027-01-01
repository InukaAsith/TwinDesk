// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "applockprompt.h"
#include <algorithm>

namespace td {
namespace {

constexpr int kWidth = 360, kHeight = 102, kMargin = 12, kLoadMs = 5000;
#ifdef __APPLE__
const char *const kMessage = "Mac locks in {seconds} s";
#else
const char *const kMessage = "Computer locks in {seconds} s";
#endif

} // namespace

// "15 s" stays on one line: the space after a digit doesn't break.
std::string AppLockPrompt::message(int seconds) const {
  const std::string s = h_.words()(kMessage, Json{{"seconds", seconds}});
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    const bool holds = s[k] == ' ' && k && isdigit(uint8_t(s[k - 1])) && k + 1 < s.size() && !isspace(uint8_t(s[k + 1]));
    holds ? o += "\u00a0" : o += s[k];
  }
  return o;
}

void AppLockPrompt::show(int seconds, bool away, std::function<void()> cancel, std::function<void()> ready) {
  hide();
  const auto a = now_ = std::make_shared<Asking>();
  a->cancel = std::move(cancel), a->ready = std::move(ready);
  a->loading = p_.loop.after(kLoadMs, [this, a] { a->loading = 0, stop(a); });
  if (h_.wayland) return open(a, seconds, away, nullptr);
  p_.window.call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [this, a, seconds, away, alive = std::weak_ptr<bool>(alive_)](const Json &c) {
    if (alive.expired() || now_ != a) return;
    const double x = c["x"].num(), y = c["y"].num();
    const Json displays = p_.system()["displays"];
    const Json *best = nullptr;
    double least = 0;
    for (const Json &d : displays.list()) {
      const Json &b = d["bounds"];
      const double dx = std::max({b["x"].num() - x, 0.0, x - b["x"].num() - b["width"].num() + 1}), dy = std::max({b["y"].num() - y, 0.0, y - b["y"].num() - b["height"].num() + 1});
      if (const double n = dx * dx + dy * dy; !best || n < least) best = &d, least = n;
    }
    best ? open(a, seconds, away, &(*best)["workArea"]) : stop(a);
  });
}

void AppLockPrompt::open(const std::shared_ptr<Asking> &a, int seconds, bool away, const Json *work) {
  const Words words = h_.words();
  const std::string title = words(away ? "Phone moved away" : "Phone disconnected");
  Pages::Want n;
  n.page = p_.app / ".." / "shared" / "proximity-lock.html", n.preload = p_.app / ".." / "shared" / "preload-proximity-lock.js";
  n.query = {{"lang", words.language()}, {"title", title}, {"remaining", message(seconds)}, {"cancel", words("Cancel")}};
  n.at = {0, 0, kWidth, kHeight};
  if (work) n.at.x = (*work)["x"].i() + (*work)["width"].i() - kWidth - kMargin, n.at.y = (*work)["y"].i() + kMargin;
  n.title = title, n.background = h_.dark() ? "#252527" : "#ffffff";
  n.taskbar = n.resizable = n.minimizable = n.maximizable = false, n.top = !h_.wayland;
  const std::weak_ptr<Asking> weak = a;
  Pages::Heard h;
  h.said = [this, weak](const std::string &what, const Json &) {
    const auto a = weak.lock();
    if (!a || now_ != a) return;
    if (what == "proximity-lock:cancel") return stop(a);
    if (what != "proximity-lock:ready" || a->there) return;
    a->there = true;
    a->page->run("addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();document.getElementById('cancel').click()}},true)");
    if (!h_.unlocked()) return stop(a);
    a->page->show(h_.wayland);
    if (h_.wayland) return; // it starts when the desktop gives it the keyboard
    begun(a);
  };
  h.happened = [this, weak](const std::string &what, const Json &m) {
    const auto a = weak.lock();
    if (!a || now_ != a) return;
    if (what == "closed" || (what == "stuck" && m["on"].yes()) || (what == "load" && m["at"].is("fail"))) return stop(a);
    if (what != "state") return;
    if (m["min"].yes()) return stop(a);
    if (!h_.wayland || !a->there) return;
    if (m["focused"].yes() && !a->started) return h_.unlocked() ? begun(a) : stop(a);
    if (!m["focused"].yes() && a->started) stop(a);
  };
  try {
    a->page = p_.pages.open(n, std::move(h));
  } catch (const std::exception &e) { // a file of it is missing
    p_.log(std::string("[proximity-lock] ") + e.what());
    return stop(a);
  }
  a->page->set("protect", true);
  if (!h_.wayland) a->page->set("everywhere", Json{{"on", true}, {"full", true}});
}
void AppLockPrompt::begun(const std::shared_ptr<Asking> &a) {
  p_.loop.cancel(a->loading), a->loading = 0;
  a->started = true;
  a->ready();
}
void AppLockPrompt::stop(const std::shared_ptr<Asking> &a) {
  const auto cancel = a->cancel; // hides it
  cancel();
  if (now_ == a) hide();
}
void AppLockPrompt::update(int seconds) {
  if (now_ && now_->page) now_->page->tell("proximity-lock:tick", message(seconds));
}
void AppLockPrompt::hide() {
  const auto a = std::exchange(now_, nullptr);
  if (!a) return;
  p_.loop.cancel(a->loading), a->loading = 0;
  a->page.reset();
}

} // namespace td
