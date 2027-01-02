// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "wired.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {
constexpr int kPollMs = 2000, kRetryMs = 15000; // a phone without TwinDesk (or not answering yet) is looked at again after this
constexpr const char *kTcpip = "5555"; // adb's TCP mode, for a direct Wi-Fi link later
constexpr const char *kCode = "com.twindesk.android";

bool ipv4(const Json &v) {
  const std::string &s = v.s();
  int parts = 0;
  for (size_t at = 0;; parts++) {
    const size_t dot = s.find('.', at), n = std::min(dot, s.size()) - at;
    if (!n || n > 3 || s.substr(at, n).find_first_not_of("0123456789") != std::string::npos || atoi(s.substr(at, n).c_str()) > 255) return false;
    if (dot == s.npos) return parts == 3;
    at = dot + 1;
  }
}
bool loopback(const std::string &a) { return a == "127.0.0.1" || a == "::1"; }
bool isPhone(const std::string &os) { return os == "android" || os == "ios"; }
} // namespace

void PhoneHop::look() {
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), file = places::join(folder_, "phone-hop.json")]() -> std::function<void()> {
    Json m, hop;
    const std::string text = places::read(file);
    if (!text.empty() && Json::parse(text, m) && m["v"].is(1)) {
      const double turn = m["turn"].num();
      const auto few = [&](const char *k) {
        Json l = Json::List{};
        for (const Json &a : m[k].list()) if (ipv4(a) && l.list().size() < 8) l.push(a);
        return l;
      };
      const Json via = few("via"), at = few("at");
      if (turn > 0 && turn < 65536 && turn == std::floor(turn) && !via.list().empty() && !at.list().empty()) hop = Json{{"via", via}, {"at", at}, {"turn", turn}, {"until", m["until"].num()}};
    }
    return [this, alive, hop] { if (!alive.expired()) hop_ = hop; };
  });
}
Json PhoneHop::match(const std::string &address) const {
  const std::string a = address.rfind("::ffff:", 0) == 0 ? address.substr(7) : address;
  const auto &l = hop_["via"].list();
  return hop_["until"].num() > double(clock_.now()) && std::any_of(l.begin(), l.end(), [&](const Json &v) { return v.is(a); }) ? hop_ : Json();
}
Json PhoneHop::ice(Json base, const Json &hop) {
  if (hop.kind() != Json::Object || base["iceServers"].list().empty()) return base;
  Json l = base["iceServers"];
  const Json first = l.at(0);
  const std::string urls = first["urls"].s();
  const size_t q = urls.rfind("turn:", 0) == 0 ? urls.find('?') : urls.npos;
  for (const Json &at : hop["at"].list()) {
    const std::string u = q == urls.npos || q == 5 ? urls : "turn:" + at.s() + ":" + std::to_string(hop["turn"].i()) + urls.substr(q);
    if (std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x["urls"].is(u); })) continue;
    Json one = first;
    one.set("urls", u), l.push(one);
  }
  base.set("iceServers", l);
  return base;
}

Wired::Wired(Clock &clock, Hooks h, PhoneHop *hop) : clock_(clock), h_(std::move(h)), hop_(hop) {
  timer_ = clock_.after(kPollMs, safe([this] {
    struct Again { void operator()(Wired &w) const { w.timer_ = w.clock_.after(kPollMs, w.safe([&w, me = *this] { me(w); })), w.poll(); } };
    Again()(*this);
  }));
}
Wired::~Wired() { alive_.reset(), clock_.cancel(timer_); }

Wired::Plugged *Wired::find(const std::string &serial) {
  for (Plugged &p : plugged_) if (p.serial == serial) return &p;
  return nullptr;
}
void Wired::put(Plugged p) {
  if (Plugged *const was = find(p.serial)) *was = std::move(p);
  else plugged_.push_back(std::move(p));
}

// ---- who is where ----

