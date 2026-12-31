// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "front.h"
#include "../ada/ada.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include "png.h"
#include "uri.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <filesystem>
#include <set>
#ifdef _WIN32
#include <windows.h>
#else
#include <dlfcn.h>
#include <pwd.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td::front {
using places::lower;
namespace {
namespace fs = std::filesystem;

std::string env(const char *k) {
#ifdef _WIN32
  std::wstring name(k, k + strlen(k)), v(32768, L'\0');
  v.resize(GetEnvironmentVariableW(name.c_str(), v.data(), DWORD(v.size())));
  return fs::path(v).u8string();
#else
  const char *v = getenv(k);
  return v ? v : "";
#endif
}
std::string home() {
#ifdef _WIN32
  return env("USERPROFILE");
#else
  if (const std::string h = env("HOME"); !h.empty()) return h;
  const passwd *p = getpwuid(getuid());
  return p && p->pw_dir ? p->pw_dir : "";
#endif
}
std::string or_(const std::string &a, const std::string &b) { return a.empty() ? b : a; }
std::string under(std::string dir, std::initializer_list<const char *> more) {
  for (const char *m : more) dir += kHere == Windows ? "\\" : "/", dir += m;
  return dir;
}
double mtime(const std::string &p, double *size = nullptr) { // 0: it isn't there
#ifdef _WIN32
  std::error_code e, x;
  const auto t = fs::last_write_time(fs::u8path(p), e);
  if (size) *size = e ? 0 : double(fs::file_size(fs::u8path(p), x));
  return e ? 0 : double(t.time_since_epoch().count()) / 1e4;
#else
  struct stat st;
  if (stat(p.c_str(), &st)) return 0;
  if (size) *size = double(st.st_size);
#ifdef __APPLE__
  const timespec &t = st.st_mtimespec;
#else
  const timespec &t = st.st_mtim;
#endif
  return double(t.tv_sec) * 1000 + double(t.tv_nsec) / 1e6;
#endif
}
struct Entry {
  std::string name;
  bool folder;
};
std::vector<Entry> ls(const std::string &dir) {
  std::vector<Entry> o;
  std::error_code e, x;
  for (fs::directory_iterator it(fs::u8path(dir), e), end; !e && it != end; it.increment(e)) o.push_back({it->path().filename().u8string(), fs::is_directory(it->symlink_status(x))});
  if (kHere != Windows) std::sort(o.begin(), o.end(), [](const Entry &a, const Entry &b) { return a.name < b.name; });
  return o;
}
Texts dirs(const std::string &p) {
  Texts o;
  for (const Entry &e : ls(p)) if (e.folder) o.push_back(places::join(p, e.name));
  return o;
}

std::string ascii(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
bool has(const std::string &s, const char *w) { return s.find(w) != std::string::npos; }
bool any(const std::string &s, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *w) { return has(s, w); }); }
bool same(const std::string &s, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *w) { return s == w; }); }
bool starts(const std::string &s, const std::string &w) { return !s.compare(0, w.size(), w); }
bool ends(const std::string &s, const std::string &e) { return s.size() >= e.size() && !s.compare(s.size() - e.size(), e.size(), e); }
bool alnum(char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
bool alpha(char c) { return alnum(c) && c > '9'; }
bool word(char c) { return alnum(c) || c == '_'; }
std::string text(const Json &v) { return js::truthy(v) ? js::str(v) : ""; } // String(v || '')
std::string swapped(std::string s, char from, char to) { return std::replace(s.begin(), s.end(), from, to), s; }
// Between lines, as ^ and $ with m see them.
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> o{""};
  for (const char c : s) if (c == '\n' || c == '\r') o.emplace_back(); else o.back() += c;
  return o;
}
std::string base(const std::string &p, System s) { return places::base(p, s == Windows); }
std::string stem(const std::string &p, const char *ext, System s) {
  const std::string b = base(p, s);
  return ends(b, ext) && b != ext ? b.substr(0, b.size() - strlen(ext)) : b;
}

// ---- the browsers ----

struct Browser {
  std::string family;
  bool single;
  int which;
};
std::optional<Browser> browserOf(const std::string &app) {
  const std::string a = ascii(app);
  if (any(a, {"firefox", "org.mozilla", "librewolf", "waterfox", "zen"}) || a == "navigator") return Browser{"firefox", false, 0};
  if (any(a, {"msedge", "microsoftedge", "microsoft-edge", "microsoft.edge", "edgemac"})) return Browser{"chromium", false, 1};
  if (has(a, "brave")) return Browser{"chromium", false, 2};
  if (has(a, "vivaldi")) return Browser{"chromium", false, 3};
  if (has(a, "opera")) return Browser{"chromium", true, 4};
  if (has(a, "thebrowser") || a == "arc") return Browser{"chromium", false, 5};
  if (has(a, "chromium")) return Browser{"chromium", false, 6};
  if (has(a, "chrome")) return Browser{"chromium", false, 7};
  return {};
}

// SQLite as the system has it: libsqlite3, or Windows' own winsqlite3.dll.
struct Sqlite {
  int (*open)(const char *, void **, int, const char *) = nullptr;
  int (*prepare)(void *, const char *, int, void **, const char **) = nullptr;
  int (*step)(void *) = nullptr;
  const unsigned char *(*column)(void *, int) = nullptr;
  int (*bytes)(void *, int) = nullptr;
  int (*finalize)(void *) = nullptr;
  int (*close)(void *) = nullptr;
  bool ok = false;
  Sqlite() {
#ifdef _WIN32
    const HMODULE m = LoadLibraryExW(L"winsqlite3.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    const auto get = [m](const char *n) { return m ? reinterpret_cast<void *>(GetProcAddress(m, n)) : nullptr; };
#else
#ifdef __APPLE__
    void *m = dlopen("/usr/lib/libsqlite3.dylib", RTLD_LAZY | RTLD_LOCAL);
#else
    void *m = dlopen("libsqlite3.so.0", RTLD_LAZY | RTLD_LOCAL);
#endif
    const auto get = [m](const char *n) { return m ? dlsym(m, n) : nullptr; };
#endif
    const auto to = [&](auto &fn, const char *n) { return (fn = reinterpret_cast<std::remove_reference_t<decltype(fn)>>(get(n))) != nullptr; };
    ok = to(open, "sqlite3_open_v2") && to(prepare, "sqlite3_prepare_v2") && to(step, "sqlite3_step") && to(column, "sqlite3_column_text") && to(bytes, "sqlite3_column_bytes") && to(finalize, "sqlite3_finalize") && to(close, "sqlite3_close");
  }
};
bool visited(const std::string &file, std::vector<Tab> &out) {
  static const Sqlite sql;
  if (!sql.ok) return false;
  void *db = nullptr, *q = nullptr;
  bool ok = !sql.open(file.c_str(), &db, 1, nullptr) && !sql.prepare(db, "SELECT url, title FROM urls ORDER BY last_visit_time DESC LIMIT 400", -1, &q, nullptr);
  while (ok) {
    const int r = sql.step(q);
    if (r != 100) { ok = r == 101; break; } // SQLITE_ROW, SQLITE_DONE
    const auto at = [&](int c) { const auto *t = sql.column(q, c); return t ? js::utf8({reinterpret_cast<const char *>(t), size_t(sql.bytes(q, c))}) : std::string(); };
    out.push_back({at(0), at(1)});
  }
  if (q) sql.finalize(q);
  if (db) sql.close(db);
  return ok;
}

const char *const kSizes[] = {"256x256", "128x128", "96x96", "64x64", "48x48"};
} // namespace

