// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fileshelf.h"
#include "crypto.h"
#include "js.h"
#include "places.h"
#include "posix.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <set>
#ifdef _WIN32
#include "windows/text.h"
#else
#include <fcntl.h>
#include <sys/stat.h>
#endif

namespace td {
namespace fs = std::filesystem;
using Paths = FileShelves::Paths;

namespace fileshelf {
namespace {
std::string lower(std::string s) { // Windows: case doesn't matter
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
bool isReal(const std::string &p) { // no link on the way
  const std::string r = realPath(p);
  return !r.empty() && (places::kWindows ? lower(r) == lower(p) : r == p);
}
} // namespace

std::optional<Identity> identity(const std::string &path) {
  if (!places::absolute(path) || !isReal(path)) return {};
  Identity i;
#ifdef _WIN32
  const HANDLE h = CreateFileW(file::wide(path).c_str(), FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
  if (h == INVALID_HANDLE_VALUE) return {};
  BY_HANDLE_FILE_INFORMATION f;
  const bool ok = GetFileInformationByHandle(h, &f) && GetFileType(h) == FILE_TYPE_DISK;
  CloseHandle(h);
  if (!ok) return {};
  const auto ms = [](const FILETIME &t) { return double((uint64_t(t.dwHighDateTime) << 32 | t.dwLowDateTime) / 10) / 1000; };
  i.dev = f.dwVolumeSerialNumber, i.ino = uint64_t(f.nFileIndexHigh) << 32 | f.nFileIndexLow;
  i.born = ms(f.ftCreationTime), i.mtime = ms(f.ftLastWriteTime), i.size = double(uint64_t(f.nFileSizeHigh) << 32 | f.nFileSizeLow);
  i.folder = f.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY;
#else
  struct stat s;
  if (lstat(path.c_str(), &s) || (!S_ISREG(s.st_mode) && !S_ISDIR(s.st_mode))) return {};
  const auto ms = [](const auto &t) { return double(t.tv_sec) * 1000 + double(t.tv_nsec) / 1e6; };
  i.dev = uint64_t(s.st_dev), i.ino = uint64_t(s.st_ino), i.size = double(s.st_size), i.folder = S_ISDIR(s.st_mode);
#ifdef __APPLE__
  i.mtime = ms(s.st_mtimespec), i.born = ms(s.st_birthtimespec);
#else
  i.mtime = ms(s.st_mtim);
  struct statx x;
  if (!statx(AT_FDCWD, path.c_str(), AT_SYMLINK_NOFOLLOW, STATX_BTIME, &x) && (x.stx_mask & STATX_BTIME)) i.born = ms(x.stx_btime);
#endif
#endif
  return i;
}

std::string realPath(const std::string &path) {
  if (!places::absolute(path) || path.find('\0') != path.npos) return "";
  std::error_code e;
#ifdef _WIN32
  std::string r = fs::canonical(fs::path(file::wide(path)), e).u8string(); // a name that ends in a dot is that name
  if (r.rfind("\\\\?\\UNC\\", 0) == 0) r = "\\\\" + r.substr(8);
  else if (r.rfind("\\\\?\\", 0) == 0) r.erase(0, 4);
#else
  const std::string r = fs::canonical(fs::u8path(path), e).u8string();
#endif
  return e ? "" : r;
}

std::string extension(const std::string &name) {
  const size_t dot = name.rfind('.');
  return dot == name.npos || !dot || name == ".." ? "" : name.substr(dot);
}

std::string uniqueName(const std::string &p) {
  const auto there = [](const std::string &x) { std::error_code e; return fs::exists(fs::u8path(x), e); };
  if (!there(p)) return p;
  const std::string ext = extension(places::base(p)), base = p.substr(0, p.size() - ext.size());
  for (int n = 2; n < 1000; n++) if (const std::string x = base + " " + std::to_string(n) + ext; !there(x)) return x;
  return base + " " + std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count()) + ext;
}

std::vector<std::string> filesIn(const std::string &uris) {
  std::vector<std::string> l;
  for (size_t at = 0; at < uris.size();) {
    size_t end = uris.find('\n', at);
    if (end == uris.npos) end = uris.size();
    std::string s = uris.substr(at, end - at);
    at = end + 1;
    s.erase(s.find_last_not_of(" \r\t") + 1);
    if (s.rfind("file://", 0) != 0) continue;
    s.erase(0, 7);
    if (s.rfind("localhost/", 0) == 0) s.erase(0, 9);
    if (s.empty() || s[0] != '/') continue; // another computer's
    std::string o;
    for (size_t k = 0; k < s.size(); k++) {
      const auto hex = [&](size_t i) { return i < s.size() && isxdigit(uint8_t(s[i])); };
      if (s[k] == '%' && hex(k + 1) && hex(k + 2)) o += char(std::stoi(s.substr(k + 1, 2), nullptr, 16)), k += 2;
      else o += s[k];
    }
    if (o.find('\0') == o.npos) l.push_back(o);
  }
  return l;
}
} // namespace fileshelf

using fileshelf::Identity;

namespace {
constexpr size_t kRecent = 8, kHeld = 200; // the Recent view's length; files on the shelf at most
constexpr double kWidth = 280, kHeight = 360;

Paths strings(const Json &l) {
  Paths o;
  for (const Json &x : l.list()) if (x.kind() == Json::String && o.size() < kHeld) o.push_back(x.s());
  return o;
}
// toUpperCase of an ending: Latin, Greek and Cyrillic; other letters have no other size, or stay.
std::string upper(const std::string &s) {
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    const uint8_t c = uint8_t(s[k]);
    if (c < 0x80) { o += char(c >= 'a' && c <= 'z' ? c - 32 : c); continue; }
    if (c >= 0xe0 || c < 0xc2 || k + 1 >= s.size()) { o += char(c); continue; }
    uint32_t u = uint32_t(c & 31) << 6 | (uint8_t(s[++k]) & 63);
    if (u == 0xdf) { o += "SS"; continue; }
    if (u == 0xb5) u = 0x39c;
    else if (u == 0xff) u = 0x178;
    else if ((u >= 0xe0 && u <= 0xfe && u != 0xf7) || (u >= 0x3b1 && u <= 0x3cb && u != 0x3c2) || (u >= 0x430 && u <= 0x44f)) u -= 32;
    else if (u == 0x3c2) u = 0x3a3;
    else if (u >= 0x450 && u <= 0x45f) u -= 80;
    else if (((u >= 0x139 && u <= 0x148) || (u >= 0x179 && u <= 0x17e)) && !(u & 1)) u--;
    else if (((u >= 0x100 && u <= 0x137 && u != 0x131) || (u >= 0x14a && u <= 0x177) || (u >= 0x460 && u <= 0x481)) && (u & 1)) u--;
    else if (u == 0x131) { o += "I"; continue; }
    else if (u == 0x17f) { o += "S"; continue; }
    o += char(0xc0 | u >> 6), o += char(0x80 | (u & 63));
  }
  return o;
}
struct Source {
  std::string path;
  Identity is;
};
// The received files that are still what arrived. On a disk thread.
std::vector<Source> received(const Paths &recent) {
  std::vector<Source> l;
  std::set<std::string> seen;
  for (size_t k = 0; k < recent.size() && k < 40 && l.size() < kRecent; k++) {
    if (seen.count(recent[k])) continue;
    if (const auto i = fileshelf::identity(recent[k])) seen.insert(recent[k]), l.push_back({recent[k], *i});
  }
  return l;
}
} // namespace

struct FileShelves::Shelf : std::enable_shared_from_this<FileShelves::Shelf> {
  struct Item {
    std::string id, path;
    Identity is;
    bool held = false;
  };
  Shelf(std::shared_ptr<Env> e, std::function<void()> closed) : env(std::move(e)), onClosed(std::move(closed)) {}
  const std::shared_ptr<Env> env;
  const std::function<void()> onClosed;
  const int id = env->h.number();
  std::string view = "shelf", last;
  std::vector<Source> held;  // this shelf's own while it's open
  std::vector<Item> items;   // what's shown
  std::vector<std::function<void()>> after; // once what's shown is what is
  int views = 0; // how often it was chosen
  bool shown = false, made = false, looking = false, again = false, gone = false;

