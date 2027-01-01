// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appguard.h"
#ifdef __APPLE__
#include "appmacsystem.h"
#endif
#include "crypto.h"
#include "js.h"
#include "program.h"
#ifdef _WIN32
#include <windows.h>
#endif
#include <chrono>

namespace td {

namespace {
#ifdef _WIN32
constexpr auto kOs = ProximityGuard::Windows;
#elif defined(__APPLE__)
constexpr auto kOs = ProximityGuard::Mac;
#else
constexpr auto kOs = ProximityGuard::Linux;
#endif
bool phoneOs(const std::string &os) { return os == "android" || os == "ios"; }
std::string env(const char *n) { const char *v = getenv(n); return v ? v : ""; }
int64_t clock() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); } // the phone's count of the beacon goes by real time
ProximityLock::Phone phone(const AppGuard::Seat &s) { return {s.id, s.os, s.address, s.ble, s.authed, s.session}; }
} // namespace

AppGuard::AppGuard(AppPart part, DevLocal &here, Hooks h) : p_(std::move(part)), h_(std::move(h)), here_(here),
  battery_([this] { return p_.settings()["notifs"]["batteryAlerts"].yes(); }, [this](const BatteryAlerts::Alert &a) {
    const Words t = h_.words();
    const std::string name = a.name.empty() ? t("Phone") : a.name;
    note(t(a.full ? "{name} is fully charged" : "{name} battery is low", Json{{"name", name}}),
      t(a.full ? "Battery is at {percent}%" : "{percent}% and not charging", Json{{"percent", a.battery}}));
  }),
  dropped_(p_.loop, {[this] { return p_.settings()["notifs"]["disconnectAlerts"].yes(); }, [this](const std::string &, const std::string &name) {
    const Words t = h_.words();
    return note(t("{name} disconnected", Json{{"name", name.empty() ? t("Phone") : name}}), t("TwinDesk connects again when it’s back."));
  }, [this](int n) { notes_.erase(n), p_.window.send("note.close", Json{{"id", n}}); }}),
  tasks_({[this] { return p_.loop.now(); }, h_.live, [this](const std::string &id, const Json &m) { h_.send(id, m); }, [] { return randomHex(16); }}) {
  const auto lockNow = [this](std::function<void(const std::string &)> done) { here_.act(Json{{"do", "lock"}}, [done] { done(""); }); };

  AppLockPrompt::Hooks q;
  q.words = h_.words, q.dark = h_.dark, q.unlocked = [this] { return lock_ && lock_->unlocked(); };
  q.wayland = kOs == ProximityGuard::Linux && (env("XDG_SESSION_TYPE") == "wayland" || !env("WAYLAND_DISPLAY").empty());
  prompt_ = std::make_unique<AppLockPrompt>(p_, std::move(q));

  ProximityGuard::Hooks g;
  g.settings = p_.settings, g.several = h_.several;
  g.clients = [this] {
    std::vector<ProximityLock::Phone> l;
    for (const Seat &s : h_.seats()) l.push_back(phone(s));
    return l;
  };
  g.paired = [this](const ProximityLock::Phone &p) { return h_.paired(p.id, p.os); };
  g.occupied = [this](const ProximityLock::Phone &p) { return h_.occupied(p.ble); };
  g.replacing = [this](const ProximityLock::Phone &p) { return h_.arriving(p.id); };
  g.released = [this](const ProximityLock::Phone &p) { return h_.released(p.session); };
  g.canLock = [this] { return here_.can()["lock"].yes(); };
#ifdef _WIN32
  g.lockedNow = [] { // over the lock screen, or a password prompt, the desktop in front isn't ours
    const HDESK d = OpenInputDesktop(0, FALSE, GENERIC_READ);
    if (!d) return true;
    wchar_t name[256] = L"";
    const bool ours = GetUserObjectInformationW(d, UOI_NAME, name, sizeof name, nullptr) && _wcsicmp(name, L"Default") == 0;
    CloseDesktop(d);
    return !ours;
  };
#endif
#ifdef __APPLE__
  g.console = mac::consoleUnlocked;
#endif
#ifdef __linux__
  g.session = [this](std::function<void()> reset, std::function<void()> change) {
    LinuxSession::Hooks s = LinuxSession::real(p_.loop);
    s.reset = std::move(reset), s.change = std::move(change);
    return LinuxSession::watch(std::move(s));
  };
#endif
  g.show = [this](int s, bool away, std::function<void()> cancel, std::function<void()> ready) { prompt_->show(s, away, std::move(cancel), std::move(ready)); };
  g.update = [this](int s) { prompt_->update(s); };
  g.hide = [this] { prompt_->hide(); };
  g.lock = lockNow, g.change = p_.push, g.log = p_.log;
  lock_ = std::make_unique<ProximityGuard>(p_.loop, kOs, std::move(g));

  LockSync::Hooks l;
  l.enabled = [this] { return p_.settings()["app"]["lockTogether"].yes(); };
  l.send = [this](const Json &m) { for (const std::string &id : computers()) h_.send(id, m); };
  l.lock = lockNow, l.log = p_.log;
#ifdef __linux__
  l.watch = [this](const std::vector<std::string> &command, std::function<void(const std::string &)> line) {
    Program::Options o;
    o.out = [line, rest = std::make_shared<std::string>()](const std::string &s) {
      *rest += s;
      const auto text = rest;
      for (size_t e; (e = text->find('\n')) != text->npos;) {
        const std::string l = text->substr(0, e);
        text->erase(0, e + 1), line(l);
      }
      if (text->size() > (1 << 20)) text->clear();
    };
    return std::static_pointer_cast<void>(std::make_shared<Program>(p_.loop, command, std::move(o), [](const Program::Result &) {}));
  };
#endif
  together_ = std::make_unique<LockSync>(p_.loop, std::move(l));
  together_->start(env("XDG_SESSION_ID"));

#ifdef _WIN32
  if (h_.unlocks) {
    UnlockClient::Hooks u;
    u.several = h_.several, u.computers = [this] { return computers(); }, u.send = h_.send;
    u.name = [this](const std::string &id) { return id.empty() ? h_.name : h_.known(id); };
    u.settings = p_.settings;
    u.put = [this](const Json &v) { p_.keep("unlocker", v); };
    u.save = [] {}, u.push = p_.push; // keep() saves
    unlock_ = std::make_unique<UnlockClient>(p_.loop, UnlockClient::hello(p_.helper), std::move(u));
  }
#endif

  PhoneState::Hooks s;
  s.settings = p_.settings, s.info = h_.info, s.change = p_.push;
  s.send = [this](const std::string &id, const Json &m) { h_.send(id, m); };
  s.name = h_.known;
  s.popup = [this](const std::string &key, const Json &vars) { h_.popup("away", Json{{"key", key}, {"vars", vars}}); };
  s.close = h_.closeViews;
  s.movedAway = [this](const std::string &id) { for (const Seat &x : h_.seats()) if (x.id == id) return lock_->movedAway(phone(x)); };
  s.cameBack = [this](const std::string &id) { lock_->cameBack(id); };
  s.beacon = [this](std::function<void()> change) { return beacon(std::move(change)); };
  phones_ = std::make_unique<PhoneState>(std::move(s));
  const auto still = std::weak_ptr<bool>(alive_);
  p_.helper.onReady.push_back([this, still] {
    if (still.expired()) return;
    if (NearBeacon *b = phones_->beacon()) b->ready();
    if (unlock_) unlock_->look();
  });
  p_.helper.onEvent.push_back([this, still](const std::string &name, const Json &m) {
    if (still.expired() || name != "ble.near") return;
    if (NearBeacon *b = phones_->beacon()) b->said(m);
  });
}
AppGuard::~AppGuard() {
  *alive_ = false;
  phones_->stop(), dropped_.reset();
  together_.reset(), lock_.reset();
}