std::string family(const std::string &app) {
  const auto b = browserOf(app);
  return b ? b->family : "";
}
bool titleMatches(const std::string &window, const std::string &title) {
  const std::string w = js::trim(window), t = js::trim(title);
  static const std::array<const char *, 4> after = {" - ", " — ", " – ", " · "};
  return !w.empty() && !t.empty() && (w == t || std::any_of(after.begin(), after.end(), [&](const char *s) { return starts(w, t + s); }));
}

bool titleShows(const std::string &title, const std::string &name) {
  if (js::length(name) < 2) return false;
  // Where in the title: a small letter may be of another length.
  std::string hay;
  std::vector<size_t> at;
  size_t len;
  for (size_t k = 0; k < title.size(); k += len) js::letter(title, k, len), hay += lower(title.substr(k, len)), at.resize(hay.size(), k);
  at.push_back(title.size());
  const std::string needle = lower(name);
  static const std::string before = " *[(-—–•|/\\\"'“‘", after = " *])-—–•|:\"'”’";
  const auto in = [](const std::string &set, const std::string &c) { return has(set, c.c_str()); };
  for (size_t i = hay.find(needle); i != std::string::npos; i = hay.find(needle, i + 1)) {
    const size_t a = at[i], e = at[std::min(i + needle.size(), at.size() - 1)];
    size_t p = a;
    while (p > 0 && (uint8_t(title[--p]) & 0xc0) == 0x80) {}
    if (a && !in(before, title.substr(p, a - p))) continue;
    if (e == title.size() || (js::letter(title, e, len), in(after, title.substr(e, len)))) return true;
  }
  return false;
}

std::pair<std::string, std::string> splitTitle(const std::string &title) {
  std::string s;
  size_t len;
  for (size_t k = 0; k < title.size(); k += len) if (js::letter(title, k, len) != 0x200b) s += title.substr(k, len);
  s = js::trim(s);
  // The last dash, with space around it.
  size_t dash = std::string::npos, wide = 0;
  for (size_t k = 0; k < s.size(); k += len) if (const uint32_t c = js::letter(s, k, len); c == '-' || c == 0x2013 || c == 0x2014) dash = k, wide = len;
  if (dash == std::string::npos) return {s, ""};
  const std::string left = s.substr(0, dash), page = js::trim(left), right = s.substr(dash + wide), app = js::trim(right);
  const auto line = [&](const std::string &x) { return x.find_first_of("\n\r") != std::string::npos || has(x, "\u2028") || has(x, "\u2029"); };
  if (page.empty() || app.empty() || ends(left, page) || starts(right, app) || line(page)) return {s, ""};
  // Edge's profile goes too.
  size_t d = std::string::npos;
  for (size_t k = 0; k < page.size(); k += len) if (const uint32_t c = js::letter(page, k, len); c == '-' || c == 0x2013 || c == 0x2014) d = k, wide = len;
  if (d != std::string::npos) {
    const std::string l = page.substr(0, d), before = js::trim(l), r = page.substr(d + wide), who = ascii(js::trim(r));
    const bool profile = same(who, {"personal", "work", "school", "guest"}) || (who.size() > 8 && starts(who, "profile ") && who.find_first_not_of("0123456789", 8) == std::string::npos);
    if (profile && !ends(l, before) && !js::space(js::letter(page, page.size() - 1, len)) && ascii(r) != who) return {before, app};
  }
  return {page, app};
}

bool mozLz4(const std::string &f, std::string &out) {
  if (f.size() < 12 || f.compare(0, 8, std::string("mozLz40\0", 8))) return false;
  const auto at = [&](size_t k) { return k < f.size() ? size_t(uint8_t(f[k])) : 0; };
  const size_t size = at(8) | at(9) << 8 | at(10) << 16 | at(11) << 24;
  out.clear();
  for (size_t i = 12; i < f.size();) {
    const size_t token = at(i++);
    const auto more = [&](size_t n) {
      if (n == 15) for (size_t b = 255; b == 255 && i < f.size();) b = at(i++), n += b;
      return n;
    };
    const size_t lit = more(token >> 4);
    if (out.size() + lit > size || i + lit > f.size()) return false;
    out.append(f, i, lit), i += lit;
    if (i >= f.size()) break;
    const size_t off = at(i) | at(i + 1) << 8;
    i += 2;
    const size_t len = more(token & 15) + 4;
    if (!off || off > out.size() || out.size() + len > size) return false;
    for (size_t from = out.size() - off, n = 0; n < len; n++) out += out[from + n];
  }
  return true;
}

// ---- the file a title names ----

std::string clean(const std::string &title) {
  return js::squeeze(title, [](uint32_t c) { return c == 0x200b || c == 0x200e || c == 0x200f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c == 0xfeff ? 1 : 0; });
}
std::string fileUrlPath(const std::string &url, System system) {
  const std::string s = js::trim(url);
  if (system == Windows && s.size() > 2 && alpha(s[0]) && s[1] == ':' && (s[2] == '\\' || s[2] == '/')) return swapped(s, '/', '\\');
  if (ascii(s.substr(0, 5)) != "file:") return "";
  const auto u = ada::parse<ada::url_aggregator>(s);
  if (!u) return "";
  const std::string host(u->get_hostname()), p = uri::decode(std::string(u->get_pathname()));
  if (system == Windows) {
    if (p.empty() && u->get_pathname().size()) return "";
    if (!host.empty()) return "\\\\" + host + swapped(p, '/', '\\');
    return p.size() > 3 && p[0] == '/' && alpha(p[1]) && p[2] == ':' && p[3] == '/' ? swapped(p.substr(1), '/', '\\') : "";
  }
  return (!host.empty() && host != "localhost") || p[0] != '/' ? "" : p;
}

