// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apppanel.h"

namespace td {
namespace {
constexpr int kUnlock = 60000, kAppStart = 6000, kRead = 1800;
bool wordy(char c) { return isalnum(uint8_t(c)) || c == '_'; }

// \bwhat, and no letter after it
bool has(const std::string &s, const std::string &what) {
  for (size_t at = 0; (at = s.find(what, at)) != std::string::npos; at++) {
    const size_t end = at + what.size();
    if ((!at || !wordy(s[at - 1])) && (end == s.size() || !wordy(s[end]))) return true;
  }
  return false;
}
// KeyguardServiceDelegate\s+showing=(true|false)
std::optional<bool> keyguard(const std::string &s) {
  const std::string who = "KeyguardServiceDelegate";
  for (size_t at = 0; (at = s.find(who, at)) != std::string::npos; at++) {
    const size_t from = at + who.size(), k = std::min(s.find_first_not_of(" \t\r\n\v\f", from), s.size());
    if (k == from) continue;
    for (const bool yes : {true, false}) {
      const std::string w = yes ? "showing=true" : "showing=false";
      if (!s.compare(k, w.size(), w) && (k + w.size() == s.size() || !wordy(s[k + w.size()]))) return yes;
    }
  }
  return std::nullopt;
}
// Of the user who is on: ^\s*User .*\(current\):[^\n]*\bdeviceLocked=([01])\b
std::optional<bool> deviceLocked(const std::string &s) {
  const std::string key = "deviceLocked=", now = "(current):";
  for (size_t at = 0; at < s.size();) {
    const size_t end = std::min(s.find('\n', at), s.size());
    const std::string l = s.substr(at, end - at);
    at = end + 1;
    const size_t user = std::min(l.find_first_not_of(" \t\r\v\f"), l.size());
    if (l.compare(user, 5, "User ")) continue;
    const size_t on = l.find(now, user + 5);
    if (on == std::string::npos) continue;
    for (size_t k = l.size(); (k = l.rfind(key, k)) != std::string::npos && k >= on + now.size(); k--) {
      const size_t v = k + key.size();
      if (!wordy(l[k - 1]) && v < l.size() && (l[v] == '0' || l[v] == '1') && (v + 1 == l.size() || !wordy(l[v + 1]))) return l[v] == '1';
    }
  }
  return std::nullopt;
}
bool package(const std::string &p) { // [A-Za-z]\w*(\.\w+)+
  if (p.empty() || !isalpha(uint8_t(p[0]))) return false;
  bool dot = false;
  for (size_t k = 1; k < p.size(); k++) {
    if (p[k] == '.' && (k + 1 == p.size() || p[k + 1] == '.')) return false;
    if (p[k] != '.' && !wordy(p[k])) return false;
    dot |= p[k] == '.';
  }
  return dot;
}
// `dumpsys activity activities`: pkg has an activity on that display.
bool shown(const std::string &out, int display, const std::string &pkg) {
  const std::string head = "Display #" + std::to_string(display) + " ";
  bool in = false, past = false;
  for (size_t at = 0; at < out.size();) {
    const size_t end = std::min(out.find('\n', at), out.size());
    const std::string l = out.substr(at, end - at);
    at = end + 1;
    if (!l.compare(0, 9, "Display #")) {
      if (past) return false; // only the first of that number
      in = !l.compare(0, head.size(), head), past = in;
    }
    if (in && l.find("ActivityRecord{") != std::string::npos && l.find(" " + pkg + "/") != std::string::npos) return true;
  }
  return false;
}
} // namespace

bool AppPanel::matches(const Owner &o) const {
  const auto p = h_.phone();
  const Control c = h_.control();
  return p && !o.id.empty() && o.session && o.control && p->id == o.id && p->android && p->up && p->session == o.session && c.n == o.control && h_.serial() == c.serial && !c.closed;
}

std::optional<AppPanel::Owner> AppPanel::capture() const {
  const auto p = h_.phone();
  const Control c = h_.control();
  if (!p) return std::nullopt;
  Owner o;
  o.id = p->id, o.serial = c.serial, o.session = p->session, o.control = c.n;
  return matches(o) ? std::optional<Owner>(o) : std::nullopt;
}

bool AppPanel::wake(const Owner &o) {
  if (!matches(o)) return false;
  return h_.wake(o.control), true;
}

AppPanel::Held AppPanel::begin(int view) {
  if (!owns(now_)) {
    release();
    const auto o = capture();
    if (!o) return nullptr;
    now_ = std::make_shared<Lease>();
    static_cast<Owner &>(*now_) = *o;
  }
  now_->views.insert(view);
  return now_;
}

void AppPanel::waitUnlocked(const Held &l, Live live, std::function<void()> waiting, std::function<void(bool)> done) {
  struct Wait { // kept by what it waits for
    int64_t until;
    bool warned = false;
    int left = 0;
    Adb::Result power, policy;
    std::function<void()> look;
  };
  const auto first = std::make_shared<Wait>();
  first->until = clock_.now() + kUnlock;
  const auto still = [this, l, live] { return live() && owns(l); };
  const auto alive = std::weak_ptr<bool>(alive_);
  first->look = [this, l, still, alive, me = std::weak_ptr<Wait>(first), waiting = std::move(waiting), end = std::move(done)] {
    const auto w = me.lock();
    if (!still() || clock_.now() >= w->until) return end(false);
    w->left = 2;
    const auto both = [=] {
      if (alive.expired() || --w->left) return;
      if (!still()) return end(false);
      const bool awake = !w->power.code && has(w->power.out, "mWakefulness=Awake");
      const bool sleeping = !w->power.code && (has(w->power.out, "mWakefulness=Asleep") || has(w->power.out, "mWakefulness=Dozing") || has(w->power.out, "mWakefulness=Dreaming"));
      const auto guard = w->policy.code ? std::nullopt : keyguard(w->policy.out);
      if ((!awake && !sleeping) || !guard) return end(false);
      // Else a controller with the display off blanks it again when it handles the waking.
      if (l->off && (sleeping || *guard)) restore();
      const auto rest = [=] {
        if (sleeping && !l->wakeSent) l->wakeSent = true, wake(*l);
        if (awake && !w->warned) w->warned = true, waiting();
        clock_.after(500, [w, alive] { if (!alive.expired()) w->look(); });
      };
      if (!awake || *guard) return rest();
      h_.shell(l->serial, "dumpsys trust", kRead, [=](const Adb::Result &t) {
        if (alive.expired()) return;
        if (!still()) return end(false);
        const auto locked = t.code ? std::nullopt : deviceLocked(t.out);
        if (!locked) return end(false);
        if (!*locked) return l->wakeSent = false, end(true);
        rest();
      });
    };
    h_.shell(l->serial, "dumpsys power", kRead, [w, both](const Adb::Result &r) { w->power = r, both(); });
    h_.shell(l->serial, "dumpsys window policy", kRead, [w, both](const Adb::Result &r) { w->policy = r, both(); });
  };
  first->look();
}

void AppPanel::waitForApp(const std::string &serial, const std::string &pkg, std::function<std::optional<int>()> display, Live live, std::function<void(bool)> done) {
  if (!package(pkg)) return done(false);
  const auto look = std::make_shared<std::function<void()>>();
  *look = [this, serial, pkg, display, live, end = std::move(done), me = std::weak_ptr<std::function<void()>>(look), until = clock_.now() + kAppStart, alive = std::weak_ptr<bool>(alive_)] {
    if (!live() || clock_.now() >= until) return end(false);
    const auto again = [this, alive, next = me.lock()] { clock_.after(275, [alive, next] { if (!alive.expired()) (*next)(); }); };
    const auto id = display();
    if (!id || *id <= 0) return again();
    h_.shell(serial, "dumpsys activity activities " + pkg, kRead, [=](const Adb::Result &r) {
      if (alive.expired()) return;
      if (!live()) return end(false);
      if (!r.code && shown(r.out, *id, pkg)) return end(true);
      again();
    });
  };
  (*look)();
}

bool AppPanel::blank(const Held &l, int view) {
  if (!owns(l) || !l->views.count(view) || l->off || l->manual) return false;
  return dark(), true;
}

bool AppPanel::toggle() {
  if (!owns(now_)) return false;
  now_->manual = true;
  if (now_->off) restore();
  else dark();
  return true;
}

bool AppPanel::remove(int view) {
  return now_ && now_->views.erase(view) && now_->views.empty() && release();
}

bool AppPanel::restore() {
  if (!now_ || !now_->off) return false;
  now_->off = false;
  // Through the session that turned it off, never through one that replaced it.
  const Control c = h_.control();
  if (!c.closed && c.n == now_->control && h_.serial() == c.serial) h_.power(c.n, true);
  return true;
}

bool AppPanel::release() {
  const bool on = restore();
  now_ = nullptr;
  return on;
}

} // namespace td
