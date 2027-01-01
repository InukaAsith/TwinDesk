// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "devctl.h"
#include "jstext.h"
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <optional>

namespace td {
namespace {
constexpr int kPoll = 60000, kAsked = 150000; // a peer that asks: our state stays fresh this long after its last ask
const char *const kDos[] = {"ring", "ringStop", "lock", "sleep", "bluetooth", "dnd", "volume", "qs", "ringer", "mediaHere"};
const char *const kQs[] = {"wifi", "bluetooth", "data", "hotspot", "torch", "dnd", "rotate", "autobright", "saver"};
const char *const kVols[] = {"ring", "notification", "alarm"}; // a phone's other volumes
template <class L> bool among(const L &l, const Json &v) { return std::any_of(std::begin(l), std::end(l), [&](const char *x) { return v.is(x); }); }
bool object(const Json &v) { return v.kind() == Json::Object || v.kind() == Json::Array; } // typeof v === 'object', not null

double number(const Json &o, const char *k) { // Number(o[k])
  if (!o.has(k)) return NAN;
  const Json &v = o[k];
  if (v.kind() == Json::Object) return NAN;
  if (v.kind() == Json::Array || v.kind() == Json::String) {
    const std::string s = js::trim(v.kind() == Json::Array ? js::str(v) : v.s());
    if (s.empty()) return 0;
    size_t used = 0;
    const double d = js::real(s, &used);
    return used == s.size() ? d : NAN;
  }
  return v.num();
}
void level(Json &to, const char *key, const Json &o, const char *k) {
  const double d = number(o, k);
  if (std::isfinite(d)) to.set(key, std::max(0.0, std::min(1.0, d)));
}
void whole(Json &to, const Json &o, const char *k) {
  const double d = number(o, k);
  if (std::isfinite(d) && d >= 0) to.set(k, d - std::floor(d) >= 0.5 ? std::floor(d) + 1 : std::floor(d));
}
std::string str(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
void flag(Json &to, const Json &o, const char *k) { if (o[k].kind() == Json::Bool) to.set(k, o[k]); }
Json empty() { Json o{{"x", 0}}; return o.erase("x"), o; }

// What the other side said, kept to known fields and sizes.
Json clean(const Json &m) {
  Json can = empty(), out;
  for (const char *k : kDos) if (m["can"][k].yes()) can.set(k, true);
  out.set("can", std::move(can)), out.set("ringing", m["ringing"].yes());
  flag(out, m, "bluetooth"), flag(out, m, "dnd"), level(out, "volume", m, "volume");
  if (const Json &s = m["qs"]; object(s)) {
    Json q, detail = empty(), panel = empty();
    for (const char *k : kQs) {
      if (s[k].kind() != Json::Bool) continue;
      q.set(k, s[k]);
      if (s["detail"][k].kind() == Json::String) detail.set(k, str(s["detail"][k], 40));
      if (s["panel"][k].yes()) panel.set(k, true);
    }
    q.set("detail", std::move(detail)), q.set("panel", std::move(panel));
    level(q, "volume", s, "volume");
    if (object(s["vols"])) {
      Json v = empty();
      for (const char *k : kVols) if (s["vols"][k].kind() == Json::Number) level(v, k, s["vols"], k);
      q.set("vols", std::move(v));
    }
    if (const char *const l[] = {"ring", "vibrate", "silent"}; among(l, s["ringer"])) q.set("ringer", s["ringer"]);
    out.set("qs", std::move(q));
  }
  if (const Json &i = m["info"]; object(i)) { // a phone's storage, network and signal (Overview's card)
    Json o;
    whole(o, i, "storageUsed"), whole(o, i, "storageTotal");
    o.set("wifi", str(i["wifi"], 64)), o.set("cell", str(i["cell"], 64)), o.set("signal", str(i["signal"], 20));
    out.set("info", std::move(o));
  }
  out.set("app", appinfo::clean(m["app"]));
  if (m["asks"].is(1)) out.set("asks", 1);
  // A laptop's battery (phones send theirs in phone.info).
  if (const Json &b = m["battery"]; b.kind() == Json::Number && b.num() == std::floor(b.num()) && b.num() >= 0 && b.num() <= 100) out.set("battery", b), out.set("charging", m["charging"].yes());
  if (m["top"].kind() == Json::Array) {
    Json::List l;
    for (const Json &x : m["top"].list()) if (x.kind() == Json::String && l.size() < 12) l.push_back(js::cut(x.s(), 200));
    out.set("top", std::move(l));
  }
  return out;
}

// What Android doesn't let an app switch, over wireless debugging (shared/devadb.js). "": the phone is asked.
std::string line(const Json &m) {
  const bool on = m["on"].yes();
  const std::string able = on ? "enable" : "disable", bit = on ? "1" : "0";
  if (m["do"].is("lock")) return "input keyevent 223"; // KEYCODE_SLEEP: the screen off, locked
  if (!m["do"].is("qs")) return "";
  const Json &id = m["id"];
  if (id.is("wifi") || id.is("data")) return "svc " + id.s() + " " + able;
  if (id.is("bluetooth")) return "svc bluetooth " + able + " 2>/dev/null || cmd bluetooth_manager " + able; // the first is Android 13+
  if (id.is("saver")) return "cmd power set-mode " + bit + " 2>/dev/null || settings put global low_power " + bit;
  if (id.is("autobright")) return "settings put system screen_brightness_mode " + bit;
  if (id.is("rotate")) return "settings put system accelerometer_rotation " + bit;
  return "";
}
} // namespace

namespace appinfo {
const std::vector<std::pair<std::string, std::string>> &features() {
  static const std::vector<std::pair<std::string, std::string>> l{
    {"lane", "Faster mouse and keyboard"}, {"fastFiles", "Faster file transfers"}, {"h265", "H.265 screen sharing"}, {"chats", "Chat apps in Messages"}};
  return l;
}
Json::List mine() {
  Json::List l;
  const char *no = getenv("TWINDESK_NO_H265");
  for (const auto &f : features()) if (f.first != "h265" || !no || !*no) l.push_back(f.first);
  return l;
}

namespace {
struct Version { double n[3]; std::string pre; };
bool digits(std::string_view s) { return !s.empty() && std::all_of(s.begin(), s.end(), [](char c) { return c >= '0' && c <= '9'; }); }
std::optional<Version> parse(const std::string &s) { // ^\d+.\d+.\d+(-letters)?, whatever comes after
  Version v{};
  size_t at = 0;
  for (int k = 0; k < 3; k++) {
    if (k && (at >= s.size() || s[at++] != '.')) return std::nullopt;
    const size_t from = at;
    while (at < s.size() && s[at] >= '0' && s[at] <= '9') at++;
    if (at == from) return std::nullopt;
    v.n[k] = js::real(s.substr(from, at - from));
  }
  if (at < s.size() && s[at] == '-') {
    const size_t from = ++at;
    while (at < s.size() && (isalnum(uint8_t(s[at])) || s[at] == '.' || s[at] == '-') && uint8_t(s[at]) < 128) at++;
    v.pre = s.substr(from, at - from);
  }
  return v;
}
std::vector<std::string> split(const std::string &s) {
  std::vector<std::string> l;
  for (size_t at = 0;;) {
    const size_t end = s.find('.', at);
    l.push_back(s.substr(at, end - at));
    if (end == s.npos) return l;
    at = end + 1;
  }
}
} // namespace

int compare(const std::string &a, const std::string &b) { // 2.5.0-beta.1 < 2.5.0 < 2.5.1
  const auto x = parse(a), y = parse(b);
  if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
  for (int i = 0; i < 3; i++) if (x->n[i] != y->n[i]) return x->n[i] < y->n[i] ? -1 : 1;
  if (x->pre == y->pre) return 0;
  if (x->pre.empty() || y->pre.empty()) return x->pre.empty() ? 1 : -1; // a pre-release is before its release
  const auto p = split(x->pre), q = split(y->pre);
  for (size_t i = 0; i < std::max(p.size(), q.size()); i++) {
    if (i >= p.size()) return -1;
    if (i >= q.size()) return 1;
    const bool pn = digits(p[i]), qn = digits(q[i]);
    if (pn && qn) {
      const double m = js::real(p[i]), n = js::real(q[i]);
      if (m != n) return m < n ? -1 : 1;
    }
    if (pn != qn) return pn ? -1 : 1;
    if (p[i] != q[i]) return p[i] < q[i] ? -1 : 1;
  }
  return 0;
}

Json clean(const Json &a) {
  if (!object(a)) return Json();
  Json f;
  if (a["f"].kind() == Json::Array) {
    Json::List l;
    for (const Json &x : a["f"].list()) if (x.kind() == Json::String && l.size() < 64) l.push_back(js::cut(x.s(), 40));
    f = Json(std::move(l));
  }
  return Json{{"v", a["v"].kind() == Json::String && parse(a["v"].s()) ? js::cut(a["v"].s(), 40) : ""}, {"f", std::move(f)}};
}

Json check(const std::string &ours, const Json &remote, bool phone) {
  const std::string v = remote["v"].s();
  const int c = v.empty() ? -1 : compare(v, ours);
  Json::List missing;
  if (!phone && remote["f"].kind() == Json::Array) { // a phone has its own
    const Json::List all = mine();
    for (const Json &k : all) if (std::none_of(remote["f"].list().begin(), remote["f"].list().end(), [&](const Json &x) { return x.is(k.s()); })) missing.push_back(k);
  }
  return Json{{"version", v}, {"older", c < 0}, {"newer", c > 0}, {"missing", std::move(missing)}};
}
} // namespace appinfo

// ---- one device ----

DevCtl::DevCtl(Clock &clock, DevControls *local, Hooks h, bool shared) : clock_(clock), local_(local), on_(std::move(h)), shared_(shared) {
  if (local_ && !shared_) local_->onStop = [this] { send(true); }; // ringing stopped by itself
  timer_ = clock_.after(kPoll, [this] { tick(); });
}
DevCtl::~DevCtl() {
  *alive_ = false;
  clock_.cancel(timer_);
  if (!local_ || shared_) return; // the set's own end stops it
  local_->onStop = nullptr;
  local_->stop();
}

void DevCtl::tick() {
  timer_ = clock_.after(kPoll, [this] { tick(); });
  if (!up_) return;
  const bool mine = !mine_.empty() && looking();
  if (mine) ask(); // what it had last goes first, as reading ours takes a moment
  if (polls()) send(false);
  if (!mine && looking()) ask();
}
bool DevCtl::polls() const { return !(remote_ && (*remote_)["asks"]) || clock_.now() - askedAt_ < kAsked; }
bool DevCtl::looking() const { return up_ && remote_ && (*remote_)["asks"] && on_.watching && on_.watching(); }

void DevCtl::welcome() {
  up_ = true, remote_ = nullptr;
  send(true);
  if (on_.changed) on_.changed();
}
void DevCtl::closed() {
  up_ = false, remote_ = nullptr;
  if (local_ && (!shared_ || rang_)) local_->stop();
  rang_ = false;
  if (on_.changed) on_.changed();
}

void DevCtl::message(const Json &m) {
  if (m["t"].is("dev.do")) return asked(m);
  if (m["t"].is("perf.ask")) return perfAsked();
  if (!m["t"].is("dev.state")) return;
  const bool first = !remote_, wants = m["ask"].yes();
  if (wants) askedAt_ = clock_.now();
  remote_ = std::make_shared<Json>(clean(m));
  if (on_.changed) on_.changed();
  // Its first word in a session: ours again, as one sent before it listened is otherwise never sent again. Asked: it hasn't got ours.
  if (first || wants) send(true);
  if (first) checkApp();
}

// Ours again, as last sent, nothing read.
void DevCtl::ask() {
  Json m;
  if (mine_.empty() || !Json::parse(mine_, m)) return send(true);
  m.set("ask", true);
  on_.send(m);
}
void DevCtl::peek() {
  if (!up_ || !remote_ || !(*remote_)["asks"] || clock_.now() - peekedAt_ < 30000) return;
  peekedAt_ = clock_.now();
  ask();
}
void DevCtl::look() { if (looking()) ask(); }

// To the other side. A guess is shown at once; its dev.state corrects it.
void DevCtl::act(const Json &c) {
  if (!among(kDos, c["do"]) || !up_) return;
  Json m{{"t", "dev.do"}, {"do", c["do"]}};
  if (c["on"].kind() == Json::Bool) m.set("on", c["on"]);
  if (c["level"].kind() != Json::Null) level(m, "level", c, "level");
  if (c["id"].kind() == Json::String) m.set("id", str(c["id"], 20));
  if (c["mode"].kind() == Json::String) m.set("mode", str(c["mode"], 10));
  if (c["stream"].kind() == Json::String) m.set("stream", str(c["stream"], 12));
  // A phone that knows only its media volume would change that one instead.
  if (among(kVols, m["stream"]) && !(remote_ && object((*remote_)["qs"]["vols"]))) return;
  // A phone: what only opens a panel there, or Lock without its Accessibility, goes over adb when that's ready.
  const auto was = remote_;
  const Shell sh = on_.adb ? on_.adb() : Shell();
  const bool panel = m["do"].is("qs") && was && (*was)["qs"]["panel"][m["id"].s()].yes();
  const std::string l = sh && (panel || (m["do"].is("lock") && !(was && (*was)["can"]["lock"].yes()))) ? line(m) : "";
  if (l.empty()) return on_.send(m), shown(c, m);
  sh(l, 8000, [this, alive = std::weak_ptr<bool>(alive_), was, c, m](bool ok) {
    if (const auto a = alive.lock(); !a || !*a) return;
    if (!ok) on_.send(m);
    else if (m["do"].is("qs") && was) was->ref("qs").ref("panel").set(m["id"].s(), false); // it switched: show it at once
    shown(c, m);
  });
}
void DevCtl::shown(const Json &c, const Json &m) {
  if (!remote_) return;
  Json &r = *remote_;
  const bool qs = object(r["qs"]), volume = c["do"].is("volume");
  const auto put = [](Json &o, const std::string &k, const Json &v) { v.kind() == Json::Null ? o.erase(k) : o.set(k, v); };
  if (c["do"].is("ring")) r.set("ringing", true);
  else if (c["do"].is("ringStop")) r.set("ringing", false);
  else if (c["do"].is("qs")) { if (qs && among(kQs, m["id"]) && r["qs"].has(m["id"].s()) && !r["qs"]["panel"][m["id"].s()].yes()) r.ref("qs").set(m["id"].s(), m["on"].yes()); }
  else if (c["do"].is("ringer")) { if (qs) put(r.ref("qs"), "ringer", m["mode"]); }
  else if (volume && among(kVols, m["stream"])) { if (qs) put(r.ref("qs").ref("vols"), m["stream"].s(), m["level"]); }
  else if (volume) put(qs && m["stream"].is("media") ? r.ref("qs") : r, "volume", m["level"]);
  else if (c["do"].is("bluetooth") || c["do"].is("dnd")) put(r, c["do"].s(), m["on"]);
  if (on_.changed) on_.changed();
}

std::string DevCtl::name(const Json &m) const {
  if (const std::string n = on_.name ? on_.name(m) : ""; !n.empty()) return n;
  const auto p = on_.peer();
  return p ? p->name : "";
}

void DevCtl::asked(const Json &m) {
  if (!local_ || !among(kDos, m["do"])) return;
  const bool ring = m["do"].is("ring");
  if (ring) local_->ringFrom = name(m);
  if (ring || m["do"].is("ringStop")) rang_ = ring;
  local_->act(m, [this, alive = std::weak_ptr<bool>(alive_), radio = m["do"].is("bluetooth")] {
    if (const auto a = alive.lock(); !a || !*a) return;
    clock_.after(radio ? 1500 : 300, [this, alive] { if (const auto a = alive.lock(); a && *a) send(true); }); // the radio takes a moment
  });
}

// A tap on a phone's PC performance widget: one answer to each ask.
void DevCtl::perfAsked() {
  if (!on_.perf || !up_) return;
  if (const auto p = on_.peer(); !p || !p->phone()) return;
  on_.perf([this, alive = std::weak_ptr<bool>(alive_)](const Json &v) {
    if (const auto a = alive.lock(); !a || !*a || !up_ || v.kind() != Json::Object) return;
    Json m{{"t", "perf"}};
    for (const auto &x : v.map()) m.set(x.first, x.second);
    on_.send(m);
  });
}

void DevCtl::send(bool force) {
  if (!local_ || !up_) return;
  local_->state([this, alive = std::weak_ptr<bool>(alive_), force](const Json &s) {
    if (const auto a = alive.lock(); !a || !*a) return;
    Json m{{"t", "dev.state"}, {"can", local_->can()}};
    for (const auto &x : s.map()) m.set(x.first, x.second);
    if (!on_.version.empty()) m.set("app", Json{{"v", on_.version}, {"f", appinfo::mine()}});
    if (on_.watching) m.set("asks", 1);
    if (on_.perf) m.set("perf", 1);
    std::string text = m.text();
    if (!force && text == mine_) return;
    mine_ = std::move(text);
    if (up_) on_.send(m);
  });
}

Json DevCtl::app() const {
  if (!remote_ || on_.version.empty()) return Json();
  const auto p = on_.peer();
  return appinfo::check(on_.version, (*remote_)["app"], p && p->phone());
}
// Once for each device and version while the app runs: it's older than this one.
void DevCtl::checkApp() {
  const Json a = app();
  if (!a["older"].yes()) return;
  const Peer p = on_.peer().value_or(Peer{});
  if (!told_.insert((p.id.empty() ? p.name : p.id) + "|" + a["version"].s()).second) return;
  if (on_.outdated) on_.outdated({name(Json()), a["version"].s(), a["missing"].list(), p.phone()});
}
Json DevCtl::view() const {
  if (!remote_) return Json();
  Json v = *remote_;
  v.set("appCheck", app());
  return v;
}

// ---- each of several ----

DevCtlSet::DevCtlSet(Clock &clock, DevControls &local, Hooks h) : clock_(clock), local_(local), on_(std::move(h)) {
  local_.onStop = [this] { for (const auto &d : all_) d.second->tell(); }; // everyone hears it
}
DevCtlSet::~DevCtlSet() {
  local_.onStop = nullptr;
  all_.clear();
  local_.stop();
}
DevCtl *DevCtlSet::of(const std::string &id) const {
  for (const auto &d : all_) if (d.first == id) return d.second.get();
  return nullptr;
}
void DevCtlSet::welcome(const std::string &id) {
  if (id.empty()) return;
  if (!of(id)) {
    DevCtl::Hooks h;
    h.send = [this, id](const Json &m) { on_.send(id, m); };
    h.peer = [this, id] { return on_.peer(id); };
    h.version = on_.version;
    if (on_.watching) h.watching = [this, id] { return on_.watching() && on_.selected() == id; }; // only the one Overview shows
    if (on_.adb) h.adb = [this, id] { return on_.selected() == id ? on_.adb(id) : DevCtl::Shell(); };
    h.perf = on_.perf, h.changed = on_.changed, h.outdated = on_.outdated;
    all_.emplace_back(id, std::make_unique<DevCtl>(clock_, &local_, std::move(h), true));
  }
  of(id)->welcome();
}
void DevCtlSet::closed(const std::string &id) { if (DevCtl *d = of(id)) d->closed(); }
void DevCtlSet::message(const std::string &id, const Json &m) { if (DevCtl *d = of(id)) d->message(m); }
void DevCtlSet::act(const Json &cmd) { if (DevCtl *d = of(on_.selected())) d->act(cmd); }
void DevCtlSet::look() { if (DevCtl *d = of(on_.selected())) d->look(); }
Json DevCtlSet::view() const { const DevCtl *d = of(on_.selected()); return d ? d->view() : Json(); }
Json DevCtlSet::app() const { const DevCtl *d = of(on_.selected()); return d ? d->app() : Json(); }

} // namespace td