Texts titleNames(const std::string &title) {
  const std::string t = clean(title);
  Texts parts{""}, o;
  size_t len;
  for (size_t k = 0; k < t.size();) {
    if (t[k] == ' ' && k + 1 < t.size()) {
      const uint32_t c = js::letter(t, k + 1, len);
      if ((c == '-' || c == '|' || c == 0x2014 || c == 0x2013 || c == 0x2022 || c == 0xb7) && k + 1 + len < t.size() && t[k + 1 + len] == ' ') { parts.emplace_back(), k += len + 2; continue; }
    }
    parts.back() += t[k++];
  }
  for (std::string p : parts) {
    if (starts(p, "*")) p.erase(0, 1);
    else if (starts(p, "•")) p.erase(0, strlen("•"));
    p = js::trim(p);
    if (!p.empty() && p.back() == ']') { // [1920x1080] after it
      const size_t before = p.size() > 1 ? p.rfind(']', p.size() - 2) : std::string::npos, open = p.find('[', before == std::string::npos ? 0 : before);
      if (open != std::string::npos) p = js::trim(p.substr(0, open));
    }
    const size_t dot = p.rfind('.');
    if (dot == std::string::npos || p.size() - dot < 3 || p.size() - dot > 6 || !std::all_of(p.begin() + ptrdiff_t(dot) + 1, p.end(), alnum)) continue;
    const std::string name = p.substr(0, dot);
    if (const size_t n = js::length(name); n < 1 || n > 240 || name.find_first_of("\\/:*?\"<>|") != std::string::npos) continue;
    if (same(ascii(p.substr(dot + 1)), {"com", "org", "net", "io", "dev", "app"}) && std::all_of(name.begin(), name.end(), [](char c) { return word(c) || c == '-'; })) continue;
    o.push_back(p);
  }
  return o;
}
bool media(const std::string &name) {
  const size_t dot = name.rfind('.');
  return dot != std::string::npos && same(ascii(name.substr(dot + 1)), {"pdf", "jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "avif", "bmp", "tif", "tiff", "raw", "cr2", "cr3", "nef", "arw", "dng", "svg", "mp4", "m4v", "mkv", "webm", "mov", "avi", "wmv", "flv", "mpg", "mpeg", "ts", "m2ts", "3gp", "ogv", "mp3", "m4a", "aac", "flac", "wav", "ogg", "opus", "wma", "alac"});
}

Texts parseVlcIni(const std::string &ini, System system) {
  Texts o;
  std::string list;
  bool in = false;
  for (const std::string &l : lines(ini)) {
    if (!in) { in = starts(l, "[RecentsMRL]") && js::trim(l.substr(12)).empty(); continue; }
    if (starts(l, "[")) break;
    if (starts(l, "list=")) { list = l.substr(5); break; }
  }
  const auto add = [&](const std::string &raw) {
    const std::string v = js::trim(raw), p = fileUrlPath(v, system);
    if (!p.empty()) o.push_back(p);
    else if (system != Windows && starts(v, "/")) o.push_back(v);
  };
  for (size_t i = 0; i < list.size();) {
    size_t j = i, len;
    while (j < list.size() && js::space(js::letter(list, j, len))) j += len;
    if (j < list.size() && list[j] == '"') {
      std::string v;
      size_t k = j + 1;
      for (; k < list.size() && list[k] != '"'; k++) {
        if (list[k] == '\\' && ++k == list.size()) break;
        v += list[k];
      }
      if (k < list.size()) { add(v), i = k + 1; continue; }
    }
    if (j < list.size() && list[j] != ',') {
      const size_t e = std::min(list.find(',', j), list.size());
      add(list.substr(j, e - j)), i = e;
    } else i = std::max(i + 1, j);
  }
  return o;
}
bool isVlc(const std::string &app) {
  const std::string a = ascii(app);
  if (has(a, "videolan")) return true;
  for (const std::string e : {"vlc", "vlc.exe"}) if (ends(a, e) && (a.size() == e.size() || a[a.size() - e.size() - 1] == '/' || a[a.size() - e.size() - 1] == '\\')) return true;
  return false;
}

// ---- reading ----

Files::Files(System s) : system_(s), home_(home()) {
  local_ = or_(env("LOCALAPPDATA"), under(home_, {"AppData", "Local"})), roaming_ = or_(env("APPDATA"), under(home_, {"AppData", "Roaming"}));
  support_ = under(home_, {"Library", "Application Support"}), config_ = or_(env("XDG_CONFIG_HOME"), under(home_, {".config"}));
  data_ = or_(env("XDG_DATA_HOME"), under(home_, {".local", "share"}));
}
bool Files::there(const std::string &p) { return host::there(p) != 0; }
bool Files::isFile(const std::string &p) { return host::there(p) == 2; }

std::optional<Tab> Files::tab(const std::string &app, const std::string &window) {
  const auto b = browserOf(app);
  if (!b) return {};
  const auto at = [&](const std::string &d, std::initializer_list<const char *> more) { return under(d, more); };
  const std::string &w = local_, &r = roaming_, &m = support_, &c = config_, &h = home_;
  const Texts all[8][3] = { // Windows, the Mac, Linux
    {{at(r, {"Mozilla", "Firefox", "Profiles"}), at(r, {"librewolf", "Profiles"}), at(r, {"zen", "Profiles"})}, {at(m, {"Firefox", "Profiles"}), at(m, {"zen", "Profiles"})},
     {at(h, {".mozilla", "firefox"}), at(h, {"snap", "firefox", "common", ".mozilla", "firefox"}), at(h, {".var", "app", "org.mozilla.firefox", ".mozilla", "firefox"}), at(h, {".librewolf"})}},
    {{at(w, {"Microsoft", "Edge", "User Data"})}, {at(m, {"Microsoft Edge"})}, {at(c, {"microsoft-edge"})}},
    {{at(w, {"BraveSoftware", "Brave-Browser", "User Data"})}, {at(m, {"BraveSoftware", "Brave-Browser"})}, {at(c, {"BraveSoftware", "Brave-Browser"}), at(h, {".var", "app", "com.brave.Browser", "config", "BraveSoftware", "Brave-Browser"})}},
    {{at(w, {"Vivaldi", "User Data"})}, {at(m, {"Vivaldi"})}, {at(c, {"vivaldi"})}},
    {{at(r, {"Opera Software", "Opera Stable"})}, {at(m, {"com.operasoftware.Opera"})}, {at(c, {"opera"})}},
    {{}, {at(m, {"Arc", "User Data"})}, {}},
    {{at(w, {"Chromium", "User Data"})}, {at(m, {"Chromium"})}, {at(c, {"chromium"}), at(h, {"snap", "chromium", "common", "chromium"}), at(h, {".var", "app", "org.chromium.Chromium", "config", "chromium"})}},
    {{at(w, {"Google", "Chrome", "User Data"})}, {at(m, {"Google", "Chrome"})}, {at(c, {"google-chrome"}), at(h, {".var", "app", "com.google.Chrome", "config", "google-chrome"})}},
  };
  const Texts &roots = all[b->which][system_ == Windows ? 0 : system_ == Mac ? 1 : 2];
  const std::lock_guard<std::mutex> l(lock_);
  return b->family == "firefox" ? firefox(roots, window) : chromium(roots, b->single, window);
}

std::optional<Tab> Files::firefox(const Texts &roots, const std::string &window) {
  std::string file;
  double newest = 0;
  for (const std::string &r : roots) for (const std::string &p : dirs(r)) if (const std::string f = under(p, {"sessionstore-backups", "recovery.jsonlz4"}); mtime(f) > newest) newest = mtime(f), file = f;
  if (file.empty()) return {};
  if (session_ != file || sessionAt_ != newest) {
    std::string s;
    Json v;
    if (!mozLz4(places::read(file), s) || !Json::parse(js::utf8(s), v)) return {};
    session_ = file, sessionAt_ = newest, windows_ = Json{{"windows", v["windows"]}, {"selectedWindow", v["selectedWindow"]}};
  }
  if (windows_["windows"].kind() != Json::Array) return {};
  const auto nth = [](const Json &l, double n) -> const Json & { return l.at(size_t(std::max(0.0, n - 1))); };
  const auto or1 = [](const Json &v, double other) { return js::truthy(v) ? v.num() : other; };
  const auto current = [&](const Json &tab) -> const Json & { return nth(tab["entries"], or1(tab["index"], double(tab["entries"].list().size()))); };
  std::vector<const Json *> selected, every;
  for (const Json &w : windows_["windows"].list()) {
    selected.push_back(&current(nth(w["tabs"], or1(w["selected"], 1))));
    for (const Json &t : w["tabs"].list()) every.push_back(&current(t));
  }
  const Json *hit = nullptr;
  for (const auto *l : {&selected, &every}) for (const Json *e : *l) if (!hit && js::truthy(*e) && titleMatches(window, text((*e)["title"]))) hit = e;
  if (!hit && window.empty()) if (const size_t k = size_t(std::max(0.0, or1(windows_["selectedWindow"], 1) - 1)); k < selected.size()) hit = selected[k];
  if (!hit || !js::truthy((*hit)["url"])) return {};
  return Tab{js::str((*hit)["url"]), text((*hit)["title"])};
}

std::optional<Tab> Files::chromium(const Texts &roots, bool single, const std::string &window) {
  std::vector<Used> l;
  for (const std::string &r : roots) for (const std::string &p : single ? Texts{r} : dirs(r)) if (const std::string f = under(p, {"History"}); mtime(f) > 0) l.push_back({f, mtime(f)});
  std::stable_sort(l.begin(), l.end(), [](const Used &a, const Used &b) { return a.at > b.at; });
  for (auto h = histories_.begin(); h != histories_.end();) h = std::any_of(l.begin(), l.end(), [&](const Used &u) { return u.path == h->first; }) ? std::next(h) : histories_.erase(h);
  for (const Used &u : l) {
    const Rows *r = nullptr;
    if (!rows(u.path, u.at, r)) return {};
    for (const Tab &t : r->rows) if (titleMatches(window, t.title)) return t;
  }
  return {};
}
bool Files::rows(const std::string &file, double at, const Rows *&out) { // the browser keeps it locked: a copy is read
  Rows r{at, 0, 0, {}};
  r.walAt = mtime(file + "-wal", &r.walSize); // what's new is there first
  if (const auto had = histories_.find(file); had != histories_.end() && had->second.at == at && had->second.walAt == r.walAt && had->second.walSize == r.walSize) return out = &had->second, true;
  std::error_code e;
#ifdef _WIN32
  const auto pid = GetCurrentProcessId();
#else
  const auto pid = getpid();
#endif
  const std::string tmp = (fs::temp_directory_path(e) / ("twindesk-history-" + std::to_string(pid))).u8string();
  const auto gone = [&](const char *x) { std::error_code no; fs::remove(fs::u8path(tmp + x), no); };
  const auto copied = [&](const char *x) { return fs::copy_file(fs::u8path(file + x), fs::u8path(tmp + x), fs::copy_options::overwrite_existing, e) && !e; };
  bool ok = copied("");
  if (ok) {
    for (const char *x : {"-wal", "-journal"}) if (!copied(x)) gone(x);
    ok = visited(tmp, r.rows);
  }
  for (const char *x : {"", "-wal", "-journal", "-shm"}) gone(x);
  if (ok) out = &(histories_[file] = std::move(r));
  return ok;
}

std::string Files::named(const std::string &title, const Texts &files) {
  const std::string t = clean(title);
  for (const std::string &f : files) {
    const std::string name = base(f, system_);
    const size_t dot = name.rfind('.');
    if (dot == std::string::npos || dot + 1 == name.size()) continue;
    const std::string s = name.substr(0, dot);
    if ((titleShows(t, name) || (js::length(s) >= 3 && titleShows(t, s))) && isFile(f)) return f;
  }
  return "";
}
const Texts &Files::namesIn(const std::string &dir) {
  static const Texts none;
  const double at = mtime(dir);
  if (!at) return none;
  if (const auto had = listing_.find(dir); had != listing_.end() && had->second.at == at) return had->second.names;
  Names n{at, {}};
  for (Entry &e : ls(dir)) if (n.names.size() < 5000) n.names.push_back(std::move(e.name));
  if (listing_.size() > 64) listing_.clear();
  return (listing_[dir] = std::move(n)).names;
}
std::string Files::inFolders(const std::string &title, const Texts &l) {
  const std::lock_guard<std::mutex> k(lock_);
  return folders(title, l);
}
std::string Files::folders(const std::string &title, const Texts &l) {
  std::set<std::string> want, seen;
  for (const std::string &n : titleNames(title)) want.insert(lower(n));
  if (want.empty()) return "";
  for (const std::string &d : l) {
    if (d.empty() || !seen.insert(d).second) continue;
    if (seen.size() > 24) break;
    for (const std::string &n : namesIn(d)) if (want.count(lower(n))) {
      if (const std::string p = places::join(d, n); isFile(p)) return p;
      break;
    }
  }
  return "";
}

Texts Files::vlc() {
  const std::lock_guard<std::mutex> l(lock_);
  if (system_ == Mac) return {};
  const std::string f = under(system_ == Windows ? roaming_ : config_, {"vlc", "vlc-qt-interface.ini"});
  const double at = mtime(f);
  if (!at) return {};
  if (vlcFile_ != f || vlcAt_ != at) vlc_ = parseVlcIni(js::utf8(places::read(f)), system_), vlcFile_ = f, vlcAt_ = at;
  return vlc_;
}
std::string Files::player(const std::string &app, const std::string &title) {
  if (!isVlc(app) || same(ascii(clean(title)), {"vlc media player", "vlc"})) return ""; // nothing playing
  const Texts l = vlc();
  if (l.empty()) return "";
  if (const std::string f = named(title, l); !f.empty()) return f;
  Texts d;
  for (const std::string &p : l) d.push_back(places::dir(p, system_ == Windows));
  if (const std::string f = inFolders(title, d); !f.empty()) return f;
  return isFile(l[0]) ? l[0] : "";
}

std::vector<Files::Used> Files::recent() {
  const std::string f = under(data_, {"recently-used.xbel"});
  const double at = mtime(f);
  if (!at) return {};
  if (at == recentAt_) return recent_;
  const std::string xml = js::utf8(places::read(f));
  std::vector<Used> l;
  const auto attribute = [](const std::string &s, std::initializer_list<const char *> names) { // the first of them that says something
    size_t best = std::string::npos;
    std::string v;
    for (const std::string n : names) for (size_t a = s.find(n + "=\""); a != std::string::npos; a = s.find(n + "=\"", a + 1)) {
      const size_t from = a + n.size() + 2, e = s.find('"', from);
      if (e == std::string::npos) break;
      if ((a && word(s[a - 1])) || e == from) continue;
      if (a < best) best = a, v = s.substr(from, e - from);
      break;
    }
    return v;
  };
  for (size_t a = xml.find("<bookmark"); a != std::string::npos; a = xml.find("<bookmark", a + 1)) {
    const size_t from = a + 9, e = xml.find('>', from);
    if (e == std::string::npos) break;
    if (word(xml[from])) continue;
    const std::string tag = xml.substr(from, e - from);
    std::string href = attribute(tag, {"href"});
    if (!starts(href, "file://")) continue;
    for (size_t k = 0; (k = href.find("&amp;", k)) != std::string::npos; k++) href.replace(k, 5, "&");
    const auto u = ada::parse<ada::url_aggregator>(href);
    const std::string p = u ? uri::decode(std::string(u->get_pathname())) : "";
    if (!p.empty()) l.push_back({p, double(js::when(attribute(tag, {"modified", "visited"})))});
  }
  std::stable_sort(l.begin(), l.end(), [](const Used &x, const Used &y) { return x.at > y.at; });
  if (l.size() > 80) l.resize(80);
  recentAt_ = at;
  return recent_ = l;
}
std::vector<Files::Used> Files::kde() {
  const std::string d = under(data_, {"RecentDocuments"});
  const double at = mtime(d);
  if (!at) return {};
  if (at == kdeAt_) return kde_;
  std::vector<Used> l;
  for (const Entry &e : ls(d)) {
    if (!ends(e.name, ".desktop")) continue;
    const std::string f = places::join(d, e.name);
    for (const std::string &x : lines(js::utf8(places::read(f)))) {
      const size_t k = starts(x, "URL=") ? 4 : starts(x, "URL[$e]=") ? 8 : 0;
      if (!k || x.size() == k) continue;
      if (const std::string p = fileUrlPath(js::trim(x.substr(k)), Linux); !p.empty()) l.push_back({p, mtime(f)});
      break;
    }
  }
  std::stable_sort(l.begin(), l.end(), [](const Used &x, const Used &y) { return x.at > y.at; });
  if (l.size() > 80) l.resize(80);
  kdeAt_ = at;
  return kde_ = l;
}
std::string Files::document(const std::string &title, const std::string &app) {
  const std::string t = clean(title);
  Texts l, d;
  {
    const std::lock_guard<std::mutex> k(lock_);
    std::vector<Used> all = recent(), more = kde();
    all.insert(all.end(), more.begin(), more.end());
    std::stable_sort(all.begin(), all.end(), [](const Used &x, const Used &y) { return x.at > y.at; });
    for (const Used &u : all) l.push_back(u.path);
  }
  if (const std::string f = named(t, l); !f.empty()) return f;
  if (const std::string f = player(app, t); !f.empty()) return f;
  for (size_t k = 0; k < l.size() && k < 16; k++) d.push_back(places::dir(l[k], false));
  return inFolders(t, d);
}

// Its desktop entry's Icon, a PNG of the icon theme.
std::string Files::icon(const std::string &app) {
  const std::string want = lower(app), mine = under(home_, {".local", "share"});
  if (want.empty()) return "";
  std::string icon;
  const auto value = [](const std::vector<std::string> &l, const std::string &k) { // the first with something in it
    for (const std::string &x : l) if (starts(x, k) && x.size() > k.size()) return js::trim(x.substr(k.size()));
    return std::string();
  };
  for (const std::string &d : {mine + "/applications", std::string("/usr/share/applications"), std::string("/usr/local/share/applications"), std::string("/var/lib/flatpak/exports/share/applications"), mine + "/flatpak/exports/share/applications", std::string("/var/lib/snapd/desktop/applications")}) {
    for (const Entry &e : ls(d)) {
      if (!ends(e.name, ".desktop")) continue;
      const std::string b = lower(e.name.substr(0, e.name.size() - 8));
      const auto l = lines(js::utf8(places::read(d + "/" + e.name)));
      if (b != want && !ends(b, "." + want) && lower(value(l, "StartupWMClass=")) != want) continue;
      if (!(icon = value(l, "Icon=")).empty()) break;
    }
    if (!icon.empty()) break;
  }
  if (icon.empty()) return "";
  if (icon[0] == '/') return ends(ascii(icon), ".png") && there(icon) ? icon : "";
  for (const std::string &root : {mine + "/icons", std::string("/usr/share/icons"), std::string("/var/lib/flatpak/exports/share/icons"), mine + "/flatpak/exports/share/icons"})
    for (const char *size : kSizes) if (const std::string p = root + "/hicolor/" + size + "/apps/" + icon + ".png"; there(p)) return p;
  const std::string p = "/usr/share/pixmaps/" + icon + ".png";
  return there(p) ? p : "";
}

// ---- what's in front ----

namespace {
bool linuxBrowser(const std::string &a) { return any(ascii(a), {"firefox", "navigator", "librewolf", "waterfox", "chrom", "brave", "vivaldi", "opera", "msedge", "microsoft-edge", "zen"}); }
bool macBrowser(const std::string &a) { return any(ascii(a), {"firefox", "librewolf", "zen"}); }
Json web(const std::string &url, const std::string &title, const std::string &app, const std::string &name) { return Json{{"kind", "web"}, {"url", url}, {"title", title}, {"app", app}, {"appName", name}}; }
Json doc(const std::string &p, const std::string &app, const std::string &name, System s) { return Json{{"kind", "doc"}, {"path", p}, {"title", base(p, s)}, {"app", app}, {"appName", name}}; }
Json itself(const std::string &title, const std::string &app, const std::string &name) { return Json{{"kind", "app"}, {"title", or_(title, name)}, {"app", app}, {"appName", name}}; }

// linux/activity.js' script, except: nothing in front is {} (Child hands on objects).
const char *const kBus = R"PY(
import json, re, sys
try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
except Exception:
    Atspi = None
HOST = re.compile(r'^([\w-]+\.)+[a-z]{2,}(:\d+)?([/?#]|$)|^localhost(:\d+)?([/?#]|$)', re.I)
BROWSER = re.compile(sys.argv[1], re.I)
def norm(v):
    v = (v or '').strip()
    if v.lower().startswith('file://'):
        return v
    if not v or ' ' in v:
        return ''
    if re.match(r'^https?://', v, re.I):
        return v
    return 'https://' + v if HOST.match(v) else ''
def active():
    d = Atspi.get_desktop(0)
    for i in range(d.get_child_count()):
        a = d.get_child_at_index(i)
        if not a:
            continue
        for j in range(a.get_child_count()):
            w = a.get_child_at_index(j)
            if w and w.get_state_set().contains(Atspi.StateType.ACTIVE):
                return a, w
    return None, None
def text(o):
    try:
        return Atspi.Text.get_text(o, 0, Atspi.Text.get_character_count(o)) or ''
    except Exception:
        return ''
def address(w):
    q = [(w, 0)]
    seen = 0
    while q and seen < 600:
        o, depth = q.pop(0)
        seen += 1
        try:
            role = o.get_role()
        except Exception:
            continue
        if role in (Atspi.Role.DOCUMENT_WEB, Atspi.Role.DOCUMENT_FRAME):
            continue
        if role == Atspi.Role.ENTRY:
            if not o.get_state_set().contains(Atspi.StateType.FOCUSED):
                u = norm(text(o))
                if u:
                    return u
            continue
        if depth >= 14:
            continue
        try:
            n = o.get_child_count()
        except Exception:
            continue
        for k in range(min(n, 200)):
            c = o.get_child_at_index(k)
            if c:
                q.append((c, depth + 1))
    return ''
for line in sys.stdin:
    out = None
    try:
        if Atspi:
            a, w = active()
            if w:
                out = {'app': a.get_name() or '', 'title': w.get_name() or ''}
                if BROWSER.search(out['app']):
                    out['url'] = address(w)
    except Exception:
        out = None
    sys.stdout.write(json.dumps(out or {}) + '\n')
    sys.stdout.flush()
)PY";
const char *const kBusBrowsers = "firefox|navigator|librewolf|waterfox|chrom|brave|vivaldi|opera|msedge|microsoft-edge|zen";

const char *const kFront = R"JS(
ObjC.import('AppKit');
function run(argv) {
  const docs = argv[0] === '1';
  const chromiums = ["com.google.Chrome","com.google.Chrome.beta","com.microsoft.edgemac","com.brave.Browser","com.vivaldi.Vivaldi","com.operasoftware.Opera","company.thebrowser.Browser","org.chromium.Chromium"];
  const fa = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (!fa || fa.isNil()) return 'null';
  const id = ObjC.unwrap(fa.bundleIdentifier) || '';
  const out = { id: id, name: ObjC.unwrap(fa.localizedName) || '', pid: fa.processIdentifier, path: fa.bundleURL.isNil() ? '' : ObjC.unwrap(fa.bundleURL.path) || '' };
  if (/^(com\.apple\.(finder|dock|loginwindow|systemuiserver|controlcenter|notificationcenterui|Spotlight|systempreferences)|org\.macshare\.|com\.twindesk\.|com\.github\.Electron)/.test(id)) { out.skip = true; return JSON.stringify(out); }
  try {
    if (/^com\.apple\.Safari/.test(id)) {
      const t = Application(id).windows[0].currentTab;
      out.url = t.url(); out.title = t.name(); out.browser = true;
    } else if (chromiums.indexOf(id) >= 0) {
      const t = Application(id).windows[0].activeTab;
      out.url = t.url(); out.title = t.title(); out.browser = true;
    }
  } catch (e) { out.err = String(e); out.browser = true; }
  if (!out.url && (docs || /firefox|librewolf|zen/i.test(id))) {
    try {
      const p = Application('System Events').processes.whose({ unixId: out.pid })[0];
      const w = p.windows[0];
      out.title = out.title || w.name();
      if (docs) { try { out.doc = w.attributes.byName('AXDocument').value(); } catch (e) {} }
    } catch (e) { out.serr = String(e); }
  }
  return JSON.stringify(out);
})JS";
const char *const kIcon = R"JS(
ObjC.import('AppKit');
function run(argv) {
  let file = argv[0];
  if (file.charAt(0) !== '/') { // a bundle id (an app on ReZume's lists, from before a restart)
    const u = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(file);
    if (!u || u.isNil()) return '';
    file = ObjC.unwrap(u.path);
  }
  const img = $.NSWorkspace.sharedWorkspace.iconForFile(file);
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 64, 64, 8, 4, true, false, 'NSDeviceRGBColorSpace', 0, 0);
  $.NSGraphicsContext.saveGraphicsState;
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  img.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, 64, 64), $.NSMakeRect(0, 0, 0, 0), 2, 1); // the whole image, source-over
  $.NSGraphicsContext.restoreGraphicsState;
  return rep.representationUsingTypeProperties(4, $({})).base64EncodedStringWithOptions(0).js; // PNG
})JS";

