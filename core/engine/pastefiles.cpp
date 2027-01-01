// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "pastefiles.h"
#include "crypto.h"
#include "js.h"
#include "places.h"
#include "drop.h"
#include <chrono>
#include <filesystem>

namespace td::pastefiles {

namespace {
namespace fs = std::filesystem;
constexpr int64_t kKeep = 24 * 3600 * 1000; // an app may read the files late
template <class T> void run(Disk &d, std::function<T()> job, std::function<void(T)> fn) {
  d.run([job = std::move(job), fn = std::move(fn)]() -> std::function<void()> {
    return [r = std::make_shared<T>(job()), fn] { fn(std::move(*r)); };
  });
}
} // namespace

void there(Disk &d, const FileClip::Paths &l, std::function<void(FileClip::Paths)> fn) {
  run<FileClip::Paths>(d, [l] {
    FileClip::Paths o;
    for (const std::string &p : l) if (places::absolute(p) && places::taken(p)) o.push_back(p);
    return o;
  }, std::move(fn));
}

void plan(Disk &d, const FileClip::Paths &l, std::function<void(FileClip::Plan)> fn) {
  run<FileClip::Plan>(d, [l] {
    const FileSender::Plan p = FileDrop::planOf(l);
    Json::List items, list, dirs;
    for (const auto &x : p.items) items.push_back(Json{{"name", x.name}, {"dir", x.dir}, {"size", x.size}});
    for (const auto &x : p.list) list.push_back(Json{{"rel", x.rel}, {"size", x.size}});
    for (const auto &x : p.dirs) dirs.push_back(x);
    FileClip::Plan o;
    o.files = double(list.size()), o.bytes = p.bytes;
    o.items = std::move(items), o.list = std::move(list), o.dirs = std::move(dirs);
    return o;
  }, std::move(fn));
}

void folder(Disk &d, std::function<void(std::string)> fn) {
  run<std::string>(d, []() -> std::string {
    std::error_code e;
    const fs::path root = fs::temp_directory_path(e) / "TwinDesk Paste";
    if (e) return "";
    const int64_t now = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    for (fs::directory_iterator x(root, e), end; !e && x != end; x.increment(e)) {
      std::error_code gone;
      const places::Stat s = places::look(x->path().u8string());
      if (s.there && now - s.mtime > kKeep) fs::remove_all(x->path(), gone);
    }
    const std::string dir = (root / ("paste-" + randomHex(4))).u8string();
    return places::folder(dir).empty() ? dir : "";
  }, std::move(fn));
}

void copyInto(Disk &d, const FileClip::Paths &l, const std::string &dir, std::function<void()> fn) {
  run<bool>(d, [l, dir] {
    for (const std::string &p : l) {
      std::error_code e;
      fs::copy(fs::u8path(p), fs::u8path(places::unique(dir, places::safeName(places::base(p)))), fs::copy_options::recursive, e);
    }
    return true;
  }, [fn = std::move(fn)](bool) { fn(); });
}

std::string words(const Json &m) {
  if (m.kind() != Json::Object) return js::str(m);
  const std::string &key = m["key"].s();
  std::string o;
  for (size_t at = 0; at < key.size();) {
    const size_t a = key.find('{', at), b = a == std::string::npos ? a : key.find('}', a);
    if (b == std::string::npos) return o + key.substr(at);
    const std::string name = key.substr(a + 1, b - a - 1);
    o += key.substr(at, a - at) + (m["vars"].has(name) ? words(m["vars"][name]) : key.substr(a, b - a + 1));
    at = b + 1;
  }
  return o;
}

} // namespace td::pastefiles
