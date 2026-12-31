// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "androidfull.h"
#include "js.h"
#include "jspath.h"
#include "places.h"
#include <algorithm>
#ifdef _WIN32
#include <process.h>
#else
#include <unistd.h>
#endif

namespace td {
namespace {

namespace fs = std::filesystem;
bool ends(const std::string &s, const std::string &with) { return s.size() >= with.size() && !s.compare(s.size() - with.size(), with.size(), with); }
int pid() {
#ifdef _WIN32
  return _getpid();
#else
  return int(getpid());
#endif
}

std::string local(const AndroidFull::Where &at) { // a copy that's here
  if (jspath::exists(at.vendor)) return at.vendor;
  std::string last;
  if (!at.dist.empty())
    for (const std::string &n : places::names(at.dist)) if (ends(n, "-full.apk") && (last.empty() || js::before(last, n))) last = n;
  return last.empty() ? "" : places::join(at.dist, last);
}
// Older versions' copies go: one at a time. A .part another process may still be writing is left alone; only a very old one goes.
void clean(const std::string &dir, const std::string &keep) {
  std::error_code e;
  for (const std::string &n : places::names(dir)) {
    const std::string p = places::join(dir, n);
    const size_t x = n.find("-full.apk");
    if (n != keep && ends(n, "-full.apk")) fs::remove(fs::u8path(p), e);
    else if (x != n.npos && ends(n, ".part") && x + 9 + 5 <= n.size()) {
      const auto t = fs::last_write_time(fs::u8path(p), e);
      if (!e && fs::file_time_type::clock::now() - t > std::chrono::hours(1)) fs::remove(fs::u8path(p), e);
    }
  }
}
std::string digest(const Json &asset) { // "sha256:…"; "": they didn't say
  std::string s = asset["digest"].s();
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s.size() == 71 && s.rfind("sha256:", 0) == 0 && s.find_first_not_of("0123456789abcdef", 7) == s.npos ? s.substr(7) : "";
}

} // namespace

AndroidFull::AndroidFull(Loop *loop, Where where, Get get) : at_(std::move(where)), name_("TwinDesk-" + at_.version + "-full.apk"), get_(std::move(get)), disk_(loop) {
  if (!get_) get_ = [this, loop](Fetch::Ask a, Fetch::Progress p, Fetch::Done d, uint64_t length) { fetch_ = std::make_unique<Fetch>(*loop, std::move(a), std::move(p), std::move(d), length); };
}

void AndroidFull::file(Progress progress, Done done) {
  if (progress) listeners_.push_back(std::move(progress));
  waiting_.push_back(std::move(done));
  if (waiting_.size() > 1) return;
  disk_.run([this, at = at_, name = name_]() -> std::function<void()> {
    std::string p = local(at), error;
    const bool known = !at.version.empty() && !at.cache.empty();
    if (p.empty() && !known) error = "this build of TwinDesk doesn’t know its version";
    else if (const std::string kept = places::join(at.cache, name); p.empty() && jspath::exists(kept)) p = kept; // checked when it was downloaded
    return safe([this, p, error] { p.empty() && error.empty() ? ask() : end(p, error); });
  });
}

void AndroidFull::ask() {
  Fetch::Ask a;
  a.url = "https://api.github.com/repos/InukaAsith/TwinDesk/releases/tags/v" + at_.version;
  a.headers = {{"User-Agent", "TwinDesk"}, {"Accept", "application/vnd.github+json"}};
  get_(a, nullptr, safe([this](const Fetch::Answer &r) {
    if (r.status == 404) return end("", "TwinDesk " + at_.version + " isn’t released on GitHub yet");
    if (r.status && (r.status < 200 || r.status > 299)) return end("", "GitHub didn’t answer (" + std::to_string(r.status) + ")");
    if (!r.error.empty()) return end("", r.error);
    Json m;
    if (!Json::parse(r.body, m)) return end("", "GitHub’s answer can’t be read");
    for (const Json &x : m["assets"].list()) if (x["name"].is(name_)) return download(x);
    end("", "the " + at_.version + " release has no " + name_);
  }), 0);
}

void AndroidFull::download(const Json &asset) {
  const std::string file = places::join(at_.cache, name_), part = file + "." + std::to_string(pid()) + "." + std::to_string(++parts_) + ".part";
  const auto size = uint64_t(std::max(asset["size"].num(), 0.0));
  disk_.run([this, dir = at_.cache, asset, file, part, size]() -> std::function<void()> {
    const std::string e = places::folder(dir);
    return safe([this, e, asset, file, part, size] {
      if (!e.empty()) return end("", e);
      Fetch::Ask a;
      a.url = asset["browser_download_url"].s(), a.file = part;
      a.headers = {{"User-Agent", "TwinDesk"}};
      const auto progress = [this, size](uint64_t got, uint64_t length) {
        const double all = double(length ? length : size);
        if (all <= 0) return;
        const auto l = listeners_;
        for (const Progress &fn : l) fn(std::min(1.0, double(got) / all));
      };
      get_(a, safe(progress), safe([this, want = digest(asset), size, file, part](const Fetch::Answer &r) {
        std::string error = r.error;
        if (r.status && (r.status < 200 || r.status > 299)) error = "the download failed (" + std::to_string(r.status) + ")";
        else if (error.empty() && (want.empty() ? size && r.got != size : r.sha256 != want)) error = "the download didn’t match the release’s file";
        disk_.run([this, error, file, part]() -> std::function<void()> {
          std::string e = error;
          std::error_code x;
          if (e.empty()) {
            clean(places::dir(file), places::base(file));
            fs::rename(fs::u8path(part), fs::u8path(file), x);
            if (x) e = x.message();
          }
          if (!e.empty()) fs::remove(fs::u8path(part), x);
          return safe([this, e, file] { end(e.empty() ? file : "", e); });
        });
      }), size);
    });
  });
}

void AndroidFull::end(const std::string &path, const std::string &error) {
  const auto l = std::move(waiting_);
  waiting_.clear(), listeners_.clear();
  for (const Done &fn : l) fn(path, error);
}

} // namespace td