  std::string t(const char *key, const Json &vars = Json()) const { return env->h.t(key, vars); }
  void tell(const char *op, Json m) const { m.set("id", id), env->h.tell(op, std::move(m)); }
  // job on a disk thread, then what it returned here, if the shelf is still open.
  template <class Job, class Then> void disk(Job job, Then then) {
    env->disk.run([job = std::move(job), then = std::move(then), self = weak_from_this()]() mutable -> std::function<void()> {
      auto got = std::make_shared<decltype(job())>(job());
      return [got, then = std::move(then), self] { if (const auto s = self.lock(); s && !s->gone) then(*s, *got); };
    });
  }

  // ---- the shelf's own files ----
  void add(const Paths &paths) {
    disk([paths] {
      std::vector<Source> l;
      for (const std::string &p : paths) {
        const std::string real = fileshelf::realPath(p);
        if (const auto i = real.empty() ? std::nullopt : fileshelf::identity(real)) l.push_back({real, *i});
      }
      return l;
    }, [n = views](Shelf &s, const std::vector<Source> &l) {
      if (l.empty()) return;
      for (const Source &x : l) {
        s.held.erase(std::remove_if(s.held.begin(), s.held.end(), [&](const Source &o) { return o.path == x.path; }), s.held.end());
        s.held.insert(s.held.begin(), x);
      }
      if (s.held.size() > kHeld) s.held.resize(kHeld);
      if (s.views == n) s.view = "shelf"; // not when another was asked for since
      s.publish();
    });
  }
  void remove(const Paths &ids) {
    const size_t before = held.size();
    for (const std::string &x : ids) if (const Item *i = item(x); i && i->held) held.erase(std::remove_if(held.begin(), held.end(), [&](const Source &o) { return o.path == i->path; }), held.end());
    if (held.size() != before) publish();
  }

