// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "wifiwin.h"
#include <algorithm>
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#include "windows/text.h"
#endif

namespace td {

namespace {
constexpr int kJoinMs = 45000;
const char *const kCancelled = "Wi-Fi join cancelled";
const Json kNone{std::initializer_list<std::pair<std::string, Json>>{}};

std::string trimmed(std::string s) {
  while (!s.empty() && uint8_t(s.back()) <= ' ') s.pop_back();
  return s.erase(0, std::min(s.size(), s.find_first_not_of(" \t\r\n\v\f")));
}
std::string lower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](uint8_t c) { return char(tolower(c)); });
  return s;
}
bool wireless(const std::string &adapter) { // /wi-?fi|wlan|wireless/i
  const std::string s = lower(adapter);
  for (const char *x : {"wi-fi", "wifi", "wlan", "wireless"}) if (s.find(x) != std::string::npos) return true;
  return false;
}
bool usable(const std::string &a) { return a.find(':') == std::string::npos && !a.empty() && a.rfind("169.254.", 0) != 0; }
bool hasGuid(const std::string &s) { // /[0-9a-f]{8}-[0-9a-f]{4}-/i
  const auto hex = [&](size_t at, size_t n) {
    for (size_t k = at; k < at + n; k++) if (!isxdigit(uint8_t(s[k]))) return false;
    return true;
  };
  for (size_t at = 0; at + 14 <= s.size(); at++) if (s[at + 8] == '-' && s[at + 13] == '-' && hex(at, 8) && hex(at + 9, 4)) return true;
  return false;
}
std::string ssidIn(const std::string &out) { // /^\s*SSID\s*:\s*(.+)$/m
  for (size_t at = 0; at < out.size();) {
    const size_t e = std::min(out.find('\n', at), out.size());
    const std::string l = trimmed(out.substr(at, e - at));
    at = e + 1;
    if (l.rfind("SSID", 0) != 0) continue;
    const std::string rest = trimmed(l.substr(4));
    if (rest.empty() || rest[0] != ':') continue;
    const std::string name = trimmed(rest.substr(1));
    if (!name.empty()) return name;
  }
  return "";
}
std::string esc(const std::string &s) {
  std::string o;
  for (const char c : s) c == '<' ? o += "&lt;" : c == '>' ? o += "&gt;" : c == '&' ? o += "&amp;" : c == '\'' ? o += "&apos;" : c == '"' ? o += "&quot;" : o += c;
  return o;
}
std::string hex(const std::string &s) {
  std::string o;
  for (const uint8_t c : s) o += "0123456789ABCDEF"[c >> 4], o += "0123456789ABCDEF"[c & 15];
  return o;
}
} // namespace

WifiWin::WifiWin(Clock &clock, Hooks h) : clock_(clock), on_(std::move(h)) {
  netsh({"show", "interfaces"}, [this](const Said &s) { if (s.ok) ok_ = ok_ || hasGuid(s.out); });
}

void WifiWin::add(Queue &q, std::function<void(Then)> task) {
  q.l.push_back(std::move(task));
  run(q);
}
void WifiWin::run(Queue &q) {
  if (q.busy || q.l.empty()) return;
  q.busy = true;
  const auto task = std::move(q.l.front());
  q.l.pop_front();
  task([this, &q, alive = std::weak_ptr<bool>(alive_)] {
    const auto a = alive.lock();
    if (a && *a) q.busy = false, run(q);
  });
}
void WifiWin::ask(const char *cmd, Json args, int ms, Helper::Reply fn) {
  on_.helper(cmd, std::move(args), ms, [fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)](const std::string &e, const Json &m) {
    const auto a = alive.lock();
    if (a && *a) fn(e, m);
  });
}
void WifiWin::wait(int ms, Then fn) {
  clock_.after(ms, [fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)] {
    const auto a = alive.lock();
    if (a && *a) fn();
  });
}
void WifiWin::netsh(const std::vector<std::string> &args, std::function<void(const Said &)> fn) {
  on_.netsh(args, [fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)](bool ok, const std::string &out) {
    const auto a = alive.lock();
    if (!a || !*a) return;
    if (out.find("ms-settings:privacy-location") != std::string::npos) return fn({false, true, "Location is off"});
    if (ok) return fn({true, false, out});
    const std::string s = trimmed(out);
    const std::string last = trimmed(s.substr(s.find_last_of('\n') + 1)); // npos + 1: all of it
    fn({false, false, last.empty() ? "netsh failed" : last});
  });
}
// netsh's own; refused for want of Location, that's asked for once (Windows' prompt, to the helper), else where to switch it on.
void WifiWin::allowed(const std::vector<std::string> &args, std::function<void(const std::string &, bool)> fn) {
  netsh(args, [this, args, fn](const Said &s) {
    if (!s.location) return fn(s.ok ? "" : s.out, false);
    const auto refused = [this, fn] {
      refused_ = true;
      if (on_.location) on_.location();
      fn("Windows’ Location is off. Turn on Location services and “Let desktop apps access your location” in Settings › Privacy & security › Location", true);
    };
    ask("wfdLocation", kNone, 30000, [this, args, fn, refused](const std::string &e, const Json &m) {
      if (!e.empty() || !m["status"].is("allowed")) return refused();
      netsh(args, [fn, refused](const Said &again) { again.location ? refused() : fn(again.ok ? "" : again.out, false); });
    });
  });
}