std::unique_ptr<NearBeacon> AppGuard::beacon(std::function<void()> change) {
  NearBeacon::Hooks b;
  b.ask = [this](const Json &args, std::function<void(const std::string &)> done) {
    p_.helper.request("bleNear", args, [done](const std::string &why, const Json &m) { done(!why.empty() ? "cant" : m["state"].is("btoff") || m["state"].is("cant") ? m["state"].s() : "on"); }, NearBeacon::kAskMs);
  };
  b.allowed = [this] { return !p_.settings()["net"]["ble"].is(false); };
  b.change = std::move(change), b.now = clock, b.key = [] { return randomBytes(32); };
  return std::make_unique<NearBeacon>(p_.loop, std::move(b));
}
BatteryAlerts::Session AppGuard::battery(const Seat &s) { return {s.id, std::to_string(reinterpret_cast<uintptr_t>(s.session.get())), s.name}; }
std::vector<std::string> AppGuard::computers() const {
  std::vector<std::string> l;
  for (const AppPeer &c : h_.peers()) if (!phoneOs(c.os)) l.push_back(c.deviceId);
  return l;
}
int AppGuard::note(const std::string &title, const std::string &body) {
  const int id = p_.number();
  notes_.insert(id);
  if (notes_.size() > 100) notes_.erase(notes_.begin());
  p_.window.send("note", Json{{"id", id}, {"title", title}, {"body", body}, {"silent", false}, {"urgency", ""}, {"stay", false}, {"actions", Json::List{}}});
  return id;
}
bool AppGuard::noted(const Json &m) {
  const int id = m["id"].i();
  if (!notes_.count(id)) return false;
  if (m["what"].is("click")) p_.open("");
  if (m["what"].is("click") || m["what"].is("close")) notes_.erase(id);
  return true;
}