bool refused(const Json &e) { // Automation was, for that app
  const std::string s = ascii(text(e));
  return any(s, {"-1743", "not authorized", "not authorised", "not allowed assistive"});
}
} // namespace

Front::Front(Loop &loop, Disk &disk, Hooks hooks, System s) : loop_(loop), disk_(disk), on_(std::move(hooks)), system_(s), files_(std::make_shared<Files>(s)), tools_(loop) {}
Front::~Front() { stop(); }

template <class T> void Front::read(std::function<T()> job, std::function<void(const T &)> then) {
  disk_.run([job = std::move(job), then = std::move(then), a = std::weak_ptr<char>(alive_)]() -> std::function<void()> {
    return [v = job(), then, a] { if (!a.expired()) then(v); };
  });
}

void Front::detect(Done done) {
  if (system_ == Linux) linux_(std::move(done));
  else if (system_ == Mac) mac(std::move(done));
  else windows(std::move(done));
}

void Front::linux_(Done done) {
  const auto go = [this, done](const std::string &app, const std::string &title, const std::string &url) {
    const std::string a = ascii(app);
    if (app.empty() || any(a, {"twindesk", "macshare", "electron"}) || same(a, {"gnome-shell", "plasmashell", "xfdesktop", "xfce4-panel", "nautilus-desktop", "desktop_window", "gjs"})) return done(Json());
    read<Json>([f = files_, app, title, url]() -> Json {
      const auto [page, name] = splitTitle(title);
      const std::string appName = or_(name, app);
      if (linuxBrowser(app)) {
        std::string u = url;
        if (u.empty()) if (const auto t = f->tab(app, title)) u = t->url;
        if (const std::string local = fileUrlPath(u, Linux); !local.empty()) return Files::there(local) ? doc(local, app, appName, Linux) : Json(); // a PDF in the browser
        return u.empty() ? Json() : web(u, page, app, appName); // its link only
      }
      const std::string d = f->document(title, app);
      return d.empty() ? itself(title, app, appName) : doc(d, app, appName, Linux);
    }, done);
  };
  if (!on_.request) return busAsk([done, go](const Json &r) {
    if (!r.has("app")) return done(Json());
    go(text(r["app"]), text(r["title"]), text(r["url"]));
  });
  on_.request("activeWindow", Json(std::initializer_list<std::pair<std::string, Json>>{}), 0, [this, done, go, a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &w) {
    if (a.expired()) return;
    if (!why.empty() || !js::truthy(w["wid"]) || js::truthy(w["desktop"])) return done(Json());
    const std::string app = or_(or_(text(w["cls"]), text(w["inst"])), text(w["app"])), title = text(w["title"]);
    if (!linuxBrowser(app)) return go(app, title, "");
    busAsk([go, app, title](const Json &r) { // the same window's
      go(app, title, !js::truthy(r["title"]) || js::str(r["title"]) == title ? text(r["url"]) : "");
    });
  });
}

