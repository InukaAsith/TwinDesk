// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "usbadb.h"
#include "jstext.h"
#include "places.h"

namespace td {
namespace {

constexpr int kCheckMs = 30000; // the helper says none: the system is still asked this often, in case it missed one

#ifdef __linux__
bool sys() {
  const std::string root = "/sys/bus/usb/devices";
  for (const std::string &d : places::names(root)) {
    if (d.find(':') == d.npos) continue;
    const auto is = [&](const char *f, const char *v) { return js::trim(places::read(root + "/" + d + "/" + f)) == v; };
    if (is("bInterfaceClass", "ff") && is("bInterfaceSubClass", "42") && is("bInterfaceProtocol", "01")) return true;
  }
  return false;
}
#endif

} // namespace

UsbAdb::UsbAdb(Loop &loop) : clock_(loop), loop_(&loop), disk_(std::make_unique<InOrder>(&loop)) {
  system_ = [this](Done done) {
#ifdef __linux__
    disk_->run([done = std::move(done)] { return [done, yes = sys()] { done(yes); }; });
#elif defined(__APPLE__)
    run({"/usr/sbin/ioreg", "-r", "-c", "IOUSBHostInterface", "-l", "-w0"}, [done = std::move(done)](const std::string &out) { done(ioreg(out)); });
#else
    drivers(0, std::move(done));
#endif
  };
}

void UsbAdb::run(const std::vector<std::string> &command, std::function<void(const std::string &)> done) {
  Program::Options o;
  o.ms = 4000, o.most = 16 * 1024 * 1024;
  const auto at = running_.insert(running_.end(), nullptr);
  *at = std::make_unique<Program>(*loop_, command, o, [this, at, done = std::move(done)](const Program::Result &r) {
    const auto keep = std::move(*at);
    running_.erase(at);
    done(r.code == 0 ? r.out : "");
  });
}
// A driver's Enum key lists the devices it runs for now (Count > 0 while one is plugged in).
void UsbAdb::drivers(size_t k, Done done) {
  static const char *const all[] = {"WinUSB", "ssudadb", "AndroidUsbDeviceClass"};
  if (k == 3) return done(false);
  run({"reg", "query", std::string("HKLM\\SYSTEM\\CurrentControlSet\\Services\\") + all[k] + "\\Enum", "/v", "Count"}, [this, k, done = std::move(done)](const std::string &out) {
    count(out) ? done(true) : drivers(k + 1, done);
  });
}

bool UsbAdb::ioreg(const std::string &out) { // one block an interface: its properties follow its "+-o" line
  const auto has = [](std::string_view b, const std::string &what) {
    for (size_t at = b.find(what); at != b.npos; at = b.find(what, at + 1)) {
      const size_t e = at + what.size();
      if (e == b.size() || !(isalnum(uint8_t(b[e])) || b[e] == '_')) return true;
    }
    return false;
  };
  for (size_t at = 0; at <= out.size();) {
    const size_t e = std::min(out.find("+-o ", at), out.size());
    const std::string_view b = std::string_view(out).substr(at, e - at);
    if (has(b, "\"bInterfaceClass\" = 255") && has(b, "\"bInterfaceSubClass\" = 66") && has(b, "\"bInterfaceProtocol\" = 1")) return true;
    at = e + 4;
  }
  return false;
}
bool UsbAdb::count(const std::string &out) { // Count    REG_DWORD    0x1
  const std::string s = js::lower(js::flat(out));
  const size_t at = s.find("count reg_dword 0x");
  if (at == s.npos) return false;
  for (size_t k = at + 18; k < s.size() && isxdigit(uint8_t(s[k])); k++) if (s[k] != '0') return true;
  return false;
}

void UsbAdb::present(Done done) {
  const auto later = [&](bool yes) { clock_.after(0, [alive = std::weak_ptr<bool>(alive_), done, yes] { if (!alive.expired()) done(yes); }); };
  if (known_ == true) return later(true);
  if (!known_) return system_(std::move(done));
  if (clock_.now() - checked_ < kCheckMs) return later(false);
  checked_ = clock_.now();
  system_([this, done = std::move(done)](bool yes) {
    if (yes && known_ == false && log) log("[usbadb] a phone on the cable the helper didn’t report");
    done(yes);
  });
}
void UsbAdb::answered(std::optional<bool> present) {
  if (!present) return known_.reset();
  const auto was = std::exchange(known_, present);
  checked_ = clock_.now();
  if (was != known_ && onChange) onChange(*known_);
}
void UsbAdb::event(bool present) {
  if (!known_) return;
  known_ = present;
  if (onChange) onChange(present);
}

} // namespace td
