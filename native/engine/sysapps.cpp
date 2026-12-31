// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Keep the package manager's three lists separate. Only failure of the first fails the request.
#include "sysapps.h"
#include "jstext.h"
#include <array>

namespace td {
namespace {
using S = std::string;
const std::set<S> keep = {"android",
                          "com.android.systemui",
                          "com.android.settings",
                          "com.android.phone",
                          "com.android.shell",
                          "com.android.providers.settings",
                          "com.android.packageinstaller",
                          "com.google.android.packageinstaller",
                          "com.android.permissioncontroller",
                          "com.google.android.permissioncontroller",
                          "com.android.server.telecom",
                          "com.twindesk.android",
                          "com.twindesk.android.full",
                          "com.twindesk.android.preview",
                          "com.google.android.gms",
                          "com.google.android.gsf",
                          "com.google.android.webview",
                          "com.android.webview",
                          "com.google.android.trichromelibrary",
                          "com.miui.packageinstaller",
                          "com.miui.securitycenter",
                          "com.lbe.security.miui",
                          "com.samsung.android.packageinstaller",
                          "com.samsung.android.permissioncontroller",
                          "com.google.android.modulemetadata",
                          "com.android.keychain",
                          "com.android.certinstaller",
                          "com.android.managedprovisioning",
                          "com.android.providers.telephony",
                          "com.android.providers.media.module",
                          "com.android.providers.media",
                          "com.android.providers.contacts",
                          "com.google.android.providers.media.module",
                          "com.android.inputdevices",
                          "com.android.proxyhandler",
                          "com.android.networkstack",
                          "com.google.android.networkstack",
                          "com.xiaomi.finddevice"};
bool first(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
bool package(const S &s, bool strict) {
  if (s.empty() || !first(s.front())) return false;
  bool dot = false;
  for (size_t i = 1; i < s.size(); i++) {
    char c = s[i];
    if (c == '.') {
      if (strict && (s[i - 1] == '.' || i + 1 == s.size())) return false;
      dot = true;
    } else if (!first(c) && c != '_' && !(c >= '0' && c <= '9'))
      return false;
  }
  return !strict || dot;
}
std::set<S> packages(std::string_view text) {
  std::set<S> out;
  while (!text.empty()) {
    auto i = text.find('\n');
    auto p = js::trim(text.substr(0, i));
    if (p.compare(0, 8, "package:") == 0) p.erase(0, 8);
    if (package(p, false)) out.insert(std::move(p));
    if (i == S::npos) break;
    text.remove_prefix(i + 1);
  }
  return out;
}
S last(const S &out, const S &other) {
  auto s = js::trim(out);
  return s.empty() ? other : s.substr(s.rfind('\n') + 1);
}
}
bool SysApps::kept(const S &pkg) {
  if (keep.count(pkg)) return true;
  auto i = pkg.rfind('.');
  if (i == S::npos) return false;
  auto k = js::lower(pkg.substr(i + 1));
  return k == "packageinstaller" || k == "permissioncontroller" || k == "systemui";
}
Json SysApps::parseLists(const S &all, const S &installed, const S &disabled) {
  auto ins = packages(installed), dis = packages(disabled);
  Json apps = Json::List{};
  for (auto &p : packages(all))
    apps.push(Json{{"pkg", p}, {"state", !ins.count(p) ? "removed" : dis.count(p) ? "off" : "on"}, {"keep", kept(p)}});
  return apps;
}
void SysApps::sh(const S &cmd, Adb::Done done) {
  auto serial = h_.serial();
  if (!h_.run || serial.empty()) return done({-1, "", "Turn on wireless debugging for the phone first"});
  h_.run({"-s", serial, "shell", cmd}, 20000, [life = std::weak_ptr<bool>(alive_), done = std::move(done)](const Adb::Result &r) {
    if (!life.expired()) done(r);
  });
}
void SysApps::list(Done done) {
  struct Lists {
    std::array<Adb::Result, 3> results;
    int left = 3;
  };
  auto lists = std::make_shared<Lists>();
  size_t i = 0;
  for (auto cmd : {"pm list packages -s -u --user 0", "pm list packages -s --user 0", "pm list packages -s -d --user 0"}) {
    sh(cmd, [lists, i, done](const Adb::Result &r) {
      auto &a = lists->results;
      a[i] = r;
      if (--lists->left) return;
      if (a[0].code)
        return done(
            Json{{"ok", false}, {"apps", Json::List{}}, {"error", last(a[0].err.empty() ? a[0].out : a[0].err, "The phone didn’t answer")}});
      done(Json{{"ok", true}, {"apps", parseLists(a[0].out, a[1].out, a[2].out)}});
    });
    ++i;
  }
}
void SysApps::remove(const S &pkg, Done done, Json user) { change(false, pkg, std::move(done), user); }
void SysApps::restore(const S &pkg, Done done, Json user) { change(true, pkg, std::move(done), user); }
void SysApps::change(bool restore, const S &pkg, Done done, const Json &user) {
  if (!package(pkg, true) || user.kind() != Json::Number || !std::isfinite(user.num()) || std::floor(user.num()) != user.num())
    return done(Json{{"ok", false}, {"error", "Not a package name"}});
  if (!restore && kept(pkg)) return done(Json{{"ok", false}, {"error", "The phone needs this one"}});
  auto cmd = restore ? "cmd package install-existing --user " : "pm uninstall -k --user ";
  sh(cmd + user.text() + " " + pkg, [restore, done = std::move(done)](const Adb::Result &r) {
    bool ok = restore ? js::lower(r.out).find("installed for user") != S::npos : r.out.find("Success") != S::npos;
    if (ok) return done(Json{{"ok", true}});
    done(Json{{"ok", false}, {"error", last(r.out.empty() ? r.err : r.out, restore ? "Not restored" : "Not removed")}});
  });
}
} // namespace td
