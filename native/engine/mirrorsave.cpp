// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "mirrorsave.h"
#include "disk.h"
#include "imgsize.h"
#include "js.h"
#include "jspath.h"
#include "places.h"
#include <cerrno>
#include <ctime>
#include <fstream>

namespace td {
namespace {

namespace fs = std::filesystem;
constexpr size_t kMost = 64 * 1024 * 1024; // of a picture, of a part

std::string stamp() {
  const time_t t = time(nullptr);
  tm l{};
#ifdef _WIN32
  localtime_s(&l, &t);
#else
  localtime_r(&t, &l);
#endif
  char b[80];
  snprintf(b, sizeof b, "%d-%02d-%02d %02d.%02d.%02d", l.tm_year + 1900, l.tm_mon + 1, l.tm_mday, l.tm_hour, l.tm_min, l.tm_sec);
  return b;
}
std::string unique(const std::string &dir, const std::string &base, const std::string &ext) {
  for (int i = 1;; i++) {
    const std::string p = places::join(dir, base + (i == 1 ? "" : " " + std::to_string(i)) + "." + ext);
    if (!jspath::exists(p)) return p;
  }
}
Json where(const std::string &file) { return Json{{"folder", places::base(places::dir(places::dir(file))) + " › TwinDesk"}}; }

// A new file in <base>/TwinDesk. What went wrong, as Node says it, or "".
std::string start(const std::string &base, const std::string &name, const std::string &ext, std::string &file, std::ofstream &out) {
  const std::string dir = places::join(base, "TwinDesk");
  if (const std::string e = places::folder(dir); !e.empty()) return e;
  file = unique(dir, name, ext);
  errno = 0;
  out.open(fs::u8path(file), std::ios::binary | std::ios::trunc);
  return out ? "" : fileError(errno ? errno : EIO, "open", file);
}
std::string add(std::ofstream &out, const std::string &b) {
  errno = 0;
  out.write(b.data(), std::streamsize(b.size()));
  return out.flush() ? "" : fileError(errno ? errno : EIO, "write");
}

} // namespace

struct MirrorSave::Rec {
  const std::string id;
  std::string file; // the rest is the disk's thread's
  std::ofstream out;
  uint64_t bytes = 0;
  bool open = false;
  // The end of it. What there's to say then, if there's something.
  std::function<void()> close(MirrorSave &m, const std::string &error) {
    if (!open) return nullptr;
    open = false;
    out.close();
    if (!bytes) {
      std::error_code e;
      fs::remove(fs::u8path(file), e);
      return nullptr;
    }
    return m.safe([&m, error, file = file] {
      error.empty() ? m.popup("Recording saved in {folder}", where(file)) : m.popup("Recording stopped: {error}", Json{{"error", error}});
      if (m.h_.reveal) m.h_.reveal(file);
    });
  }
};

MirrorSave::~MirrorSave() {
  while (!recs_.empty()) over(recs_.begin()->first);
}

void MirrorSave::shot(std::string png) {
  if (png.size() < 64 || png.size() > kMost) return;
  const auto size = imgsize::size(png);
  if (png.compare(0, 4, "\x89PNG") != 0 || !size || !size->w || !size->h) return;
  const auto b = std::make_shared<const std::string>(std::move(png));
  if (h_.copy) h_.copy(b);
  disk_.run([this, b, base = h_.pictures, name = h_.name() + " " + stamp()]() -> std::function<void()> {
    std::string file;
    std::ofstream out;
    std::string e = start(base, name, "png", file, out);
    if (e.empty()) e = td::add(out, *b);
    return safe([this, e, file] { e.empty() ? popup("Screenshot copied, and saved in {folder}", where(file)) : popup("Screenshot copied (not saved: {error})", Json{{"error", e}}); });
  });
}

void MirrorSave::begin(int window, const std::string &id, bool webm) {
  over(window);
  const auto r = recs_[window] = std::shared_ptr<Rec>(new Rec{id, {}, {}});
  disk_.run([this, r, base = h_.videos, name = h_.name() + " " + stamp(), webm]() -> std::function<void()> {
    const std::string e = start(base, name, webm ? "webm" : "mp4", r->file, r->out);
    r->open = e.empty();
    return safe([this, e] { e.empty() ? popup("Recording…") : popup("Couldn’t record: {error}", Json{{"error", e}}); });
  });
}
void MirrorSave::shot64(std::string png) {
  if (png.size() > kMost / 3 * 4 + 4) return;
  disk_.run([this, png = std::move(png)] {
    const auto b = std::make_shared<std::string>(js::unbase64(png));
    return safe([this, b] { shot(std::move(*b)); });
  });
}
void MirrorSave::part(int window, const std::string &id, std::string bytes) { add(window, id, std::move(bytes), false); }
void MirrorSave::add(int window, const std::string &id, std::string bytes, bool text) {
  const auto r = recs_.find(window);
  if (r == recs_.end() || r->second->id != id || bytes.size() > (text ? kMost / 3 * 4 + 4 : kMost)) return;
  disk_.run([this, r = r->second, text, b = std::move(bytes)]() -> std::function<void()> {
    if (!r->open) return nullptr;
    const std::string bytes = text ? js::unbase64(b) : std::string();
    const std::string &its = text ? bytes : b;
    const std::string e = td::add(r->out, its);
    if (!e.empty()) return r->close(*this, e);
    r->bytes += its.size();
    return nullptr;
  });
}
void MirrorSave::end(int window, const std::string &id) {
  if (const auto r = recs_.find(window); r != recs_.end() && r->second->id == id) over(window);
}
void MirrorSave::over(int window) {
  const auto x = recs_.find(window);
  if (x == recs_.end()) return;
  disk_.run([this, r = x->second] { return r->close(*this, ""); });
  recs_.erase(x);
}

} // namespace td
