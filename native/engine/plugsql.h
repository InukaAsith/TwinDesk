// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A SQLite file another program keeps, read by a plugin (plugnode/sqlite.inc): with the SQLite the system itself has, so none is shipped.
// Windows: winsqlite3.dll. Only reads. For plugfiles.cpp alone.
#pragma once
#include "js.h"
#include "json.h"
#include <map>
#include <memory>
#include <mutex>
#include <string>
#ifdef _WIN32
#include "net.h"
#include <windows.h>
#else
#include <dlfcn.h>
#endif

namespace td::plug::sql {

struct Lib {
  int (*open)(const char *, void **, int, const char *) = nullptr;
  int (*close)(void *) = nullptr;
  const char *(*why)(void *) = nullptr;
  int (*wait)(void *, int) = nullptr;
  int (*prepare)(void *, const char *, int, void **, const char **) = nullptr;
  int (*step)(void *) = nullptr;
  int (*finalize)(void *) = nullptr;
  int (*count)(void *) = nullptr;
  const char *(*name)(void *, int) = nullptr;
  int (*type)(void *, int) = nullptr;
  long long (*whole)(void *, int) = nullptr;
  double (*real)(void *, int) = nullptr;
  const void *(*blob)(void *, int) = nullptr;
  const unsigned char *(*text)(void *, int) = nullptr;
  int (*bytes)(void *, int) = nullptr;
  int (*wants)(void *) = nullptr;
  int (*putReal)(void *, int, double) = nullptr;
  int (*putWhole)(void *, int, long long) = nullptr;
  int (*putText)(void *, int, const char *, int, void (*)(void *)) = nullptr;
  bool there = false;

  static const Lib &get() {
    static const Lib l = [] {
      Lib o;
#ifdef _WIN32
      const HMODULE h = LoadLibraryExW(L"winsqlite3.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
      const auto find = [h](const char *n) { return h ? reinterpret_cast<void *>(GetProcAddress(h, n)) : nullptr; };
#else
      void *h = nullptr;
      for (const char *n : {"libsqlite3.so.0", "/usr/lib/libsqlite3.dylib"}) if (!h) h = dlopen(n, RTLD_NOW | RTLD_LOCAL);
      const auto find = [h](const char *n) { return h ? dlsym(h, n) : nullptr; };
#endif
      o.there = true;
      const auto put = [&](auto &to, const char *n) {
        void *const f = find(n);
        to = reinterpret_cast<std::decay_t<decltype(to)>>(f);
        if (!f) o.there = false;
      };
      put(o.open, "sqlite3_open_v2"), put(o.close, "sqlite3_close_v2"), put(o.why, "sqlite3_errmsg"), put(o.wait, "sqlite3_busy_timeout"), put(o.prepare, "sqlite3_prepare_v2"), put(o.step, "sqlite3_step");
      put(o.finalize, "sqlite3_finalize"), put(o.count, "sqlite3_column_count"), put(o.name, "sqlite3_column_name"), put(o.type, "sqlite3_column_type"), put(o.whole, "sqlite3_column_int64"), put(o.real, "sqlite3_column_double");
      put(o.blob, "sqlite3_column_blob"), put(o.text, "sqlite3_column_text"), put(o.bytes, "sqlite3_column_bytes"), put(o.wants, "sqlite3_bind_parameter_count"), put(o.putReal, "sqlite3_bind_double"), put(o.putWhole, "sqlite3_bind_int64"), put(o.putText, "sqlite3_bind_text");
      return o;
    }();
    return l;
  }
};

struct Open {
  void *db = nullptr;
  ~Open() { if (db) Lib::get().close(db); }
};
struct Files { // a plugin's program ends with what it left open
  std::mutex lock;
  std::map<int, std::shared_ptr<Open>> all;
  int next = 0;
  static Files &here() { static Files f; return f; }
  std::shared_ptr<Open> of(int n) { const std::lock_guard<std::mutex> g(lock); const auto x = all.find(n); return x == all.end() ? nullptr : x->second; }
};

// Each gives why not, "" for done.
inline std::string open(const std::string &file, int &n) {
  const Lib &l = Lib::get();
  if (!l.there) return "SQLite isn’t on this computer";
  const auto o = std::make_shared<Open>();
  if (l.open(file.c_str(), &o->db, 1 /* read only */, nullptr)) return o->db ? l.why(o->db) : "unable to open database file";
  Files &f = Files::here();
  const std::lock_guard<std::mutex> g(f.lock);
  f.all[n = ++f.next] = o;
  return "";
}
inline void close(int n) { Files &f = Files::here(); const std::lock_guard<std::mutex> g(f.lock); f.all.erase(n); }
inline void wait(int n, int ms) { if (const auto o = Files::here().of(n)) Lib::get().wait(o->db, ms); }

// most: rows at most; 0: only whether it can be asked. A row is {name: value}; bytes are {$b: base64}.
inline std::string run(int n, const std::string &text, const Json &with, int most, Json &rows) {
  constexpr size_t kMost = 64u << 20;
  const Lib &l = Lib::get();
  const auto o = Files::here().of(n);
  if (!o) return "database is not open";
  void *s = nullptr;
  if (l.prepare(o->db, text.c_str(), int(text.size()), &s, nullptr)) return l.why(o->db);
  const std::unique_ptr<void, int (*)(void *)> own(s, l.finalize);
  rows = Json::List{};
  if (!s || !most) return "";
  if (int(with.list().size()) > l.wants(s)) return "column index out of range";
  int k = 0;
  for (const Json &v : with.list()) {
    const double d = v.num();
    if (k++; v.kind() == Json::Number) d == std::floor(d) && std::abs(d) < 9e15 ? l.putWhole(s, k, (long long)(d)) : l.putReal(s, k, d);
    else if (v.kind() == Json::String) l.putText(s, k, v.s().data(), int(v.s().size()), reinterpret_cast<void (*)(void *)>(-1)); // it keeps a copy
  }
  size_t size = 0;
  for (int r = 0; (r = l.step(s)) != 101 /* done */;) {
    if (r != 100) return l.why(o->db);
    Json row{std::initializer_list<std::pair<std::string, Json>>{}};
    for (int c = 0; c < l.count(s); c++) {
      Json v;
      const int t = l.type(s, c);
      if (t == 1) v = double(l.whole(s, c));
      else if (t == 2) v = l.real(s, c);
      else if (t == 3 || t == 4) {
        const char *const b = t == 3 ? reinterpret_cast<const char *>(l.text(s, c)) : static_cast<const char *>(l.blob(s, c));
        const std::string_view x(b ? b : "", b ? size_t(l.bytes(s, c)) : 0);
        if ((size += x.size()) > kMost) return "too much at once";
        v = t == 3 ? Json(js::utf8(std::string(x))) : Json{{"$b", js::base64(x)}};
      }
      row.set(l.name(s, c), std::move(v));
    }
    rows.push(std::move(row));
    if (int(rows.list().size()) >= most) break;
  }
  return "";
}

} // namespace td::plug::sql