// One line asked, one answered. Started the first time.
void Front::busAsk(std::function<void(const Json &)> done) {
  if (!dead_ && !bus_ && !host::which("python3")) dead_ = true;
  if (dead_) return done(Json());
  if (!bus_) bus_ = std::make_unique<Child>(loop_, Texts{"/usr/bin/env", "python3", "-u", "-c", kBus, kBusBrowsers}, [this](const Json &m) {
    if (waiting_.empty()) return;
    const auto w = waiting_.front();
    waiting_.erase(waiting_.begin());
    loop_.cancel(w->timer);
    w->fn(m);
  }, [this] { busOver(); }, 1024 * 1024);
  const auto w = std::make_shared<Asked>();
  w->fn = std::move(done);
  w->timer = loop_.after(4000, [this, w] {
    waiting_.erase(std::remove(waiting_.begin(), waiting_.end(), w), waiting_.end());
    w->fn(Json());
  });
  waiting_.push_back(w);
  bus_->say(Json(std::initializer_list<std::pair<std::string, Json>>{}));
}
void Front::busOver() {
  bus_.reset();
  for (const auto &w : std::exchange(waiting_, {})) loop_.cancel(w->timer), w->fn(Json());
}
void Front::stop() {
  bus_.reset();
  for (const auto &w : std::exchange(waiting_, {})) loop_.cancel(w->timer);
}