  // ---- what the window shows ----
  const Item *item(const std::string &x) const {
    const auto i = std::find_if(items.begin(), items.end(), [&](const Item &o) { return o.id == x; });
    return i == items.end() ? nullptr : &*i;
  }
  // Looks again at what's there; one look at a time, and once more for whatever changed meanwhile.
  void publish() {
    if (looking) return void(again = true);
    looking = true;
    const bool own = view == "shelf";
    const Paths recent = own ? Paths{} : env->h.recent();
    disk([own, recent, held = held] {
      if (!own) return received(recent);
      std::vector<Source> live;
      for (const Source &x : held) if (const auto now = fileshelf::identity(x.path); now && now->sameFile(x.is)) live.push_back({x.path, *now}); // else moved or deleted elsewhere
      return live;
    }, [own](Shelf &s, const std::vector<Source> &l) {
      s.looking = false;
      if (std::exchange(s.again, false)) return s.publish();
      if (own) s.held = l;
      s.look(l, own);
      for (const auto &fn : std::exchange(s.after, {})) fn();
    });
  }
  void look(const std::vector<Source> &l, bool own) {
    const std::vector<Item> before = std::move(items);
    items.clear();
    Json rows = Json::List{};
    for (const Source &x : l) {
      const auto old = std::find_if(before.begin(), before.end(), [&](const Item &i) { return i.path == x.path && i.held == own && (own ? i.is.sameFile(x.is) : i.is.same(x.is)); });
      items.push_back({old == before.end() ? randomHex(16) : old->id, x.path, x.is, own});
      const std::string name = places::base(x.path);
      Json r{{"id", items.back().id}, {"name", name}, {"kind", x.is.folder ? "folder" : "file"}, {"size", x.is.folder ? Json() : Json(x.is.size)}};
      if (x.is.folder) r.set("detail", t("Folder"));
      const std::string ext = x.is.folder ? "" : fileshelf::extension(name);
      r.set("extension", ext.empty() ? "" : upper(js::cut(ext.substr(1), 8))), rows.push(r);
    }
    Json devices = Json::List{};
    const Json there = env->h.devices(); // {id, name, os, portal}
    for (const Json &d : there.list()) if (d["id"].kind() == Json::String && devices.list().size() < 10) devices.push(Json{{"id", d["id"]}, {"name", d["name"].s()}, {"os", d["os"].s()}, {"portal", env->h.portal && d["portal"].yes()}});
    const bool mac = env->h.os == "darwin", win = env->h.os == "win32";
    const Json state{{"view", view}, {"items", rows}, {"devices", devices}, {"os", env->h.os}, {"s", Json{
      {"title", t("File Shelf")}, {"recent", t("Recently received")}, {"back", t("Back to the shelf")},
      {"empty", t("Drop files here to keep them at hand")}, {"emptyRecent", t("Nothing received")},
      {"hint", t("Drag them out, or right-click for Copy and Move")}, {"all", t("All {n}", Json{{"n", rows.list().size()}})},
      {"share", t("Share")}, {"shareHint", t("Hold on a device for more, or let go to send to its Downloads")},
      {"downloads", t("Downloads")}, {"portal", t("Portal")}, {"devicesBack", t("Back")}, {"noDevices", t("No device connected")},
      {"reveal", t(mac ? "Show in Finder" : win ? "Show in Explorer" : "Show in folder")}, {"close", t("Close")},
      {"clear", t("Clear")}, {"remove", t("Remove from the shelf")}}}, {"dark", env->h.dark()}};
    std::string text = state.text();
    if (!made || text == last) return;
    last = std::move(text), tell("shelf.state", Json{{"state", state}});
  }

