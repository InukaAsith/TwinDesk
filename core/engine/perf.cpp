// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "perf.h"
#include "deckhost.h"
#include "jstext.h"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <sstream>
#ifdef _WIN32
#include <windows.h>
#elif defined(__APPLE__)
#include <sys/sysctl.h>
#endif

namespace td {
namespace fs = std::filesystem;
namespace {
constexpr int kSame = 2000, kApart = 600; // asks closer than this get the same; two looks at what's counted, this far apart
double unit(double v) { return std::max(0.0, std::min(1.0, v)); }
double rounded(double v) { return v - std::floor(v) >= 0.5 ? std::floor(v) + 1 : std::floor(v); }
std::string read(const fs::path &f) {
  std::ifstream i(f, std::ios::binary);
  std::ostringstream o;
  if (i) o << i.rdbuf();
  return js::trim(o.str());
}
double numberIn(const std::string &s) { // a file's; NAN: it isn't there, or something else
  size_t used = 0;
  const double v = s.empty() ? NAN : js::real(s, &used);
  return used == s.size() ? v : NAN;
}
std::optional<double> after(const std::string &s, const std::string &name) { // Name:   123
  for (size_t at = 0; (at = s.find(name, at)) != s.npos; at++) {
    size_t k = at + name.size();
    const size_t from = k;
    while (k < s.size() && isspace(uint8_t(s[k]))) k++;
    if (k > from && k < s.size() && isdigit(uint8_t(s[k]))) return js::real(s.substr(k, s.find_first_not_of("0123456789", k) - k));
  }
  return std::nullopt;
}
double memTotal() {
#ifdef _WIN32
  MEMORYSTATUSEX m{};
  m.dwLength = sizeof m;
  return GlobalMemoryStatusEx(&m) ? double(m.ullTotalPhys) : 0;
#elif defined(__APPLE__)
  uint64_t all = 0;
  size_t len = sizeof all;
  return sysctlbyname("hw.memsize", &all, &len, nullptr, 0) ? 0 : double(all);
#else
  return after(read("/proc/meminfo"), "MemTotal:").value_or(0) * 1024;
#endif
}
std::optional<std::pair<double, double>> disk() { // the one the person's files are on
#ifdef _WIN32
  const char *home = getenv("USERPROFILE");
#else
  const char *home = getenv("HOME");
#endif
  std::error_code e;
  const auto s = fs::space(fs::u8path(home && *home ? home : "/"), e);
  if (e || !s.capacity) return std::nullopt;
  return std::pair{double(s.capacity) - double(s.available), double(s.capacity)};
}
} // namespace

std::optional<Perf::Net> Perf::linuxNet(const fs::path &root) {
  Net n;
  bool any = false;
  std::error_code e, x;
  for (fs::directory_iterator it(root, e), end; !e && it != end; it.increment(e)) {
    if (!fs::exists(it->path() / "device", x)) continue;
    const double d = numberIn(read(it->path() / "statistics/rx_bytes")), u = numberIn(read(it->path() / "statistics/tx_bytes"));
    if (std::isfinite(d) && std::isfinite(u)) any = true, n.down += d, n.up += u;
  }
  return any ? std::optional<Net>(n) : std::nullopt;
}
double Perf::linuxRam(const std::string &info) { // MemAvailable, not free: the disk cache isn't memory in use
  const auto free = after(info, "MemAvailable:"), all = after(info, "MemTotal:");
  return free && all && *all > 0 ? 1 - *free / *all : NAN;
}
double Perf::hottest(const std::vector<std::pair<std::string, double>> &zones) {
  double cpu = NAN, any = NAN;
  for (const auto &[kind, t] : zones) {
    if (!(t > 5 && t < 130)) continue;
    any = std::fmax(any, t);
    const std::string k = js::lower(kind);
    for (const char *x : {"x86_pkg", "cpu", "soc", "k10temp", "coretemp"}) if (k.find(x) != k.npos) cpu = std::fmax(cpu, t);
  }
  return std::isnan(cpu) ? any : cpu;
}

Perf::Hooks Perf::here(std::function<void(std::function<std::function<void()>()>)> away, std::function<void(std::function<void(Json)>)> mac, std::function<Json()> battery) {
  Hooks h;
  h.memTotal = memTotal(), h.battery = std::move(battery);
  h.look = [away](std::function<void(Look)> done) {
    away([done = std::move(done)]() -> std::function<void()> {
      Look l;
      std::tie(l.idle, l.all) = host::cpu();
#ifdef __linux__
      l.net = linuxNet();
#endif
      return [done, l] { done(l); };
    });
  };
  h.levels = [away, mac = std::move(mac)](std::function<void(Levels)> done) {
    const auto rest = [away, done = std::move(done)](double ram, double temp) {
      away([=]() -> std::function<void()> {
        Levels l{ram, temp, disk()};
#ifdef _WIN32
        l.ram = host::ram();
#elif defined(__linux__)
        l.ram = linuxRam(read("/proc/meminfo")), l.temp = hottest(host::zones());
#endif
        return [done, l] { done(l); };
      });
    };
#ifdef __APPLE__
    // What macOS could free at once is counted as free only by the helper: without it, none rather than a wrong one.
    if (mac) return mac([rest](const Json &s) { rest(s["memUsed"].num(NAN), s["temp"].num(NAN)); });
#endif
    rest(NAN, NAN);
  };
  return h;
}

Perf::~Perf() {
  *alive_ = false;
  clock_.cancel(timer_);
}

void Perf::get(std::function<void(Json)> done) {
  if (last_.kind() == Json::Object && clock_.now() - lastAt_ < kSame) return done(last_);
  waiting_.push_back(std::move(done));
  if (waiting_.size() > 1) return;
  const auto with = [alive = std::weak_ptr<bool>(alive_)] { const auto a = alive.lock(); return a && *a; };
  const int64_t at = clock_.now();
  on_.look([this, with, at](const Look &was) {
    if (!with()) return;
    timer_ = clock_.after(kApart, [this, with, at, was] {
      timer_ = 0;
      on_.look([this, with, at, was](Look now) {
        if (!with()) return;
        const int64_t took = clock_.now() - at;
        on_.levels([this, with, took, was, now](const Levels &l) { if (with()) said(was, took, now, l); });
      });
    });
  });
}

void Perf::said(const Look &was, int64_t took, const Look &now, const Levels &l) {
  Json v{{"memTotal", on_.memTotal}};
  if (now.all > was.all) v.set("cpu", unit(1 - (now.idle - was.idle) / (now.all - was.all)));
  if (std::isfinite(l.ram)) v.set("ram", unit(l.ram));
  if (std::isfinite(l.temp)) v.set("temp", rounded(l.temp));
  // Counters that went back (an adapter unplugged): no speed this time.
  if (now.net && was.net && took > 0 && now.net->down >= was.net->down && now.net->up >= was.net->up) {
    const double s = double(took) / 1000;
    v.set("net", Json{{"down", rounded((now.net->down - was.net->down) / s)}, {"up", rounded((now.net->up - was.net->up) / s)}});
  }
  if (l.disk) v.set("disk", Json{{"used", l.disk->first}, {"total", l.disk->second}});
  if (const Json b = on_.battery ? on_.battery() : Json(); b.has("battery")) v.set("battery", b["battery"]), v.set("charging", b["charging"].yes());
  lastAt_ = clock_.now(), last_ = v;
  const auto all = std::move(waiting_);
  waiting_.clear();
  for (const auto &f : all) f(v);
}

} // namespace td