void Front::mac(Done done) {
  tools_.run({on_.tools + "osascript", "-l", "JavaScript", "-e", kFront, on_.docs() ? "1" : "0"}, 5000, [this, done](const std::string &why, const std::string &out) {
    Json r;
    if (!why.empty() || !Json::parse(js::trim(out), r) || js::truthy(r["skip"]) || !js::truthy(r["id"])) return done(Json());
    const std::string app = js::str(r["id"]), name = text(r["name"]), title = text(r["title"]);
    if (js::truthy(r["path"])) paths_[app] = js::str(r["path"]);
    if (js::truthy(r["browser"]) || macBrowser(app)) {
      if (refused(r["err"])) return done(Json{{"why", "Let TwinDesk control " + name + " to offer its tabs: System Settings › Privacy & Security › Automation › TwinDesk"}});
      return read<Json>([f = files_, app, name, title, url = text(r["url"])]() -> Json {
        std::string u = url;
        if (u.empty()) if (const auto t = f->tab(app, title)) u = t->url;
        if (const std::string local = fileUrlPath(u, Mac); !local.empty()) return Files::there(local) ? doc(local, app, name, Mac) : Json();
        return u.empty() ? Json() : web(u, or_(or_(splitTitle(title).first, title), u), app, name);
      }, done);
    }
    if (refused(r["serr"])) return done(Json{{"why", "Let TwinDesk control System Events to offer documents: System Settings › Privacy & Security › Automation › TwinDesk"}});
    if (r["doc"].kind() == Json::String && starts(r["doc"].s(), "file://")) {
      const auto u = ada::parse<ada::url_aggregator>(r["doc"].s());
      if (const std::string p = u ? uri::decode(std::string(u->get_pathname())) : ""; !p.empty()) return done(doc(p, app, name, Mac));
    }
    const Json plain = itself(title, app, name);
    if (!on_.docs() || title.empty()) return done(plain);
    // By its name: Spotlight finds it. The last title it was asked about is kept.
    const std::string t = clean(title), key = app + "\n" + t;
    const auto said = [done, plain, app, name](const std::string &f) { done(f.empty() ? plain : doc(f, app, name, Mac)); };
    if (namedKey_ == key) return said(!namedFile_.empty() && Files::there(namedFile_) ? namedFile_ : "");
    Texts names;
    for (const std::string &n : titleNames(t)) if (media(n)) names.push_back(n);
    spotlight(std::move(names), 0, [this, key, said](const std::string &f) { namedKey_ = key, namedFile_ = f, said(f); });
  });
}
void Front::spotlight(Texts names, size_t k, std::function<void(const std::string &)> done) {
  if (k >= names.size()) return done("");
  const std::string n = names[k];
  find(n, [this, names = std::move(names), k, done](const std::string &f) { f.empty() ? spotlight(names, k + 1, done) : done(f); });
}
void Front::find(const std::string &name, std::function<void(const std::string &)> done) { // several: the one used last, then changed last
  std::string q;
  for (const char c : name) q += c == '"' || c == '\\' || c == '*' ? std::string("\\") + c : std::string(1, c);
  tools_.run({on_.tools + "mdfind", "kMDItemFSName == \"" + q + "\"c"}, 3000, [this, done](const std::string &why, const std::string &out) {
    Texts hits;
    if (why.empty()) for (size_t at = 0; at < out.size() && hits.size() < 20;) {
      const size_t e = std::min(out.find('\n', at), out.size());
      if (out[at] == '/') hits.push_back(out.substr(at, e - at));
      at = e + 1;
    }
    if (hits.size() <= 1) return done(hits.empty() ? "" : hits[0]);
    Texts ask{on_.tools + "mdls", "-raw", "-name", "kMDItemLastUsedDate"};
    ask.insert(ask.end(), hits.begin(), hits.end());
    tools_.run(ask, 3000, [this, done, hits](const std::string &why, const std::string &out) {
      Texts used{""};
      for (const char c : why.empty() ? out : "") c ? used.back() += c : used.emplace_back();
      read<std::string>([hits, used] {
        std::string best;
        double u = -1, m = 0;
        for (size_t k = 0; k < hits.size(); k++) {
          std::string d = k < used.size() ? used[k] : ""; // 2026-01-02 03:04:05 +0000
          if (d.size() == 25 && ends(d, " +0000")) d = d.substr(0, 19) + "Z", d[10] = 'T';
          const double at = double(js::when(d)), changed = mtime(hits[k]);
          if (changed && (at > u || (at == u && changed > m))) best = hits[k], u = at, m = changed;
        }
        return best;
      }, done);
    });
  });
}