void AppGuard::came(const Seat &s) {
  tasks_.prune();
  lock_->client(phone(s));
  if (phoneOs(s.os)) battery_.begin(battery(s)), dropped_.begin({s.id, s.name, s.session.get(), true, false});
  else if (!h_.several) battery_.reset();
}
void AppGuard::left(const Seat &s, bool unexpected) {
  tasks_.prune();
  lock_->closed(phone(s), unexpected);
  if (!phoneOs(s.os) || s.id.empty()) return;
  battery_.end(battery(s));
  dropped_.end({s.id, s.name, s.session.get(), s.authed, s.meant});
  dropped_.gone(s.session.get());
}
void AppGuard::removed(const std::string &id) {
  if (id.empty()) return;
  battery_.forget(id);
  if (h_.several) lock_->forget(id);
}
void AppGuard::welcome(const AppPeer &c) {
  if (!c.host && !h_.several) lock_->cancel(); // a guest of another computer now
  if (c.android()) phones_->started(c.deviceId);
  if (unlock_ && !phoneOs(c.os)) unlock_->welcome(c.deviceId);
}
void AppGuard::closed(const std::string &id) {
  phones_->closed(id);
  if (unlock_) unlock_->closed(id);
}
bool AppGuard::message(const Json &m, const AppPeer &from, const void *socket) {
  const std::string &t = m["t"].s();
  if (t == "phone.info" && phoneOs(from.os)) {
    for (const Seat &s : h_.seats()) if (s.id == from.deviceId) battery_.info(m, battery(s));
    return false;
  }
  if (t == "task.alert.policy") return tasks_.policy(m, from.deviceId, socket), true;
  if (t == "near.want" || t == "near.state") return from.android() && phones_->message(from.deviceId, m), true;
  if (t == "lock.now") return h_.several && phoneOs(from.os) ? void() : together_->took(from.name), true;
  if (unlock_ && UnlockClient::mine(t)) return unlock_->took(t, m, from.deviceId), true;
  return false;
}

void AppGuard::power(const std::string &what) {
  // On Linux logind itself is watched for the screen's lock, by both of them.
  if (kOs == ProximityGuard::Linux && (what == "lock-screen" || what == "unlock-screen")) return;
  lock_->power(what);
  if (what == "lock-screen") together_->locked("system");
}
void AppGuard::changed(const std::string &section) {
  const Json &s = p_.settings();
  if (section == "notifs") {
    battery_.setting();
    if (!s["notifs"]["disconnectAlerts"].yes()) dropped_.reset();
    phones_->apply();
  } else if (section == "net") phones_->apply();
  else if (section == "app") {
    if (!s["app"]["localApi"].yes()) tasks_.clear(); // no watch outlives the API
  }
}
bool AppGuard::call(const std::string &name, const Json &args, Json &answer) {
  const Json &a = args.at(0);
  answer = Json{{"$u", 1}};
  if (name == "setProximityLock") {
    const bool away = a.kind() == Json::Object && a["away"].kind() == Json::Bool;
    if (!away && a.kind() != Json::Bool) return true;
    const bool on = away ? a["away"].yes() : a.yes();
    if (on && !lock_->supported()) return true;
    if (!on) lock_->cancel();
    p_.keep("app", Json{{away ? "proximityLockAway" : "proximityLock", on}});
    lock_->apply();
    if (away) phones_->apply();
    return true;
  }
  if (name != "unlocker") return false;
  const Json &arg = args.at(1);
  if (!unlock_) answer = Json();
  else if (a.is("on")) answer = unlock_->setOn(arg.yes());
  else if (a.is("unlock")) answer = unlock_->want(js::str(arg));
  else if (h_.several && a.is("unlockAll")) {
    std::vector<std::string> l;
    for (const Json &x : arg.list()) l.push_back(js::str(x));
    answer = unlock_->wantAll(l);
  } else answer = unlock_->state();
  return true;
}
void AppGuard::state(Json &o) {
  o.set("proximityLockSupported", lock_->supported()), o.set("phoneState", phones_->view());
  if (kOs != ProximityGuard::Linux) o.set("unlocker", unlock_ ? unlock_->state() : Json());
}

} // namespace td
