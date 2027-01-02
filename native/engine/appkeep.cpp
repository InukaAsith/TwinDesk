// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appkeep.h"
#include "js.h"
#include "places.h"
#include <algorithm>
#include <ctime>
#include <filesystem>
#include <system_error>

namespace fs = std::filesystem;
namespace td {
namespace {
const char *const kOwn = "com.twindesk.android";
bool package(const std::string &s) {
  return s.size() < 256 && s.find('.') != s.npos && s.front() != '.' && s.back() != '.' && s.find("..") == s.npos &&
    std::all_of(s.begin(), s.end(), [](unsigned char c) { return (c < 0x80 && isalnum(c)) || c == '.' || c == '_'; });
}
bool safePath(const std::string &p) { return p.find_first_of(" '\"`$;&|<>()\\*?\t") == p.npos; }
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> l;
  for (size_t at = 0; at < s.size();) {
    const size_t e = std::min(s.find('\n', at), s.size());
    std::string x = s.substr(at, e - at);
    while (!x.empty() && (x.back() == '\r' || x.back() == ' ')) x.pop_back();
    if (!x.empty()) l.push_back(std::move(x));
    at = e + 1;
  }
  return l;
}
Json no(const std::string &why) { return Json{{"ok", false}, {"error", why}}; }
std::string last(const Adb::Result &r, const char *other) {
  const auto l = lines(r.err.empty() ? r.out : r.err);
  return l.empty() ? other : l.back();
}
constexpr const char *kFirst = "Turn on wireless debugging for the phone first";
}

std::vector<std::string> appkeep::paths(const std::string &out) {
  std::vector<std::string> l;
  for (const std::string &x : lines(out)) if (x.rfind("package:/", 0) == 0 && x.size() > 13 && x.compare(x.size() - 4, 4, ".apk") == 0 && safePath(x) && l.size() < 200) l.push_back(x.substr(8));
  return l;
}
Json appkeep::names(const std::string &out) { // app <pkg> <name, base64> <icon, base64 or ->
  Json o = std::initializer_list<std::pair<std::string, Json>>{};
  for (const std::string &x : lines(out)) {
    const size_t a = x.find(' '), b = a == x.npos ? a : x.find(' ', a + 1), c = b == x.npos ? b : x.find(' ', b + 1);
    if (c == x.npos || x.compare(0, a, "app") != 0) continue;
    const std::string pkg = x.substr(a + 1, b - a - 1), icon = x.substr(c + 1);
    if (!package(pkg)) continue;
    const bool drawn = icon.size() > 1 && icon.size() < 64 * 1024 && icon.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=") == icon.npos;
    o.set(pkg, Json{{"name", js::cut(js::unbase64(std::string_view(x).substr(b + 1, c - b - 1)), 100)}, {"icon", drawn ? "data:image/png;base64," + icon : ""}});
  }
  return o;
}
std::string appkeep::folderFor(const std::string &phone) {
  const std::string n = places::safeName(phone, true); // the same on every system
  return n.empty() ? "Phone" : n;
}

std::string AppKeep::folder() const { return places::join(places::join(places::join(h_.documents(), "TwinDesk"), "App backups"), appkeep::folderFor(h_.phone())); }
Adb::Done AppKeep::safe(std::function<void(const Adb::Result &)> fn) {
  return [w = std::weak_ptr<bool>(alive_), fn = std::move(fn)](const Adb::Result &r) { if (!w.expired()) fn(r); };
}

void AppKeep::names(Done done) {
  const std::string serial = h_.serial();
  if (serial.empty()) return done(no(kFirst));
  const std::string cmd = std::string("p=$(pm path ") + kOwn + " || pm path " + kOwn + ".preview); p=${p%%.apk*}.apk; CLASSPATH=${p#package:} app_process / com.twindesk.android.AppNames";
  h_.run({"-s", serial, "shell", cmd}, 60000, safe([done = std::move(done)](const Adb::Result &r) {
    done(Json{{"ok", true}, {"names", appkeep::names(r.out)}}); // an older TwinDesk there knows none: the packages' names stay
  }));
}