void WifiWin::refresh(std::function<void(bool)> done) {
  ask("wfdCaps", kNone, 15000, [this, done = std::move(done)](const std::string &e, const Json &m) {
    if (!e.empty()) return;
    const bool ok = ok_, host = hostOk_;
    if (m.has("wifi")) ok_ = m["wifi"].yes(); // an older helper doesn't say
    hostOk_ = m["host"].yes();
    if (done) done(ok != ok_ || host != hostOk_);
  });
}

// ---- hosting ----

void WifiWin::host(const std::string &ssid, const std::string &pass, Done done) {
  add(hosts_, [this, ssid, pass, done = std::move(done)](Then next) {
    const auto failed = [this, done, next](const std::string &why) {
      ask("wfdStop", kNone, 5000, [this, done, next, why](const std::string &, const Json &) { release("host", [done, next, why] { done(why), next(); }); });
    };
    hold("host", [this, ssid, pass, done, next, failed](const std::string &e) {
      if (!e.empty()) return failed(e);
      ask("wfdHost", Json{{"ssid", ssid}, {"pass", pass}}, 20000, [done, next, failed](const std::string &why, const Json &) {
        if (!why.empty()) return failed(why);
        done(""), next();
      });
    });
  });
}
void WifiWin::unhost() {
  add(hosts_, [this](Then next) { ask("wfdStop", kNone, 5000, [this, next](const std::string &, const Json &) { release("host", next); }); });
}

// ---- joining ----

bool WifiWin::stale(const JoinPtr &j) {
  if (j->generation == generation_) return false;
  fail(j, kCancelled);
  return true;
}
void WifiWin::fail(const JoinPtr &j, const std::string &why) {
  leaving([j, why] { j->done(why), j->next(); });
}
void WifiWin::join(const std::string &ssid, const std::string &pass, Done done) {
  const auto j = std::make_shared<Join>();
  j->generation = ++generation_, j->ssid = ssid, j->pass = pass, j->done = std::move(done);
  add(joins_, [this, j](Then next) {
    j->next = std::move(next);
    if (j->generation != generation_) return j->done(kCancelled), j->next();
    refused_ = false;
    hold("join", [this, j](const std::string &e) {
      if (!e.empty()) return fail(j, e);
      if (stale(j)) return;
      current([this, j](std::optional<std::string> now) {
        if (stale(j)) return;
        previous_ = !now || *now == j->ssid ? "" : *now;
        for (const std::string &a : addresses()) j->before.insert(a);
        profile(j);
      });
    });
  });
}
void WifiWin::profile(const JoinPtr &j) {
  const std::string name = esc(j->ssid);
  joined_ = j->ssid;
  // Through the helper's pipe, so the password never touches the disk.
  ask("wlanProfile", Json{{"xml", R"(<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
  <name>)" + name + R"(</name>
  <SSIDConfig><SSID><hex>)" + hex(j->ssid) + "</hex><name>" + name + R"(</name></SSID></SSIDConfig>
  <connectionType>ESS</connectionType>
  <connectionMode>manual</connectionMode>
  <MSM><security>
    <authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption>
    <sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>)" + esc(j->pass) + R"(</keyMaterial></sharedKey>
  </security></MSM>
</WLANProfile>)"}}, 15000, [this, j](const std::string &e, const Json &) {
    if (!e.empty()) return fail(j, e);
    if (stale(j)) return;
    j->until = clock_.now() + kJoinMs;
    look(j);
  });
}
void WifiWin::look(const JoinPtr &j) {
  if (clock_.now() >= j->until) return fail(j, "Windows didn’t connect to it");
  if (stale(j)) return;
  const auto later = [this, j] { wait(1000, [this, j] { if (!stale(j)) looked(j); }); };
  if (j->tries++ % 5) return later();
  // It may not be in the scan list yet (a group that just came up): asked again.
  allowed({"connect", "name=" + j->ssid, "ssid=" + j->ssid}, [this, j, later](const std::string &e, bool location) {
    if (stale(j)) return;
    location ? fail(j, e) : later();
  });
}
void WifiWin::looked(const JoinPtr &j) {
  current([this, j](std::optional<std::string> on) {
    if (stale(j)) return;
    bool there = on && *on == j->ssid && hasAddress();
    if (!on) for (const std::string &a : addresses()) there |= !j->before.count(a); // nobody says which network: a new address is the new one's
    if (!there) return look(j);
    wait(1500, [this, j] { if (!stale(j)) j->done(""), j->next(); }); // the route settles before discovery looks
  });
}
void WifiWin::leave() {
  ++generation_;
  add(joins_, [this](Then next) { leaving(next); });
}
void WifiWin::leaving(Then done) {
  const std::string ssid = std::move(joined_);
  joined_.clear();
  if (ssid.empty()) return release("join", done);
  netsh({"delete", "profile", "name=" + ssid}, [this, done](const Said &) {
    if (previous_.empty()) return release("join", done);
    // Windows usually goes back by itself; asking makes it quick.
    netsh({"connect", "name=" + previous_}, [this, done](const Said &) { previous_.clear(), release("join", done); });
  });
}

