// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacsystem.h"
#ifdef __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOKitLib.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td::mac {

// Off is Disable = true; nothing is written while it has never been turned off (allowed, the default).
Json UniversalControl::parse(const std::string &xml) {
  const auto space = [](char c) { return c == ' ' || (c >= '\t' && c <= '\r'); };
  bool plist = false;
  for (size_t p = xml.find("<plist"); !plist && p != xml.npos; p = xml.find("<plist", p + 1)) plist = p + 6 < xml.size() && (space(xml[p + 6]) || xml[p + 6] == '>');
  if (!plist) return Json();
  const std::string key = "<key>Disable</key>";
  const size_t first = xml.find(key);
  if (first == xml.npos) return true;
  for (size_t p = first; p != xml.npos; p = xml.find(key, p + 1)) {
    size_t at = p + key.size();
    const auto skip = [&] { while (at < xml.size() && space(xml[at])) at++; };
    const auto word = [&](const char *w) {
      const std::string x = w;
      return xml.compare(at, x.size(), x) == 0 && (at += x.size(), true);
    };
    skip();
    if (const bool yes = word("<true"); yes || word("<false")) {
      if (skip(), word("/>")) return !yes;
    } else if (word("<integer>")) {
      skip();
      const size_t from = at;
      if (at < xml.size() && xml[at] == '-') at++;
      const size_t digits = at;
      while (at < xml.size() && xml[at] >= '0' && xml[at] <= '9') at++;
      const std::string n = xml.substr(from, at - from);
      if (at > digits && (skip(), word("</integer>"))) return n.find_first_of("123456789") == n.npos;
    }
  }
  return Json();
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