  // The paths of these, those that are still the files shown.
  void paths(const Paths &ids, std::function<void(Shelf &, const Paths &)> then, const Paths &more = {}) {
    std::vector<Item> l;
    for (const std::string &x : ids) if (const Item *i = item(x)) l.push_back(*i);
    disk([l, more, recent = view == "recent" ? env->h.recent() : Paths{}] {
      std::pair<Paths, bool> o;
      const std::vector<Source> now = std::any_of(l.begin(), l.end(), [](const Item &i) { return !i.held; }) ? received(recent) : std::vector<Source>{};
      for (const Item &i : l) {
        const auto is = fileshelf::identity(i.path);
        const bool ok = is && (i.held ? i.is.sameFile(*is) : i.is.same(*is) && std::any_of(now.begin(), now.end(), [&](const Source &x) { return x.path == i.path && x.is.same(i.is); })); // Recent may have been cleared
        if (ok) o.first.push_back(i.path);
        else o.second = true;
      }
      for (const std::string &p : more) if (const std::string real = fileshelf::realPath(p); !real.empty() && fileshelf::identity(real)) o.first.push_back(real);
      return o;
    }, [then = std::move(then)](Shelf &s, const std::pair<Paths, bool> &o) {
      if (o.second) s.publish();
      then(s, o.first);
    });
  }