void Wired::said(const std::string &id, const std::string &name, const Json &nonce) {
  const auto hit = std::find_if(plugged_.begin(), plugged_.end(), [&](const Plugged &p) { return !p.nonce.empty() && nonce.is(p.nonce); });
  if (hit == plugged_.end() || id.empty()) return h_.log((name.empty() ? id : name) + " says it's on the cable, with a nonce that's none of ours");
  const auto at = std::find_if(byDevice_.begin(), byDevice_.end(), [&](const auto &x) { return x.first == id; });
  if (at == byDevice_.end()) byDevice_.emplace_back(id, hit->serial);
  else at->second = hit->serial;
  h_.log(name + " is on the cable (" + hit->serial + ")");
  h_.change();
}
bool Wired::knows(const Json &nonce) const {
  return nonce.kind() == Json::String && !nonce.s().empty() && std::any_of(plugged_.begin(), plugged_.end(), [&](const Plugged &p) { return nonce.is(p.nonce); });
}
std::string Wired::cableSerial(const std::string &id) const { // known from phone.wired, else the only one here that isn't known as another
  if (id.empty()) return "";
  const auto there = [&](const std::string &s) { return std::any_of(plugged_.begin(), plugged_.end(), [&](const Plugged &p) { return p.serial == s; }); };
  for (const auto &[k, s] : byDevice_) if (k == id) return there(s) ? s : "";
  std::string free;
  for (const Plugged &p : plugged_) {
    if (p.noApp || std::any_of(byDevice_.begin(), byDevice_.end(), [&](const auto &x) { return x.second == p.serial; })) continue;
    if (!free.empty()) return "";
    free = p.serial;
  }
  return free;
}
std::string Wired::serialOf(const std::string &id) const {
  const auto l = h_.phones();
  if (std::none_of(l.begin(), l.end(), [&](const Phone &p) { return p.id == id && p.ice; })) return "";
  const bool known = std::any_of(byDevice_.begin(), byDevice_.end(), [&](const auto &x) { return x.first == id; });
  return known ? cableSerial(id) : "";
}
bool Wired::wired() const {
  const auto l = h_.phones();
  return std::any_of(l.begin(), l.end(), [](const Phone &p) { return p.ice; });
}
bool Wired::toCable(const std::string &id) {
  const std::string s = cableSerial(id);
  if (s.empty()) return false;
  if (clock_.now() - find(s)->at > 5000) inviteNow(s);
  return true;
}
bool Wired::connect(const std::string &id) {
  const auto at = std::find_if(byDevice_.begin(), byDevice_.end(), [&](const auto &x) { return x.first == id; });
  if (at == byDevice_.end() || !find(at->second)) return false;
  invite(at->second, [](const std::string &) {});
  return true;
}

// ---- the relay ----

Json Wired::ice() const { // here it's on kRelay, on the phone on phoneTurn_: each side's other address refuses at once
  Json i = h_.ice();
  if (phoneTurn_ == kRelay) return i;
  Json l = i["iceServers"], one = l.at(0);
  std::string u = one["urls"].s();
  const std::string from = ":" + std::to_string(kRelay) + "?";
  if (const size_t at = u.find(from); at != u.npos) u.replace(at, from.size(), ":" + std::to_string(phoneTurn_) + "?");
  one.set("urls", u), l.push(one), i.set("iceServers", l);
  return i;
}
Json Wired::iceFor(const Phone &p) {
  if (!isPhone(p.os) || p.ble) return Json();
  const Json hop = hop_ ? hop_->match(p.address) : Json();
  const bool hopped = hop.kind() == Json::Object;
  if (!loopback(p.address) && !hopped) return Json();
  if (!relay_) {
    if (hopped) relay(); // hops() gives it to the session once it's up
    return Json();
  }
  return PhoneHop::ice(ice(), hop);
}
void Wired::hops() { // a session through a hop that began before the relay was up (or the hop)
  if (!hop_) return;
  hop_->look();
  for (const Phone &p : h_.phones()) {
    if (p.ice || hop_->match(p.address).kind() != Json::Object) continue;
    if (const Json i = iceFor(p); i.kind() == Json::Object) h_.give(p.session, i);
  }
}
void Wired::relay(std::function<void()> then) {
  if (relay_) return then();
  starting_.push_back(std::move(then));
  if (starting_.size() > 1) return;
  h_.relay(safe([this](bool ok) {
    relay_ = ok;
    if (!ok) h_.log("the relay didn’t start"); // tried again with the next poll
    for (const auto &fn : std::exchange(starting_, {})) fn();
  }));
}

// ---- the cables ----

