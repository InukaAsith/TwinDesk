// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacsystem.h"
#include <cstdlib>
#include <regex>
#ifdef __APPLE__
#include <IOKit/IOKitLib.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td::mac {

// Off is Disable = true; nothing is written while it has never been turned off (allowed, the default).
Json UniversalControl::parse(const std::string &xml) {
  static const std::regex plist(R"(<plist[\s>])"), off(R"(<key>Disable</key>\s*<(?:(true|false)\s*/|integer>\s*(-?\d+)\s*</integer)>)");
  if (xml.size() > 1 << 20 || !std::regex_search(xml, plist)) return Json();
  std::smatch m;
  if (!std::regex_search(xml, m, off)) return xml.find("<key>Disable</key>") == std::string::npos ? Json(true) : Json();
  return m[1].matched ? m[1] == "false" : std::strtod(m[2].str().c_str(), nullptr) == 0;
}
void UniversalControl::read(const Hooks &h, std::function<void(const Json &)> done) {
  h.there(kApp, [h, done = std::move(done)](bool there) {
    if (!there) return done(Json());
    h.run({"/usr/bin/defaults", "-currentHost", "export", "com.apple.universalcontrol", "-"}, 3000, [done](bool ok, const std::string &out) { done(ok ? parse(out) : Json()); });
  });
}

#ifdef __APPLE__
bool consoleUnlocked() {
  struct stat s;
  if (stat("/dev/console", &s) || s.st_uid != getuid()) return false;
  const io_registry_entry_t root = IORegistryGetRootEntry(MACH_PORT_NULL);
  if (!root) return false;
  const CFTypeRef locked = IORegistryEntryCreateCFProperty(root, CFSTR("IOConsoleLocked"), nullptr, 0), users = IORegistryEntryCreateCFProperty(root, CFSTR("IOConsoleUsers"), nullptr, 0);
  IOObjectRelease(root);
  bool open = locked && CFGetTypeID(locked) == CFBooleanGetTypeID() && !CFBooleanGetValue(CFBooleanRef(locked));
  if (users && CFGetTypeID(users) == CFArrayGetTypeID()) for (CFIndex k = 0; k < CFArrayGetCount(CFArrayRef(users)); k++) {
    const CFTypeRef u = CFArrayGetValueAtIndex(CFArrayRef(users), k);
    const void *v = CFGetTypeID(u) == CFDictionaryGetTypeID() ? CFDictionaryGetValue(CFDictionaryRef(u), CFSTR("CGSSessionScreenIsLocked")) : nullptr;
    if (v && CFGetTypeID(v) == CFBooleanGetTypeID() && CFBooleanGetValue(CFBooleanRef(v))) open = false;
  }
  if (locked) CFRelease(locked);
  if (users) CFRelease(users);
  return open;
}
#endif

} // namespace td::mac