  // ---- actions ----
  Json device(const std::string &to) const {
    const Json l = env->h.devices();
    for (const Json &d : l.list()) if (d["id"].is(to)) return d;
    return Json();
  }
  void drag(const Paths &ids) {
    paths(ids, [](Shelf &s, const Paths &l) {
      Json files = Json::List{};
      for (const std::string &p : l) files.push(p);
      s.tell("shelf.drag", Json{{"files", files}, {"icon", s.env->h.icon}}); // none: the window's drag is over
    });
  }
  void send(const std::string &to, const Paths &ids, const Paths &more) {
    if (!env->h.send) return;
    paths(ids, [to](Shelf &s, const Paths &l) {
      Paths once;
      for (const std::string &p : l) if (std::find(once.begin(), once.end(), p) == once.end()) once.push_back(p);
      if (!once.empty() && s.device(to)) s.env->h.send(once, to);
    }, more);
  }
  void portal(const std::string &to, const Paths &ids) {
    if (!env->h.portal) return;
    paths(ids, [to](Shelf &s, const Paths &l) { if (!l.empty() && s.device(to)["portal"].yes()) s.env->h.portal(l, to); });
  }
  void copyTo(const std::string &which, bool move) {
    env->h.ask("dialog", Json{{"kind", "open"}, {"win", id}, {"title", t(move ? "Move to" : "Copy to")}, {"at", ""}, {"button", ""}, {"props", Json::List{"openDirectory", "createDirectory"}}, {"filters", Json::List{}}},
      [self = weak_from_this(), which, moves = move](const Json &l) {
        const auto s = self.lock();
        const std::string dir = l.at(0).s();
        if (!s || s->gone || dir.empty()) return;
        const Item *const i = s->item(which);
        if (!i) return;
        s->paths({which}, [dir, moves, held = i->held](Shelf &to, const Paths &got) { if (!got.empty()) to.put(got[0], dir, moves, held); });
      });
  }
  void put(const std::string &from, const std::string &dir, bool move, bool own) {
    struct Done { std::string to, why; std::optional<Identity> is; };
    disk([from, dir, move] {
      Done d;
      d.to = fileshelf::uniqueName((fs::u8path(dir) / fs::u8path(places::base(from))).u8string());
      const fs::path a = fs::u8path(from), b = fs::u8path(d.to);
      std::error_code e;
      if (move) fs::rename(a, b, e);
      if (!move || e == std::errc::cross_device_link) {
        e.clear();
        // Into itself: a folder that has its own copy in it never ends.
        const auto [x, y] = std::mismatch(a.begin(), a.end(), b.begin(), b.end());
        if (x == a.end() && y != b.end() && fs::is_directory(a, e)) e = std::make_error_code(std::errc::invalid_argument);
        else fs::copy(a, b, fs::copy_options::recursive | fs::copy_options::copy_symlinks, e);
        if (move && !e) { std::error_code none; fs::remove_all(a, none); }
      }
      if (e) d.why = e.message();
      else d.is = fileshelf::identity(d.to);
      return d;
    }, [from, move, own](Shelf &s, const Done &d) {
      if (!d.why.empty()) return s.env->h.ask("message", Json{{"type", "warning"}, {"title", ""}, {"buttons", Json::List{"OK"}}, {"def", 0}, {"cancel", 0},
        {"message", s.t(move ? "Couldn’t move {name}" : "Couldn’t copy {name}", Json{{"name", places::base(from)}})}, {"detail", d.why}, {"win", s.id}}, [](const Json &) {});
      if (own && move && d.is) for (Source &x : s.held) if (x.path == from) x = {d.to, *d.is}; // the shelf follows the file to where it went
      s.publish();
    });
  }
  void menu(const std::string &which) {
    paths({which}, [which](Shelf &s, const Paths &l) {
      const Item *const i = s.item(which);
      if (l.empty() || !i) return;
      const bool own = i->held;
      Json m = Json::List{};
      const auto line = [&](int n, const std::string &label) { m.push(Json{{"id", n}, {"type", "normal"}, {"label", label}, {"enabled", true}}); };
      line(1, s.t("Copy")), line(2, s.t("Copy to…")), line(3, s.t("Move to…")), m.push(Json{{"id", 0}, {"type", "separator"}});
      line(4, s.t(s.env->h.os == "darwin" ? "Show in Finder" : s.env->h.os == "win32" ? "Show in Explorer" : "Show in folder")), line(5, s.t(own ? "Remove from the shelf" : "Keep on the shelf"));
      s.env->h.ask("menu", Json{{"win", s.id}, {"items", m}}, [self = s.weak_from_this(), which, path = l[0], own](const Json &n) {
        const auto s = self.lock();
        if (!s || s->gone) return;
        if (n.is(1)) s->env->h.copy({path});
        else if (n.is(2) || n.is(3)) s->copyTo(which, n.is(3));
        else if (n.is(4)) s->env->h.tell("reveal", Json{{"path", path}});
        else if (n.is(5)) own ? s->remove({which}) : s->add({path});
      });
    });
  }

