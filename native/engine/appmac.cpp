// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmac.h"
#include "crypto.h"
#include "js.h"
#include "settings.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <thread>
#ifndef _WIN32
#include <unistd.h>
#endif
#ifdef __APPLE__
#include <sys/sysctl.h>
#endif

namespace td::mac {
namespace {

struct Name { const char *part, *key, *macPart, *macKey; }; // macPart "": at the top of the file
constexpr Name kNames[] = {
  {"pcScreen", "mbps", "", "bitrateMbps"}, {"pcScreen", "maxHeight", "", "streamMaxHeight"}, {"pcScreen", "input", "", "streamInput"},
  {"pcScreen", "fps", "sharing", "fps"}, {"pcScreen", "sound", "sharing", "audio"}, {"pcScreen", "codec", "sharing", "codec"}, {"pcScreen", "webrtc", "sharing", "webrtc"}, {"pcScreen", "remote", "sharing", "remote"},
  {"monitor", "pacing", "sharing", "pace"}, {"monitor", "framegen", "receive", "framegen"}, {"monitor", "bar", "receive", "bar"}, {"monitor", "webrtc", "receive", "webrtc"},
  {"pcApps", "allow", "apps", "offer"}, {"pcApps", "moveWindows", "apps", "moveWindows"}, {"pcApps", "moveKey", "apps", "moveKey"}, {"pcApps", "hidden", "apps", "hidden"},
  {"macApps", "on", "papps", "on"}, {"setup", "done", "ui", "setupDone"},
  {"files", "receivedFolder", "files", "folder"}, {"files", "edgeDrag", "files", "dragEdge"}, {"files", "acceptFromMac", "files", "acceptDrops"},
};
const Name *named(const std::string &part, const std::string &key) {
  for (const Name &n : kNames) if (part == n.part && key == n.key) return &n;
  return nullptr;
}
// What only the Mac's file has, or takes otherwise than Linux'.
std::optional<Json> own(const std::string &part, const std::string &key, const Json &v) {
  const auto clamp = [&](double lo, double hi, double none) {
    const double n = v.kind() == Json::Number ? v.num() : NAN;
    return Json(std::isfinite(n) ? std::clamp(n, lo, hi) : none);
  };
  const std::string k = part + "." + key;
  if (k == "kvm.speed" || k == "kvm.scrollSpeed") return clamp(0.25, 4, 1);
  if (k == "kvm.portalKeys") return v.is("back") || v.is("both") ? v : Json("there");
  if (k == "audio.volume") return clamp(0, 1, 1);
  if (k == "audio.micFollowMs") return clamp(0, 10000, 2000);
  if (k == "audio.engine") return Json(v.is("system") ? "system" : "helper");
  for (const char *const on : {"terminal.allowPc", "terminal.connectPc", "phone.fingerUnlock", "phone.keepPanelOff"}) if (k == on) return Json(js::truthy(v));
  return std::nullopt;
}
bool mapped(const std::string &part, const std::string &key) { // by another name in the app's
  for (const Name &n : kNames) if (part == n.macPart && key == n.macKey && (part != n.part || key != n.key)) return true;
  return false;
}
Json object() { return Json{std::initializer_list<std::pair<std::string, Json>>{}}; }

} // namespace

Json Settings::open(const Json &file) {
  file_ = settings::mac(file.kind() == Json::Object ? file : object());
  Json all = file_;
  all.set("rev", 12); // the Mac's own number has its own upgrades
  for (const Name &n : kNames) {
    const Json v = *n.macPart ? file_[n.macPart][n.macKey] : file_[n.macKey];
    if (v.kind() == Json::Null) continue; // off is a value
    if (all[n.part].kind() != Json::Object) all.set(n.part, object());
    all.ref(n.part).set(n.key, v);
  }
  if (all["files"].kind() != Json::Object) all.set("files", object());
  all.ref("files").set("dropToMac", true); // a Mac has no switch for sending files. Not in its file: it never differs
  was_ = settings::normalize(all, false);
  // What Linux hasn't is as the file has it: whole parts too, but for those read into others above.
  static const std::set<std::string> others{"sharing", "virtual", "apps", "receive", "papps"};
  for (const auto &[part, v] : file_.map()) {
    if (v.kind() != Json::Object || others.count(part)) continue;
    if (!was_.has(part)) {
      was_.set(part, v);
      continue;
    }
    if (was_[part].kind() != Json::Object) continue;
    for (const auto &[key, x] : v.map()) {
      const auto mine = own(part, key, x);
      if (mine || (!was_[part].has(key) && !mapped(part, key))) was_.ref(part).set(key, mine ? *mine : x);
    }
  }
  return was_;
}

bool Settings::apply(Json &now, const std::string &part, const Json &partial) {
  if (partial.kind() != Json::Object || now[part].kind() != Json::Object) return false;
  const Json before = now[part];
  settings::apply(now, part, partial, false);
  Json next = now[part].kind() == Json::Object ? now[part] : object();
  for (const auto &[key, v] : before.map()) if (!next.has(key) || own(part, key, v)) next.set(key, v);
  for (const auto &[key, v] : partial.map()) if (const auto mine = own(part, key, v)) next.set(key, *mine);
  now.set(part, next);
  return next.text() != before.text();
}

const Json &Settings::save(const Json &now) {
  for (const auto &[part, v] : now.map()) {
    if (part == "rev" || v.text() == was_[part].text()) continue;
    if (v.kind() != Json::Object || was_[part].kind() != Json::Object) {
      file_.set(part, v);
      continue;
    }
    for (const auto &[key, x] : v.map()) {
      if (was_[part].has(key) && x.text() == was_[part][key].text()) continue;
      const Name *const n = named(part, key);
      const std::string to = n ? n->macPart : part;
      if (to.empty()) {
        file_.set(n->macKey, x);
        continue;
      }
      if (file_[to].kind() != Json::Object) file_.set(to, object());
      file_.ref(to).set(n ? n->macKey : key, x);
    }
    if (!file_.has(part) || file_[part].kind() != Json::Object) continue;
    for (const auto &[key, x] : was_[part].map()) if (!v.has(key)) file_.ref(part).erase(key);
  }
  was_ = now;
  return file_;
}

std::filesystem::path dataFolder(const char *name) {
  const char *own = getenv("MACSHARE_PROFILE"), *home = getenv("HOME");
  return own && *own ? std::filesystem::path(own) : std::filesystem::path(home ? home : ".") / "Library" / "Application Support" / name;
}
std::string hostName() {
  const char *dev = getenv("MACSHARE_DEV_NAME");
  if (dev && *dev) return dev;
  std::string s = "Mac";
#ifndef _WIN32
  char b[256] = "";
#ifndef _WIN32
  if (!gethostname(b, sizeof b - 1) && *b) s = b;
#endif
#endif
  if (s.size() > 6) {
    std::string end = s.substr(s.size() - 6);
    for (char &c : end) if (c >= 'A' && c <= 'Z') c = char(c | 32);
    if (end == ".local") s.resize(s.size() - 6);
  }
  return s;
}
std::string newId() {
  std::string h = randomHex(16);
  h[12] = '4', h[16] = "89ab"[h[16] & 3];
  for (const size_t at : {20, 16, 12, 8}) h.insert(at, "-");
  return h;
}
std::function<lantype::Ports()> ports() {
  struct Kept { std::mutex m; lantype::Ports ports; };
  const auto k = std::make_shared<Kept>();
#ifdef __APPLE__
  std::thread([k] {
    std::string out;
    FILE *const f = popen("/usr/sbin/networksetup -listallhardwareports 2>/dev/null", "r");
    if (!f) return;
    char b[4096];
    for (size_t n; (n = fread(b, 1, sizeof b, f)) > 0;) out.append(b, n);
    pclose(f);
    const std::lock_guard<std::mutex> l(k->m);
    k->ports = lantype::portsOf(out);
  }).detach();
#endif
  return [k] {
    const std::lock_guard<std::mutex> l(k->m);
    return k->ports;
  };
}
std::string systemName() {
#ifdef __APPLE__
  char b[64] = "";
  size_t n = sizeof b - 1;
  if (!sysctlbyname("kern.osproductversion", b, &n, nullptr, 0) && *b) return std::string("macOS ") + b;
#endif
  return "macOS";
}

// macOS 27 (Darwin 27) drops made-up swipes of the trackpad without a word: from there they go as Mission Control and shortcuts (mac/gesture-mode.js).
bool dockSwipes(const std::string &darwin, bool keys) { return !keys && atoi(darwin.c_str()) < 27; }
std::string darwin() {
#ifdef __APPLE__
  char b[64] = "";
  size_t n = sizeof b - 1;
  if (!sysctlbyname("kern.osrelease", b, &n, nullptr, 0)) return b;
#endif
  return "";
}

} // namespace td::mac
