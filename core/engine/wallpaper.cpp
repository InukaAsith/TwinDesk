// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "wallpaper.h"
#include <cstdlib>
#include <filesystem>
#include <fstream>

namespace td {
namespace {

namespace fs = std::filesystem;
[[maybe_unused]] std::string trim(std::string s) {
  const char *const blank = " \t\r\n";
  s.erase(0, std::min(s.find_first_not_of(blank), s.size()));
  return s.erase(s.find_last_not_of(blank) + 1);
}
[[maybe_unused]] std::string plain(const std::string &s) { // a file:// address's own characters
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    if (s[k] == '%' && k + 2 < s.size() && isxdigit(uint8_t(s[k + 1])) && isxdigit(uint8_t(s[k + 2]))) o += char(strtol(s.substr(k + 1, 2).c_str(), nullptr, 16)), k += 2;
    else o += s[k];
  }
  return o;
}

} // namespace

void Wallpaper::run(const std::vector<std::string> &command, std::function<void(std::string)> then) {
  Program::Options o;
  o.ms = 4000;
  running_.push_back(std::make_unique<Program>(loop_, command, o, [this, then = std::move(then), k = running_.size()](const Program::Result &r) {
    const std::string out = r.code ? "" : trim(r.out);
    const auto was = std::move(running_[k]);
    then(out);
  }));
}

void Wallpaper::where(std::function<void(const std::string &)> then) {
#ifdef _WIN32
  run({"reg", "query", "HKCU\\Control Panel\\Desktop", "/v", "Wallpaper"}, [then](const std::string &out) {
    const size_t at = out.find("REG_SZ");
    std::string p = at == out.npos ? "" : trim(out.substr(at + 6, out.find('\n', at) - at - 6));
    std::error_code e;
    if (!p.empty() && fs::exists(fs::u8path(p), e)) return then(p);
    const wchar_t *const data = _wgetenv(L"APPDATA");
    then((fs::path(data ? data : L"") / "Microsoft" / "Windows" / "Themes" / "TranscodedWallpaper").u8string());
  });
#elif defined __APPLE__
  run({"osascript", "-e", "tell application \"System Events\" to get picture of current desktop"}, then);
#else
  const auto kde = [then] {
    const char *const home = getenv("HOME");
    std::ifstream f(fs::path(home ? home : "") / ".config" / "plasma-org.kde.plasma.desktop-appletsrc");
    for (std::string l; std::getline(f, l);) {
      if (l.compare(0, 6, "Image=") || l.size() == 6) continue;
      l.erase(0, 6);
      if (!l.compare(0, 7, "file://") && l.size() > 7) l.erase(0, 7);
      return then(trim(l));
    }
    then("");
  };
  const auto ask = [this](const char *key, std::function<void(const std::string &)> with) {
    run({"gsettings", "get", "org.gnome.desktop.background", key}, [with = std::move(with)](std::string v) {
      if (!v.empty() && v.back() == '\'') v.pop_back();
      if (!v.empty() && v[0] == '\'') v.erase(0, 1);
      with(v.compare(0, 7, "file://") ? "" : plain(v.substr(7)));
    });
  };
  ask("picture-uri-dark", [then, ask, kde](const std::string &p) {
    if (!p.empty()) return then(p);
    ask("picture-uri", [then, kde](const std::string &q) { q.empty() ? kde() : then(q); });
  });
#endif
}

void Wallpaper::small(const std::string &path, int w, int h, Then then) {
  window_.call("thumb", Json{{"path", path}, {"w", w}, {"h", h}}, [this, then = std::move(then), alive = alive_](const Json &png) {
    if (!*alive || png.kind() != Json::String || png.s().empty()) return *alive ? then("") : void();
    window_.call("image", Json{{"data", png}, {"ops", Json::List{}}, {"out", "jpeg"}, {"quality", 78}}, [then, alive](const Json &jpeg) {
      if (*alive) then(jpeg.kind() == Json::String ? jpeg.s() : "");
    });
  });
}

void Wallpaper::have(const std::string &jpeg) {
  at_ = loop_.now(), had_ = jpeg, running_.clear();
  for (const Then &t : std::exchange(waiting_, {})) t(jpeg);
}

void Wallpaper::get(Then then) {
  if (waiting_.empty() && loop_.now() - at_ < 60000) return then(had_);
  waiting_.push_back(std::move(then));
  if (waiting_.size() > 1) return;
  where([this](const std::string &p) {
    std::error_code e;
    if (p.empty() || !fs::is_regular_file(fs::u8path(p), e)) return have("");
#ifdef __linux__
    small(p, 480, 100000, [this](const std::string &jpeg) { have(jpeg); }); // 480 across, whatever its height
#else
    small(p, 480, 300, [this](const std::string &jpeg) { have(jpeg); });
#endif
  });
}

} // namespace td