  void did(const Json &m) {
    const std::string &what = m["do"].s();
    if (what == "close") close();
    else if (what == "view") { if (m["view"].is("shelf") || m["view"].is("recent")) view = m["view"].s(), views++, publish(); }
    else if (what == "reveal") paths({m["item"].s()}, [](Shelf &s, const Paths &l) { if (!l.empty()) s.env->h.tell("reveal", Json{{"path", l[0]}}); });
    else if (what == "drag") drag(strings(m["ids"]));
    else if (what == "add") add(strings(m["paths"]));
    else if (what == "paste") env->h.copied([self = weak_from_this()](const Paths &l) { if (const auto s = self.lock(); s && !s->gone) s->add(l); });
    else if (what == "remove") remove(strings(m["ids"]));
    else if (what == "clear") { if (!held.empty()) held.clear(), publish(); }
    else if (what == "menu") menu(m["item"].s());
    else if (what == "portal") portal(m["device"].s(), strings(m["ids"]));
    else if (what == "send") send(m["device"].s(), strings(m["ids"]), strings(m["paths"]));
  }

  void show(const std::string &v, std::optional<At> at, size_t nth) {
    if (v == "shelf" || v == "recent") view = v, views++;
    if (shown) {
      if (made) tell("shelf.show", Json{{"focus", true}});
      return publish();
    }
    shown = true;
    const auto place = [self = weak_from_this(), at, nth](double x, double y) {
      const auto s = self.lock();
      if (!s || s->gone) return;
      const Json a = s->env->h.area(x, y);
      const double ax = a["x"].num(), ay = a["y"].num(), aw = a["width"].num(), ah = a["height"].num(), w = std::min(kWidth, aw), h = std::min(kHeight, ah);
      const auto clamp = [](double v, double lo, double hi) { return std::floor(std::max(lo, std::min(hi, v)) + 0.5); };
      const double off = double(nth) * 24;
      const Json b{{"x", at ? clamp(at->x - w / 2, ax, ax + aw - w) : clamp(ax + aw - w - 16 - off, ax, ax + aw - w)}, {"y", at ? clamp(at->y - 60, ay, ay + ah - h) : clamp(ay + 16 + off, ay, ay + ah - h)}, {"width", w}, {"height", h}};
      // Shown once there's something to show: what's on it first.
      s->after.push_back([self, b, focus = !at] {
        const auto s = self.lock();
        if (!s || s->gone) return;
        s->made = true;
        s->tell("shelf.new", Json{{"bounds", b}, {"title", s->t("File Shelf")}, {"focus", focus}, {"dark", s->env->h.dark()}});
        s->publish();
      });
      s->publish();
    };
    if (at) place(at->x, at->y);
    else env->h.pointer(place);
  }
  void close() {
    if (std::exchange(gone, true)) return;
    if (made) tell("shelf.gone", Json{{"_", 0}});
    items.clear(), held.clear(); // its files let go (they stay where they are)
    if (onClosed) onClosed();
  }
};

FileShelves::FileShelves(Loop &loop, Disk &disk, Hooks h) : env_(new Env{loop, disk, std::move(h)}) {}
FileShelves::~FileShelves() {
  for (const auto &s : std::exchange(open_, {})) s->close();
}

void FileShelves::show(const std::string &view, std::optional<At> at, const Paths &add) {
  if (!open_.empty() && !at) {
    const auto last = open_.back();
    if (!add.empty()) last->add(add);
    return last->show(view, {}, 0);
  }
  auto s = std::make_shared<Shelf>(env_, nullptr);
  open_.push_back(s);
  if (!add.empty()) s->add(add);
  s->show(view, at, open_.size() - 1);
}

void FileShelves::refresh() {
  for (const auto &s : open_) if (s->made) s->publish();
}

bool FileShelves::event(const Json &m) {
  if (!m["e"].is("shelf")) return false;
  const auto x = std::find_if(open_.begin(), open_.end(), [&](const auto &s) { return s->id == m["id"].i(); });
  if (x == open_.end()) return true;
  const auto s = *x;
  s->did(m);
  if (s->gone) open_.erase(std::remove(open_.begin(), open_.end(), s), open_.end());
  return true;
}

} // namespace td
