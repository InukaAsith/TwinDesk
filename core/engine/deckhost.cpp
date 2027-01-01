// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "deckhost.h"
#include "places.h"
#include "posix.h"
#include <algorithm>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <thread>
#ifdef _WIN32
#include "net.h"
#elif defined(__APPLE__)
#include <mach/mach.h>
#include <sys/sysctl.h>
#endif

namespace td::host {

std::pair<double, double> cpu() {
#ifdef _WIN32
  FILETIME i, k, u;
  if (!GetSystemTimes(&i, &k, &u)) return {0, 0};
  const auto n = [](const FILETIME &t) { return double(uint64_t(t.dwHighDateTime) << 32 | t.dwLowDateTime); };
  return {n(i), n(k) + n(u)}; // the kernel's has the idle in it
#elif defined(__APPLE__)
  host_cpu_load_info_data_t c{};
  mach_msg_type_number_t n = HOST_CPU_LOAD_INFO_COUNT;
  if (host_statistics(mach_host_self(), HOST_CPU_LOAD_INFO, reinterpret_cast<host_info_t>(&c), &n) != KERN_SUCCESS) return {0, 0};
  double all = 0;
  for (const auto t : c.cpu_ticks) all += t;
  return {double(c.cpu_ticks[CPU_STATE_IDLE]), all};
#else
  std::ifstream f("/proc/stat");
  std::string name;
  double user = 0, nice = 0, sys = 0, idle = 0, wait = 0, irq = 0;
  f >> name >> user >> nice >> sys >> idle >> wait >> irq;
  return {idle, user + nice + sys + idle + irq};
#endif
}

double load() {
#ifdef _WIN32
  return 0;
#else
  double l = 0;
  return getloadavg(&l, 1) == 1 ? l / std::max(1u, std::thread::hardware_concurrency()) : 0;
#endif
}

double ram() {
#ifdef _WIN32
  MEMORYSTATUSEX m{};
  m.dwLength = sizeof m;
  return GlobalMemoryStatusEx(&m) && m.ullTotalPhys ? 1 - double(m.ullAvailPhys) / double(m.ullTotalPhys) : 0;
#elif defined(__APPLE__)
  vm_statistics64_data_t v{};
  mach_msg_type_number_t n = HOST_VM_INFO64_COUNT;
  uint64_t all = 0;
  size_t len = sizeof all;
  if (host_statistics64(mach_host_self(), HOST_VM_INFO64, reinterpret_cast<host_info64_t>(&v), &n) != KERN_SUCCESS || sysctlbyname("hw.memsize", &all, &len, nullptr, 0) != 0 || !all) return 0;
  return 1 - double(v.free_count) * double(vm_kernel_page_size) / double(all);
#else
  std::ifstream f("/proc/meminfo");
  double all = 0, free = 0;
  for (std::string l; std::getline(f, l);) {
    if (!l.compare(0, 9, "MemTotal:")) all = strtod(l.c_str() + 9, nullptr);
    if (!l.compare(0, 13, "MemAvailable:")) free = strtod(l.c_str() + 13, nullptr);
  }
  return all ? 1 - free / all : 0;
#endif
}

int there(const std::string &path) {
  std::error_code e;
#ifdef _WIN32
  const auto s = std::filesystem::status(file::wide(path), e);
#else
  const auto s = std::filesystem::status(std::filesystem::u8path(path), e);
#endif
  return std::filesystem::is_regular_file(s) ? 2 : std::filesystem::exists(s) ? 1 : 0;
}

bool which(const std::string &tool) {
  const char *p = getenv("PATH");
#ifdef _WIN32
  const char sep = ';';
#else
  const char sep = ':';
#endif
  std::istringstream l(p ? p : "");
  for (std::string d; std::getline(l, d, sep);) if (there((d.empty() ? "." : d) + "/" + tool) == 2) return true;
  return false;
}

static const char *const kThermal = "/sys/class/thermal";
bool thermal() {
  std::error_code e;
  for (std::filesystem::directory_iterator it(kThermal, e), end; !e && it != end; it.increment(e)) if (!it->path().filename().string().compare(0, 12, "thermal_zone")) return true;
  return false;
}
std::vector<std::pair<std::string, double>> zones() {
  std::vector<std::pair<std::string, double>> o;
  std::error_code e;
  for (std::filesystem::directory_iterator it(kThermal, e), end; !e && it != end; it.increment(e)) {
    if (it->path().filename().string().compare(0, 12, "thermal_zone")) continue;
    std::string kind;
    double t = 0;
    std::ifstream(it->path() / "type") >> kind;
    if (std::ifstream f(it->path() / "temp"); f >> t) o.emplace_back(kind, t / 1000);
  }
  return o;
}

void Tools::run(const std::vector<std::string> &command, int ms, Done done) {
  const int64_t id = ++next_;
  Program::Options o;
  o.ms = ms, o.most = 1024 * 1024; // execFile's
  open_[id] = std::make_unique<Program>(loop_, command, std::move(o), [this, id, command, done = std::move(done)](const Program::Result &r) {
    const auto over = std::move(open_[id]);
    open_.erase(id);
    if (!r.code) return done("", r.out);
    if (r.code < 0 && !which(command[0])) return done("spawn " + command[0] + " ENOENT", "");
    std::string all = "Command failed:";
    for (const std::string &a : command) all += " " + a;
    done(r.err.compare(0, all.size(), all) ? all + "\n" + r.err : r.err, ""); // it says so itself when the tool said nothing
  });
}

} // namespace td::host