void Front::windows(Done done) {
  on_.request("frontActivity", Json(std::initializer_list<std::pair<std::string, Json>>{}), 4000, [this, done, a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &r) {
    if (a.expired()) return;
    const std::string exe = why.empty() ? r["exe"].s() : "";
    const std::string small = ascii(exe), last = small.substr(small.rfind('\\') + 1);
    if (exe.empty() || lower(exe) == lower(on_.self) || (last.size() < small.size() && same(last, {"explorer.exe", "searchhost.exe", "searchapp.exe", "shellexperiencehost.exe", "startmenuexperiencehost.exe", "lockapp.exe", "textinputhost.exe", "applicationframehost.exe", "systemsettings.exe", "taskmgr.exe"}))) return done(Json());
    read<Json>([f = files_, exe, r]() -> Json {
      static const std::map<std::string, std::string> names = {{"chrome", "Google Chrome"}, {"msedge", "Microsoft Edge"}, {"firefox", "Firefox"}, {"brave", "Brave"}, {"vivaldi", "Vivaldi"}, {"opera", "Opera"}, {"chromium", "Chromium"}};
      const std::string b = lower(stem(exe, ".exe", Windows)), title = clean(text(r["title"]));
      const auto [page, said] = splitTitle(title);
      const auto n = names.find(b);
      const std::string name = n != names.end() ? n->second : or_(said, stem(exe, ".exe", Windows));
      std::string file = text(r["file"]);
      if (js::truthy(r["browser"])) {
        if (!file.empty()) return doc(file, exe, name, Windows); // a PDF
        std::string u = text(r["url"]);
        if (u.empty()) if (const auto t = f->tab(b, title)) u = t->url;
        if (const std::string local = fileUrlPath(u, Windows); !local.empty()) return Files::there(local) ? doc(local, exe, name, Windows) : Json();
        return u.empty() ? Json() : web(u, page, exe, name);
      }
      if (file.empty()) file = f->player(exe, title);
      if (file.empty()) {
        Texts d;
        for (const Json &x : r["dirs"].list()) if (x.kind() == Json::String) d.push_back(x.s());
        file = f->inFolders(title, d);
      }
      return file.empty() ? itself(title, exe, name) : doc(file, exe, name, Windows);
    }, done);
  });
}