void WifiWin::current(std::function<void(std::optional<std::string>)> fn) { // "": on none; nothing: nobody can say
  netsh({"show", "interfaces"}, [this, fn = std::move(fn)](const Said &s) {
    if (!s.location) return fn(s.ok ? ssidIn(s.out) : "");
    ask("wfdSsid", kNone, 5000, [fn](const std::string &e, const Json &m) { fn(e.empty() && m["ssid"].kind() == Json::String ? std::optional<std::string>(m["ssid"].s()) : std::nullopt); });
  });
}
std::vector<std::string> WifiWin::addresses() const { // on the Wi-Fi adapters, or on every one when none is named like one
  std::vector<std::string> all, wifi;
  for (const Address &a : on_.addresses()) {
    if (!usable(a.address)) continue;
    all.push_back(a.address);
    if (wireless(a.name)) wifi.push_back(a.address);
  }
  return wifi.empty() ? all : wifi;
}
bool WifiWin::hasAddress() const {
  bool wifi = false;
  for (const Address &a : on_.addresses()) {
    if (!wireless(a.name)) continue;
    wifi = true;
    if (usable(a.address)) return true;
  }
  return !wifi; // a renamed adapter: connected is enough
}

// ---- Wi-Fi on while either needs it, and off again after, if it was ----

void WifiWin::hold(const char *who, Done done) {
  add(radio_, [this, who = std::string(who), done = std::move(done)](Then next) {
    const auto held = [this, who, done, next] { holds_.insert(who), done(""), next(); };
    if (!holds_.empty()) return held();
    ask("wfdRadio", Json{{"on", true}}, 15000, [this, done, next, held](const std::string &e, const Json &m) {
      if (!e.empty() && e.find("unknown cmd") == std::string::npos) return done(e), next(); // that one: an older helper, Wi-Fi as it is
      wasOff_ = e.empty() && m["was"].is("off");
      held();
    });
  });
}
void WifiWin::release(const char *who, Then done) {
  add(radio_, [this, who = std::string(who), done = std::move(done)](Then next) {
    if (!holds_.erase(who) || !holds_.empty() || !wasOff_) return done(), next();
    wasOff_ = false;
    ask("wfdRadio", Json{{"on", false}}, 15000, [done, next](const std::string &, const Json &) { done(), next(); });
  });
}

#ifdef _WIN32
std::vector<WifiWin::Address> WifiWin::here() {
  ULONG n = 32768;
  std::vector<uint8_t> b(n);
  const auto list = [&] { return GetAdaptersAddresses(AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER, nullptr, reinterpret_cast<IP_ADAPTER_ADDRESSES *>(b.data()), &n); };
  ULONG e = list();
  if (e == ERROR_BUFFER_OVERFLOW) b.resize(n), e = list();
  std::vector<Address> o;
  if (e != NO_ERROR) return o;
  for (const auto *a = reinterpret_cast<IP_ADAPTER_ADDRESSES *>(b.data()); a; a = a->Next) {
    if (a->OperStatus != IfOperStatusUp || a->IfType == IF_TYPE_SOFTWARE_LOOPBACK) continue;
    for (const auto *u = a->FirstUnicastAddress; u; u = u->Next) {
      char s[INET6_ADDRSTRLEN] = "";
      const sockaddr *at = u->Address.lpSockaddr;
      if (at->sa_family == AF_INET) inet_ntop(AF_INET, &reinterpret_cast<const sockaddr_in *>(at)->sin_addr, s, sizeof s);
      else if (at->sa_family == AF_INET6) inet_ntop(AF_INET6, &reinterpret_cast<const sockaddr_in6 *>(at)->sin6_addr, s, sizeof s);
      if (*s) o.push_back({narrow(a->FriendlyName), s});
    }
  }
  return o;
}
#endif

} // namespace td