void Wired::poll() {
  hops();
  if (polling_ || !h_.adbThere()) return;
  polling_ = true;
  // adb only for a phone that's here: one linked now, or one with USB debugging on the cable (asked of the system). Until then no adb server runs.
  const auto phones = h_.phones();
  const bool linked = h_.emulator || std::any_of(phones.begin(), phones.end(), [](const Phone &p) { return p.os == "android"; });
  const auto go = safe([this](bool here) {
    if (!here) return tell(nullptr), took({});
    h_.devices(safe([this](std::vector<adb::Device> l) {
      l.erase(std::remove_if(l.begin(), l.end(), [&](const adb::Device &d) {
        return d.serial.find(':') != d.serial.npos || (!h_.emulator && d.serial.rfind("emulator-", 0) == 0) || d.serial.find("._adb-tls") != d.serial.npos;
      }), l.end());
      tell(&l), took(l);
    }));
  });
  if (linked) go(true);
  else if (h_.paired && !h_.paired()) go(false);
  else h_.present(go);
}
void Wired::tell(const std::vector<adb::Device> *l) { // when what adb sees changes, and why nothing happens
  std::string key;
  if (l) for (const auto &d : *l) key += (key.empty() ? "" : ",") + d.serial + "=" + d.state;
  key = !l ? "no phone here: adb not asked" : key.empty() ? "none" : key;
  if (key == seen_) return;
  seen_ = key;
  h_.log("usb devices: " + key);
  if (l) for (const auto &d : *l) if (d.state == "unauthorized") h_.log(d.serial + ": allow USB debugging for this computer on the phone");
}
void Wired::took(const std::vector<adb::Device> &l) {
  std::vector<std::string> usb;
  for (const auto &d : l) if (d.state == "device") usb.push_back(d.serial);
  for (size_t k = 0; k < plugged_.size();) {
    const std::string s = plugged_[k].serial;
    if (std::find(usb.begin(), usb.end(), s) != usb.end()) { k++; continue; }
    plugged_.erase(plugged_.begin() + ptrdiff_t(k));
    byDevice_.erase(std::remove_if(byDevice_.begin(), byDevice_.end(), [&](const auto &x) { return x.second == s; }), byDevice_.end());
    h_.log(s + " unplugged");
    h_.change();
  }
  if (usb.empty()) return over("");
  relay([this, usb] { each(usb, 0); }); // started for the first phone on the cable, kept from then on
}
void Wired::over(const std::string &error) {
  polling_ = false;
  if (!error.empty()) h_.log(error);
}
void Wired::each(std::vector<std::string> usb, size_t at) {
  if (at == usb.size()) return over("");
  const std::string s = usb[at];
  const auto next = [this, usb, at](const std::string &e) { e.empty() ? each(usb, at + 1) : over(e); };
  const Plugged *const p = find(s);
  if (p && p->linked && clock_.now() - p->at > kRetryMs) { // its phone came back over Bluetooth or Wi-Fi, say: asked onto the cable, once per session
    const auto phones = h_.phones();
    asked_.erase(std::remove_if(asked_.begin(), asked_.end(), [&](const void *x) { return std::none_of(phones.begin(), phones.end(), [&](const Phone &c) { return c.session == x; }); }), asked_.end());
    for (const Phone &c : phones) {
      if (c.os != "android" || (loopback(c.address) && !c.ble) || cableSerial(c.id) != s || std::find(asked_.begin(), asked_.end(), c.session) != asked_.end()) continue;
      asked_.push_back(c.session);
      h_.log(c.name + " is on the cable but not through it");
      return invite(s, next);
    }
  }
  if (p && (p->linked || clock_.now() - p->at < kRetryMs)) return each(usb, at + 1);
  const bool fresh = !p;
  put({s, p ? p->nonce : "", clock_.now(), false, p && p->noApp});
  if (fresh) h_.change(); // the page offers the cable
  invite(s, next);
}