void AppKeep::kept(Done done) {
  disk_.run([dir = folder(), done = std::move(done), w = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
    Json o = std::initializer_list<std::pair<std::string, Json>>{};
    for (const std::string &pkg : places::names(dir)) {
      if (!package(pkg)) continue;
      for (const std::string &f : places::names(places::join(dir, pkg))) {
        if (places::ext(f) != ".apk") continue;
        o.set(pkg, double(places::look(places::join(places::join(dir, pkg), f)).mtime));
        break;
      }
    }
    return [done, o, w] { if (!w.expired()) done(Json{{"ok", true}, {"backups", o}}); };
  });
}

// Into a folder of its own first: a copy that stopped halfway never looks like one, nor replaces a whole one.
struct AppKeep::Job {
  std::string serial, to, now; // the finished folder, and the one it's written in
  std::vector<std::string> from, names;
  size_t k = 0;
  Done done;
};
void AppKeep::backup(const std::string &pkg, Done done) {
  const std::string serial = h_.serial();
  if (!package(pkg)) return done(no("Not a package name"));
  if (serial.empty()) return done(no(kFirst));
  auto j = std::make_shared<Job>();
  j->serial = serial, j->to = places::join(folder(), pkg), j->now = j->to + "~part", j->done = std::move(done);
  h_.run({"-s", serial, "shell", "pm path --user 0 " + pkg + " || pm path " + pkg}, 15000, safe([this, j](const Adb::Result &r) {
    j->from = appkeep::paths(r.out);
    if (j->from.empty()) return j->done(no(last(r, "The phone didn’t say where the app is")));
    for (const std::string &p : j->from) {
      std::string n = places::safeName(p.substr(p.rfind('/') + 1), true);
      for (int i = 2; std::find(j->names.begin(), j->names.end(), n) != j->names.end(); i++) n = std::to_string(i) + "-" + places::safeName(p.substr(p.rfind('/') + 1), true);
      j->names.push_back(n);
    }
    disk_.run([this, j, w = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
      std::error_code e;
      fs::remove_all(fs::u8path(j->now), e);
      const std::string bad = places::folder(j->now);
      return [this, j, bad, w] { if (!w.expired()) bad.empty() ? pull(j) : j->done(no(bad)); };
    });
  }));
}
void AppKeep::pull(const std::shared_ptr<Job> &j) {
  const auto over = [this, j](std::string bad) {
    disk_.run([j, bad = std::move(bad), w = std::weak_ptr<bool>(alive_)]() mutable -> std::function<void()> {
      std::error_code e;
      for (const std::string &n : j->names) if (bad.empty() && places::look(places::join(j->now, n)).size <= 0) bad = "The copy is empty";
      if (bad.empty()) {
        fs::remove_all(fs::u8path(j->to), e), e.clear();
        fs::rename(fs::u8path(j->now), fs::u8path(j->to), e);
        if (e) bad = fileError(e.value(), "rename");
      } else fs::remove_all(fs::u8path(j->now), e);
      return [j, bad, w] { if (!w.expired()) j->done(bad.empty() ? Json{{"ok", true}, {"at", double(std::time(nullptr)) * 1000}} : no(bad)); };
    });
  };
  if (j->k >= j->from.size()) return over("");
  const size_t k = j->k++;
  h_.run({"-s", j->serial, "pull", j->from[k], places::join(j->now, j->names[k])}, 10 * 60 * 1000, safe([this, j, over](const Adb::Result &r) {
    r.code ? over(last(r, "The phone didn’t answer")) : pull(j);
  }));
}

void AppKeep::install(const std::string &pkg, Done done) {
  const std::string serial = h_.serial();
  if (!package(pkg)) return done(no("Not a package name"));
  if (serial.empty()) return done(no(kFirst));
  disk_.run([this, serial, dir = places::join(folder(), pkg), done = std::move(done), w = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
    adb::Args a{"-s", serial, "install-multiple", "-r"};
    for (const std::string &f : places::names(dir)) if (places::ext(f) == ".apk") a.push_back(places::join(dir, f));
    if (a.size() == 5) a[2] = "install";
    return [this, a, done, w] {
      if (w.expired()) return;
      if (a.size() < 5) return done(no("No copy of it here"));
      h_.run(a, 10 * 60 * 1000, safe([done](const Adb::Result &r) {
        done(!r.code && (r.out + r.err).find("Success") != std::string::npos ? Json{{"ok", true}} : no(last(r, "Not installed")));
      }));
    };
  });
}

} // namespace td
