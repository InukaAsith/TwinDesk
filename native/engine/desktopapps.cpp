// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "desktopapps.h"
#include "deckhost.h"
#include "js.h"
#include "places.h"
#include "png.h"
#include <algorithm>
#include <cerrno>
#include <csignal>
#include <cstdlib>
#include <dlfcn.h>
#include <fcntl.h>
#include <filesystem>
#include <map>
#include <set>
#include <sys/wait.h>
#include <thread>
#include <unistd.h>

namespace td::desktopapps {
namespace {
namespace fs = std::filesystem;
using Lines = std::vector<std::string>;

std::string env(const char *k) {
  const char *v = getenv(k);
  return v ? v : "";
}
std::string home() { return env("HOME"); }
Lines split(const std::string &s, char at) {
  Lines o{""};
  for (const char c : s) if (c == at) o.emplace_back(); else o.back() += c;
  return o;
}
std::string trim(const std::string &s) {
  static const char *const space = " \t\r\n\f\v";
  const size_t a = s.find_first_not_of(space);
  return a == std::string::npos ? "" : s.substr(a, s.find_last_not_of(space) - a + 1);
}
bool ends(const std::string &s, const std::string &e) { return s.size() >= e.size() && !s.compare(s.size() - e.size(), e.size(), e); }
bool there(const std::string &p) { return host::there(p) != 0; }
struct Entry {
  std::string name;
  bool folder;
};
std::vector<Entry> ls(const std::string &dir) {
  std::vector<Entry> o;
  std::error_code e, x;
  for (fs::directory_iterator it(dir, e), end; !e && it != end; it.increment(e)) o.push_back({it->path().filename().string(), fs::is_directory(it->symlink_status(x))});
  std::sort(o.begin(), o.end(), [](const Entry &a, const Entry &b) { return a.name < b.name; });
  return o;
}

Lines dataDirs() {
  Lines all{env("XDG_DATA_HOME").empty() ? home() + "/.local/share" : env("XDG_DATA_HOME")}, o;
  for (const std::string &d : split(env("XDG_DATA_DIRS").empty() ? "/usr/local/share:/usr/share" : env("XDG_DATA_DIRS"), ':')) all.push_back(d);
  for (const std::string &d : {std::string("/var/lib/flatpak/exports/share"), home() + "/.local/share/flatpak/exports/share", std::string("/var/lib/snapd/desktop")}) all.push_back(d);
  for (const std::string &d : all) if (!d.empty() && std::find(o.begin(), o.end(), d) == o.end()) o.push_back(d);
  return o;
}

// One [Desktop Entry] group. A value's own string escapes (\s \n \t \r \\) are undone here, before anything reads it.
std::map<std::string, std::string> parse(const std::string &text) {
  std::map<std::string, std::string> o;
  bool main = false;
  for (const std::string &raw : split(text, '\n')) {
    const std::string l = trim(raw);
    if (!l.empty() && l[0] == '[') {
      main = l == "[Desktop Entry]";
      continue;
    }
    const size_t i = l.find('=');
    if (!main || l.empty() || l[0] == '#' || i == std::string::npos || !i) continue;
    const std::string v = trim(l.substr(i + 1));
    std::string to;
    for (size_t k = 0; k < v.size(); k++) {
      const size_t at = v[k] == '\\' && k + 1 < v.size() ? std::string("sntr\\").find(v[k + 1]) : std::string::npos;
      if (at == std::string::npos) to += v[k];
      else to += " \n\t\r\\"[at], k++;
    }
    o[trim(l.substr(0, i))] = to;
  }
  return o;
}

// TryExec: the program is installed only if this file is there and can be run.
bool installed(const std::string &tryExec) {
  const auto runs = [](const std::string &p) { return access(p.c_str(), X_OK) == 0 && host::there(p) == 2; };
  if (tryExec.empty()) return true;
  if (tryExec.find('/') != std::string::npos) return runs(tryExec);
  for (const std::string &d : split(env("PATH"), ':')) if (runs((d.empty() ? "." : d) + "/" + tryExec)) return true;
  return false;
}

void walk(const std::string &dir, const std::string &prefix, std::vector<std::pair<std::string, std::string>> &files, int deep = 0) {
  for (const Entry &e : ls(dir)) {
    if (e.folder) {
      if (deep < 40) walk(dir + "/" + e.name, prefix + e.name + "-", files, deep + 1);
    } else if (ends(e.name, ".desktop")) files.emplace_back(dir + "/" + e.name, prefix + e.name);
  }
}

// ---- pictures drawn from SVG: librsvg, which every desktop with GTK has; without it such an app has no icon ----

struct Rsvg {
  struct Size {
    int width, height;
    double em, ex;
  };
  struct Rect {
    double x, y, w, h;
  };
  void *(*load)(const unsigned char *, size_t, void **) = nullptr;
  void (*size)(void *, Size *) = nullptr;
  int (*draw)(void *, void *, const Rect *, void **) = nullptr;
  void (*unref)(void *) = nullptr;
  void *(*surface)(int, int, int) = nullptr;
  void *(*create)(void *) = nullptr;
  void (*scale)(void *, double, double) = nullptr;
  void (*destroy)(void *) = nullptr, (*done)(void *) = nullptr, (*flush)(void *) = nullptr;
  unsigned char *(*data)(void *) = nullptr;
  int (*stride)(void *) = nullptr;
  bool ok = false;
  Rsvg() {
    void *const l = dlopen("librsvg-2.so.2", RTLD_NOW | RTLD_LOCAL); // its own libraries' names are found through it
    if (!l) return;
    const auto get = [&](auto &f, const char *name) {
      f = reinterpret_cast<std::decay_t<decltype(f)>>(dlsym(l, name));
      return f != nullptr;
    };
    ok = get(load, "rsvg_handle_new_from_data") && get(size, "rsvg_handle_get_dimensions") && get(draw, "rsvg_handle_render_document") && get(unref, "g_object_unref") &&
         get(surface, "cairo_image_surface_create") && get(create, "cairo_create") && get(scale, "cairo_scale") && get(destroy, "cairo_destroy") && get(done, "cairo_surface_destroy") &&
         get(flush, "cairo_surface_flush") && get(data, "cairo_image_surface_get_data") && get(stride, "cairo_image_surface_get_stride");
  }
};
png::Ptr svg(const std::string &file, unsigned px) {
  static const Rsvg r;
  if (!r.ok || file.empty() || file.size() > 4 * 1024 * 1024) return nullptr;
  void *const h = r.load(reinterpret_cast<const unsigned char *>(file.data()), file.size(), nullptr);
  if (!h) return nullptr;
  Rsvg::Size z{};
  r.size(h, &z);
  void *const s = r.surface(0 /* ARGB32 */, int(px), int(px)), *const c = r.create(s);
  std::shared_ptr<png::Bitmap> b;
  if (z.width > 0 && z.height > 0) { // on the whole square
    r.scale(c, double(px) / z.width, double(px) / z.height);
    const Rsvg::Rect at{0, 0, double(z.width), double(z.height)};
    const bool drawn = r.draw(h, c, &at, nullptr);
    r.flush(s);
    if (const unsigned char *p = drawn ? r.data(s) : nullptr) {
      b = std::make_shared<png::Bitmap>(png::Bitmap{px, px, std::string(size_t(px) * px * 4, 0)});
      for (unsigned y = 0; y < px; y++) for (unsigned x = 0; x < px; x++) {
        uint32_t v;
        memcpy(&v, p + size_t(y) * size_t(r.stride(s)) + size_t(x) * 4, 4);
        const uint32_t a = v >> 24;
        char *const o = &b->px[(size_t(y) * px + x) * 4];
        for (int k = 0; k < 3; k++) o[k] = a ? char(std::min(255u, ((v >> (8 * k) & 255) * 255 + a / 2) / a)) : 0; // cairo's have the alpha in them
        o[3] = char(a);
      }
    }
  }
  r.destroy(c), r.done(s), r.unref(h);
  return b;
}

} // namespace

Json list() {
  const Lines l = split(env("LANG"), '.');
  const std::string lang = split(l[0], '@')[0]; // "de_DE"
  Lines desktop;
  for (const std::string &d : split(env("XDG_CURRENT_DESKTOP"), ':')) if (!d.empty()) desktop.push_back(d);
  const auto ours = [&](const std::string &names) {
    for (const std::string &n : split(names, ';')) if (std::find(desktop.begin(), desktop.end(), n) != desktop.end()) return true;
    return false;
  };
  std::set<std::string> seen;
  Json::List apps;
  for (const std::string &base : dataDirs()) {
    std::vector<std::pair<std::string, std::string>> files;
    walk(base + "/applications", "", files);
    for (const auto &[file, id] : files) {
      if (!seen.insert(id).second) continue; // the first folder wins: a user's hides the system's
      const auto s = host::there(file) == 2 ? places::read(file) : "";
      if (s.size() > 1024 * 1024) continue;
      auto e = parse(js::utf8(s));
      const std::string &exec = e["Exec"], &only = e["OnlyShowIn"], &no = e["NotShowIn"];
      if (e["Type"] != "Application" || e["NoDisplay"] == "true" || e["Hidden"] == "true" || exec.empty()) continue;
      if (!only.empty() && !desktop.empty() && !ours(only)) continue;
      if (!no.empty() && ours(no)) continue;
      if (e["Terminal"] == "true" || !installed(e["TryExec"])) continue;
      std::string name = e["Name[" + lang + "]"];
      if (name.empty()) name = e["Name[" + split(lang, '_')[0] + "]"];
      if (name.empty()) name = e["Name"];
      if (name.empty()) name = id;
      apps.push_back(Json{{"id", id}, {"name", name}, {"exec", exec}, {"icon", e["Icon"]}, {"wmClass", e["StartupWMClass"]}, {"file", file}});
    }
  }
  std::stable_sort(apps.begin(), apps.end(), [](const Json &a, const Json &b) { return js::compare(a["name"].s(), b["name"].s()) < 0; });
  return apps;
}

// Exec line → argv: quoting per the Desktop Entry spec; %f %u %F %U dropped, %i %c %k filled in, %% kept as %.
std::vector<std::string> argv(const std::string &exec, const Json &entry) {
  Lines args, o;
  std::string cur;
  bool q = false, any = false;
  for (size_t i = 0; i < exec.size(); i++) {
    const char c = exec[i];
    if (q) {
      if (c == '\\' && i + 1 < exec.size() && strchr("\"`$\\", exec[i + 1]) && exec[i + 1]) cur += exec[++i];
      else if (c == '"') q = false;
      else cur += c;
    } else if (c == '"') q = any = true;
    else if (strchr(" \t\r\n\f\v", c) && c) {
      if (!cur.empty() || any) args.push_back(cur);
      cur.clear(), any = false;
    } else cur += c;
  }
  if (!cur.empty() || any) args.push_back(cur);
  for (const std::string &a : args) {
    if (a.size() == 2 && a[0] == '%' && strchr("fFuUdDnNvm", a[1])) continue;
    if (a == "%i") {
      if (entry["icon"]) o.push_back("--icon"), o.push_back(entry["icon"].s());
    } else if (a == "%c") o.push_back(entry["name"].s());
    else if (a == "%k") o.push_back(entry["file"].s());
    else {
      std::string s;
      for (size_t k = 0; k < a.size(); k++) s += a[k], k += a[k] == '%' && k + 1 < a.size() && a[k + 1] == '%';
      o.push_back(s);
    }
  }
  return o;
}

std::string launch(const Json &entry, Json *started) {
  const Lines a = argv(entry["exec"].s(), entry);
  if (a.empty()) return "No command to run";
  std::vector<char *> v;
  for (const std::string &x : a) v.push_back(const_cast<char *>(x.c_str()));
  v.push_back(nullptr);
  const std::string at = home();
  const long most = std::min(sysconf(_SC_OPEN_MAX), 4096L);
  const pid_t pid = fork();
  if (!pid) { // a session of its own: it outlives us
    setsid();
    if (chdir(at.c_str())) {}
    const int none = open("/dev/null", O_RDWR);
    for (int fd = 0; fd < 3; fd++) dup2(none, fd);
    for (int fd = 3; fd < most; fd++) close(fd);
    sigset_t all;
    sigemptyset(&all), sigprocmask(SIG_SETMASK, &all, nullptr), signal(SIGPIPE, SIG_DFL);
    execvp(v[0], v.data());
    _exit(127);
  }
  if (pid > 0) std::thread([pid] { int s; while (waitpid(pid, &s, 0) < 0 && errno == EINTR) {} }).detach();
  // flatpak, snap and env wrappers: the real program is further along.
  std::string exe = places::base(a[0], false);
  if (exe == "env") {
    const auto real = std::find_if(a.begin() + 1, a.end(), [](const std::string &x) { return x.find('=') == std::string::npos && x.compare(0, 1, "-"); });
    if (real != a.end() && !real->empty()) exe = places::base(*real, false);
  }
  if (exe == "flatpak") exe = places::lower(split(a.back(), '.').back());
  if (started) *started = Json{{"pid", int(pid)}, {"exe", exe}};
  return "";
}

// An absolute path, else the best size in a theme, else pixmaps.
std::string iconFile(const std::string &icon) {
  if (icon.empty()) return "";
  if (icon[0] == '/') return there(icon) ? icon : "";
  if (icon.find('\0') != std::string::npos) return "";
  Lines bases{home() + "/.icons"};
  for (const std::string &d : dataDirs()) bases.push_back(d + "/icons");
  for (const std::string &b : bases) {
    auto themes = ls(b);
    std::stable_partition(themes.begin(), themes.end(), [](const Entry &e) { return e.name == "hicolor"; }); // every app installs there
    for (const Entry &th : themes) for (const char *size : {"256x256", "128x128", "96x96", "64x64", "48x48", "scalable", "512x512", "32x32"}) {
      const std::string dir = b + "/" + th.name + "/" + size;
      if (!there(dir)) continue;
      for (const char *cat : {"apps", "applications"}) for (const char *ext : {".png", ".svg"}) if (const std::string f = dir + "/" + cat + "/" + icon + ext; there(f)) return f;
    }
  }
  for (const char *ext : {".png", ".svg", ".xpm"}) if (const std::string f = "/usr/share/pixmaps/" + icon + ext; there(f)) return f;
  return "";
}

std::string icon(const Json &entry, unsigned px) {
  const std::string f = iconFile(entry["icon"].s());
  if (f.empty() || host::there(f) != 2) return "";
  const std::string s = places::read(f);
  const png::Ptr b = ends(f, ".svg") ? svg(s, px) : png::open(s);
  if (!b || !b->w || !b->h) return "";
  const std::string o = png::write(b->w == px && b->h == px ? *b : *png::sized(*b, px, px), true);
  return o.empty() ? "" : "data:image/png;base64," + js::base64(o);
}

} // namespace td::desktopapps