// The phone's port for `adb reverse` to ours: the same number when it's free there, else one adb picks.
void Wired::reverse(const std::string &serial, int port, std::function<void(int, const std::string &)> done) {
  h_.adb({"-s", serial, "reverse", "--list"}, 5000, safe([this, serial, port, done](const Adb::Result &r) {
    const std::string want = " tcp:" + std::to_string(port);
    for (size_t at = 0; at < r.out.size();) {
      const size_t e = std::min(r.out.find('\n', at), r.out.size());
      const std::string line = js::trim(r.out.substr(at, e - at));
      at = e + 1;
      if (line.size() <= want.size() || line.compare(line.size() - want.size(), want.size(), want) != 0) continue;
      const std::string left = line.substr(0, line.size() - want.size());
      const size_t t = left.rfind("tcp:");
      if (t != left.npos && t + 4 < left.size() && left.find_first_not_of("0123456789", t + 4) == left.npos) return done(atoi(left.c_str() + t + 4), "");
    }
    const auto ask = [this, serial, port](int p, Adb::Done then) { h_.adb({"-s", serial, "reverse", "tcp:" + std::to_string(p), "tcp:" + std::to_string(port)}, 5000, safe(std::move(then))); };
    ask(port, [ask, port, serial, done](const Adb::Result &r) {
      if (!r.code) return done(port, "");
      ask(0, [port, serial, done](const Adb::Result &r) {
        if (!r.code) return done(atoi(js::trim(r.out).c_str()), "");
        done(0, serial + ": adb reverse " + std::to_string(port) + " failed: " + js::trim(r.err.empty() ? r.out : r.err));
      });
    });
  }));
}
// adb's TCP mode, for a direct Wi-Fi link later (Android keeps wireless debugging off there): until the phone restarts. Switching it on
// restarts adbd, which ends every adb reverse: before the session comes onto the cable, not under it.
void Wired::tcpip(const std::string &serial, std::function<void()> done) {
  shell(serial, "getprop service.adb.tcp.port", 4000, [this, serial, done](const Adb::Result &r) {
    if (r.code || js::trim(r.out) == kTcpip) return done();
    h_.log(serial + ": adb's TCP mode on");
    h_.adb({"-s", serial, "tcpip", kTcpip}, 8000, safe([this, serial, done](const Adb::Result &) {
      clock_.after(1500, safe([this, serial, done] { h_.adb({"-s", serial, "wait-for-device"}, 15000, safe([done](const Adb::Result &) { done(); })); })); // it goes away, then comes back
    }));
  });
}
void Wired::invite(const std::string &serial, Then done) {
  shell(serial, "pm path " + h_.app, 5000, [this, serial, done](const Adb::Result &r) {
    if (r.out.find("package:") == r.out.npos) { // never taken for the phone a session is with; looked at again after a while
      h_.log(serial + ": TwinDesk isn't on it");
      Plugged p = find(serial) ? *find(serial) : Plugged{serial, "", 0, false, false};
      const bool news = !p.noApp;
      p.at = clock_.now(), p.noApp = true, put(p);
      if (news) h_.change();
      return done("");
    }
    tcpip(serial, [this, serial, done] {
      reverse(serial, h_.port(), [this, serial, done](int port, const std::string &e) {
        if (!e.empty()) return done(e);
        reverse(serial, kRelay, [this, serial, done, port](int turn, const std::string &e) {
          if (!e.empty()) return done(e);
          phoneTurn_ = turn;
          // One per plug-in: a phone still pairing with the last broadcast's nonce keeps it valid.
          const Plugged *const p = find(serial);
          const std::string nonce = p && !p->nonce.empty() ? p->nonce : h_.secret(8);
          std::string name = "'";
          const std::string mine = h_.name();
          for (const char c : mine.empty() ? "Computer" : mine) c == '\'' ? name += "'\\''" : name += c;
          name += "'";
          // An app that isn't running may not start its service from a broadcast, and is frozen before it connects: on the power allowlist for a moment, it may.
          shell(serial, "cmd deviceidle tempwhitelist -d 30000 " + h_.app, 5000, [this, serial, done, port, nonce, name](const Adb::Result &) {
            put({serial, nonce, clock_.now(), false, false}); // before the broadcast: the phone may answer before adb returns
            shell(serial, "am broadcast -f 32 -n " + h_.app + "/" + kCode + ".WiredReceiver --es host " + h_.id + " --ei port " + std::to_string(port) + " --es nonce " + nonce + " --es name " + name, 8000,
                  [this, serial, done, nonce](const Adb::Result &r) {
              if (r.out.find("Broadcast completed") == r.out.npos) return done(serial + ": broadcast failed: " + js::trim(r.out.empty() ? r.err : r.out));
              put({serial, nonce, clock_.now(), true, false});
              h_.log("asked " + serial + " to connect through the cable");
              done("");
            });
          });
        });
      });
    });
  });
}

} // namespace td