void Front::appIcon(const std::string &app, std::function<void(const std::string &)> done) {
  if (system_ == Windows) return on_.request("icons", Json{{"size", 32}, {"paths", Json::List{app}}}, 10000, [done, a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &r) {
    if (!a.expired()) done(why.empty() ? r["icons"].at(0).s() : "");
  });
  if (system_ == Mac) {
    const auto p = paths_.find(app);
    const std::string of = p != paths_.end() ? p->second : app;
    if (p == paths_.end() && (app.empty() || app.size() > 200 || !std::all_of(app.begin(), app.end(), [](char c) { return alnum(c) || c == '.' || c == '-'; }))) return done("");
    return tools_.run({on_.tools + "osascript", "-l", "JavaScript", "-e", kIcon, of}, 5000, [done](const std::string &why, const std::string &out) {
      const std::string b = why.empty() ? js::trim(out) : "";
      done(b.size() >= 100 && std::all_of(b.begin(), b.end(), [](char c) { return alnum(c) || c == '+' || c == '/' || c == '='; }) ? "data:image/png;base64," + b : "");
    });
  }
#ifdef __linux__
  read<std::string>([f = files_, app]() -> std::string {
    const std::string file = f->icon(app);
    const auto pic = file.empty() ? nullptr : png::open(places::read(file));
    return pic ? "data:image/png;base64," + js::base64(png::write(*png::sized(*pic, 64, 64))) : "";
  }, done);
#else
  done("");
#endif
}

} // namespace td::front
