// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#ifdef _WIN32
#include "net.h"
#include <iphlpapi.h>
#endif
#include "wakes.h"
#include "jstext.h"
#include "places.h"
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <set>
#ifndef _WIN32
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#endif
#ifdef __APPLE__
#include <net/if_dl.h>
#endif

namespace td {
using S = std::string;
namespace {
constexpr int kInviteFor = 60000, kInviteEvery = 2000, kLook = 4000, kWaking = 20000;
constexpr int64_t kGone = 5 * 60 * 1000; // away this long: coming back counts as new
bool ipv4(const S &s) { // /^\d{1,3}(\.\d{1,3}){3}$/
  int parts = 1, n = 0;
  for (const char c : s) {
    if (c == '.') { if (!n || ++parts > 4) return false; n = 0; }
    else if (c < '0' || c > '9' || ++n > 3) return false;
  }
  return parts == 4 && n;
}
S join(const std::vector<S> &l, const char *by) {
  S o;
  for (const S &x : l) o += (o.empty() ? "" : by) + x;
  return o;
}
S text(int64_t v) { return std::to_string(v); }
} // namespace

// ---- waking a computer ----

bool Wake::isMac(const S &s) {
  if (s.size() != 17) return false;
  for (size_t k = 0; k < 17; k++) if (k % 3 == 2 ? s[k] != ':' : !((s[k] >= '0' && s[k] <= '9') || (s[k] >= 'a' && s[k] <= 'f'))) return false;
  return true;
}
S Wake::magic(const S &mac) {
  S one, o(6, char(0xff));
  for (size_t k = 0; k + 1 < mac.size(); k += 3) one += char(std::stoi(mac.substr(k, 2), nullptr, 16));
  for (int k = 0; k < 16; k++) o += one;
  return o;
}

std::vector<S> Wake::ownMacs() { // of the interfaces we are reachable on
  std::vector<S> l;
  const auto add = [&](const uint8_t *b) {
    char t[18];
    snprintf(t, sizeof t, "%02x:%02x:%02x:%02x:%02x:%02x", b[0], b[1], b[2], b[3], b[4], b[5]);
    #ifdef __APPLE__ // what macOS says to those it doesn't tell
    if (S(t) == "02:00:00:00:00:00") return;
#endif
    if (const S m = t; m != "00:00:00:00:00:00" && std::find(l.begin(), l.end(), m) == l.end()) l.push_back(m);
  };
#ifdef _WIN32
  ULONG n = 32768;
  std::vector<char> b;
  ULONG e = ERROR_BUFFER_OVERFLOW;
  for (int k = 0; k < 4 && e == ERROR_BUFFER_OVERFLOW; k++)
    b.resize(n), e = GetAdaptersAddresses(AF_INET, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER, nullptr, reinterpret_cast<IP_ADAPTER_ADDRESSES *>(b.data()), &n);
  if (e != NO_ERROR) return l;
  for (const auto *a = reinterpret_cast<const IP_ADAPTER_ADDRESSES *>(b.data()); a; a = a->Next)
    if (a->OperStatus == IfOperStatusUp && a->IfType != IF_TYPE_SOFTWARE_LOOPBACK && a->FirstUnicastAddress && a->PhysicalAddressLength == 6) add(a->PhysicalAddress);
#else
  ifaddrs *all = nullptr;
  if (getifaddrs(&all)) return l;
  for (const ifaddrs *a = all; a; a = a->ifa_next) {
    if (!a->ifa_addr || a->ifa_addr->sa_family != AF_INET || a->ifa_flags & IFF_LOOPBACK || !(a->ifa_flags & IFF_UP) || !(a->ifa_flags & IFF_RUNNING)) continue;
#ifdef __APPLE__
    for (const ifaddrs *x = all; x; x = x->ifa_next)
      if (x->ifa_addr && x->ifa_addr->sa_family == AF_LINK && !strcmp(x->ifa_name, a->ifa_name))
        if (const auto *d = reinterpret_cast<const sockaddr_dl *>(x->ifa_addr); d->sdl_alen == 6) add(reinterpret_cast<const uint8_t *>(LLADDR(d)));
#else
    if (const S m = js::lower(js::trim(places::read(S("/sys/class/net/") + a->ifa_name + "/address"))); isMac(m)) {
      uint8_t v[6];
      for (size_t k = 0; k < 6; k++) v[k] = uint8_t(std::stoi(m.substr(k * 3, 2), nullptr, 16));
      add(v);
    }
#endif
  }
  freeifaddrs(all);
#endif
  return l;
}

#ifdef __linux__
Json Wake::adapters(const S &net) { // up, physical and wired: Wi-Fi rarely wakes from off
  Json l = Json::List{};
  auto names = places::names(net);
  for (const S &n : names) {
    const S base = net + "/" + n;
    const auto there = [&](const char *f) { std::error_code e; return std::filesystem::exists(base + "/" + f, e); };
    if (!there("device") || js::trim(places::read(base + "/operstate")) != "up" || there("wireless")) continue;
    l.push(Json{{"name", n}, {"armed", js::trim(places::read(base + "/device/power/wakeup")) == "enabled"}, {"magic", ""}});
  }
  return l;
}
S Wake::script(const Json &adapters, bool on) {
  std::vector<S> l;
  for (const Json &a : adapters.list()) {
    const S &n = a["name"].s();
    if (n.empty() || n.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-") != n.npos) continue;
    l.push_back("(command -v ethtool >/dev/null && ethtool -s " + n + " wol " + (on ? "g" : "d") + "); echo " + (on ? "enabled" : "disabled") + " > /sys/class/net/" + n + "/device/power/wakeup");
  }
  return join(l, "; ");
}
#endif

Json Wake::info() const {
  Json l = Json::List{};
  for (const S &m : h_.macs()) l.push(m);
  return Json{{"t", "wol.info"}, {"macs", l}, {"address", h_.address()}};
}

void Wake::learn(const S &id, const S &peer, const S &os, const Json &m) {
  Json macs = Json::List{};
  for (const Json &x : m["macs"].list()) if (const S v = js::lower(js::str(x)); isMac(v) && macs.list().size() < 8) macs.push(v);
  if (id.empty() || macs.list().empty()) return;
  const S address = m["address"].kind() == Json::String && ipv4(m["address"].s()) ? m["address"].s() : "", name = js::cut(peer, 200);
  Json all = h_.peers();
  if (all.kind() != Json::Object) all = Json{std::initializer_list<std::pair<S, Json>>{}};
  if (const Json &was = all[id]; was && was["name"].is(name) && was["os"].is(os) && was["address"].is(address) && was["macs"].text() == macs.text()) return;
  all.set(id, Json{{"name", name}, {"os", os}, {"macs", macs}, {"address", address}, {"at", double(clock_.now())}});
  h_.save(all), h_.change();
}

bool Wake::wake(const S &id) {
  const Json p = h_.peers()[id];
  if (!p) return false;
  std::vector<S> hosts{"255.255.255.255"}, packets, macs;
  const auto add = [&](const S &h) { if (!h.empty() && std::find(hosts.begin(), hosts.end(), h) == hosts.end()) hosts.push_back(h); };
  for (const S &b : h_.broadcasts()) add(b);
  add(p["address"].s());
  for (const Json &m : p["macs"].list()) if (isMac(m.s())) packets.push_back(magic(m.s())), macs.push_back(m.s());
  h_.cast(packets, hosts);
  last_ = id, lastAt_ = clock_.now();
  h_.log("[wake] magic packet for " + p["name"].s() + " (" + join(macs, ", ") + ")");
  h_.change();
  clock_.after(kWaking, [this, alive = alive_] { if (*alive) h_.change(); }); // "Waking …" ends
  return true;
}

void Wake::check(std::function<void()> then) {
  h_.look([this, then = std::move(then), alive = alive_](const S &why, const Json &l) {
    if (!*alive) return;
    checked_ = true, error_ = why;
    if (why.empty()) {
      adapters_ = Json::List{};
      bool any = false;
      for (const Json &a : l.list()) {
        const S magic = js::orNone(a["magic"]); // "" when Windows wouldn't tell without elevation: then armed alone decides
        adapters_.push(Json{{"name", js::str(a["name"])}, {"armed", js::truthy(a["armed"])}, {"magic", magic}});
        any |= js::truthy(a["armed"]) && (magic.empty() || magic == "Enabled");
      }
      on_ = adapters_.list().empty() ? Json() : Json(any);
    } else on_ = Json();
    if (then) then();
    h_.change();
  });
}

void Wake::set(bool on) {
  if (busy_) return;
  busy_ = true, error_.clear(), h_.change();
  h_.turn(on, [this, alive = alive_](const S &why) {
    if (!*alive) return;
    busy_ = false;
    if (!why.empty()) error_ = js::lower(why).find("cancel") == S::npos ? why : h_.declined;
    check(); // says how it is now
  });
}

Json Wake::view() const {
  Json l{std::initializer_list<std::pair<S, Json>>{}};
  const Json all = h_.peers();
  for (const auto &[id, p] : all.map()) l.set(id, Json{{"name", p["name"]}, {"os", p["os"]}, {"at", p["at"]}});
  return Json{{"checked", checked_}, {"on", on_}, {"busy", busy_}, {"adapters", adapters_}, {"error", error_}, {"peers", l}, {"waking", !last_.empty() && clock_.now() - lastAt_ < kWaking ? last_ : ""}};
}

// ---- this computer sleeps, and wakes ----

void SleepWake::suspend() {
  clock_.cancel(std::exchange(timer_, 0));
  const auto l = h_.sleep(true);
  if (!l.empty()) guests_ = l;
  h_.log("[sleep] going to sleep" + (l.empty() ? "" : h_.several ? ": " + text(int64_t(l.size())) + " session(s) end (asleep)" : S(": the session ends (asleep)")));
}
void SleepWake::resume() {
  h_.sleep(false);
  auto l = std::exchange(guests_, {});
  h_.log("[sleep] awake");
  if (l.empty()) return; // those of before are still looked for
  waiting_ = std::move(l);
  until_ = clock_.now() + kInviteFor;
  clock_.cancel(timer_);
  timer_ = clock_.after(kInviteEvery, [this] { look(); });
}
void SleepWake::look() {
  timer_ = clock_.after(kInviteEvery, [this] { look(); });
  waiting_.erase(std::remove_if(waiting_.begin(), waiting_.end(), h_.back), waiting_.end());
  if (waiting_.empty() || clock_.now() > until_) return clock_.cancel(std::exchange(timer_, 0));
  for (const S &id : waiting_) if (const S a = h_.address(id); !a.empty() && a.rfind("ble:", 0) != 0) h_.invite(a);
}

// ---- the display stays on ----

KeepAwake::KeepAwake(Clock &clock, std::function<bool()> want, std::function<void(bool)> hold) : clock_(clock), want_(std::move(want)), hold_(std::move(hold)) { again(), update(); }
KeepAwake::~KeepAwake() {
  clock_.cancel(timer_);
  if (on_) hold_(false);
}
void KeepAwake::again() { timer_ = clock_.after(kLook, [this] { again(), update(); }); }
void KeepAwake::update() {
  if (const bool on = want_(); on != on_) hold_(on_ = on);
}

// ---- a phone that comes near ----

S AutoPhone::free(const S &id) const {
  const Json l = h_.nearby();
  for (const Json &d : l.list()) {
    const S &a = d["address"].s();
    if (d["id"].is(id) && !js::truthy(d["connected"]) && !js::truthy(d["usb"]) && d["free"].is(true) && !a.empty() && a.rfind("ble:", 0) != 0 && a.rfind("blp:", 0) != 0) return a;
  }
  return "";
}
void AutoPhone::check() {
  if (!h_.on()) return seen_.clear();
  const Json l = h_.nearby();
  std::map<S, const Json *> here;
  for (const Json &d : l.list()) here[d["id"].s()] = &d;
  for (auto &[id, x] : seen_) if (!here.count(id) && !x.goneAt) x.goneAt = clock_.now();
  std::set<S> done;
  for (const Json &e : l.list()) { // in their order, each as it was said last
    const S id = e["id"].s();
    if (!done.insert(id).second) continue;
    const Json &d = *here[id];
    const auto s = seen_.find(id);
    const bool fresh = s == seen_.end() || (s->second.goneAt && clock_.now() - s->second.goneAt > kGone), connected = js::truthy(d["connected"]);
    if (fresh) seen_[id] = {0, connected};
    else {
      s->second.goneAt = 0;
      if (connected) s->second.had = true;
    }
    if (!fresh || connected || !h_.idle() || free(id).empty()) continue;
    h_.log("[autophone] " + js::str(d["name"]) + " is nearby: asking it to connect");
    for (const int ms : {0, 3000, 7000}) // UDP may drop one; an app just opened may not listen yet
      clock_.after(ms, [this, id, alive = alive_] {
        if (!*alive || !h_.on() || !h_.idle()) return;
        const auto x = seen_.find(id);
        if (x == seen_.end() || x->second.goneAt || x->second.had) return;
        if (const S a = free(id); !a.empty()) h_.invite(a);
      });
  }
}
void AutoPhone::awake() { // what's nearby counts as new, but for a phone that had a session: it comes back by itself, or was let go
  for (auto x = seen_.begin(); x != seen_.end();) x = x->second.had ? std::next(x) : seen_.erase(x);
}

} // namespace td
