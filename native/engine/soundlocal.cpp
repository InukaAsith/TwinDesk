// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "soundlocal.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace td {

namespace {
Json shown(const Json &a) { return Json{{"volume", a["volume"].kind() == Json::Number ? a["volume"] : Json()}, {"muted", a["muted"].yes()}}; }
std::string trim(const std::string &s) {
  const size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
  return a == std::string::npos ? "" : s.substr(a, b + 1 - a);
}
} // namespace

void SoundLocal::volume(const Json &level, std::function<void(const Json &)> done) {
  if (level.kind() != Json::Number || !std::isfinite(level.num())) return read(std::move(done));
  const double l = std::clamp(level.num(), 0.0, 1.0);
  const auto then = [this, alive = alive_, done](bool ok) {
    if (!*alive) return;
    if (ok) read(done);
    else done(Json{{"volume", Json()}});
  };
  if (on_.pactl) on_.pactl({"set-sink-volume", "@DEFAULT_SINK@", std::to_string(int(std::floor(l * 100 + 0.5))) + "%"}, [then](bool ok, const std::string &) { then(ok); });
  else on_.request("deckVolume", Json{{"input", false}, {"level", l}}, 15000, [then](bool ok, const Json &) { then(ok); });
}

void SoundLocal::read(std::function<void(const Json &)> done) {
  if (!on_.pactl) return on_.request("deckAudio", Json(), 15000, [done](bool ok, const Json &m) { done(shown(ok ? m : Json())); });
  on_.pactl({"list", "sinks"}, [this, alive = alive_, done](bool ok, const std::string &list) {
    if (!*alive) return;
    if (!ok) return done(shown(Json()));
    on_.pactl({"get-default-sink"}, [done, list](bool ok, const std::string &name) { done(shown(ok ? parseSinks(list, trim(name)) : Json())); });
  });
}

Json SoundLocal::parseSinks(const std::string &list, const std::string &name) {
  std::string id;
  double level = -1;
  bool muted = false, any = false;
  const auto ours = [&] { return any && !id.empty() && id == name && (id.size() < 8 || id.compare(id.size() - 8, 8, ".monitor") != 0); };
  const auto said = [&] { return level < 0 ? Json{{"muted", muted}} : Json{{"volume", level / 100}, {"muted", muted}}; };
  for (size_t at = 0; at <= list.size();) {
    const size_t end = std::min(list.find('\n', at), list.size());
    const std::string l = list.substr(at, end - at), t = trim(l);
    at = end + 1;
    if (!l.empty() && !strchr(" \t\r", l[0])) { // the next one's first line
      if (ours()) return said();
      id.clear(), level = -1, muted = false;
    }
    any = true;
    if (id.empty() && t.compare(0, 5, "Name:") == 0) id = trim(t.substr(5));
    else if (level < 0 && t.compare(0, 7, "Volume:") == 0) {
      for (size_t k = t.find('%'); k != std::string::npos && level < 0; k = t.find('%', k + 1)) {
        size_t from = k;
        while (from && isdigit(uint8_t(t[from - 1]))) from--;
        if (from < k && k - from < 10) level = atoi(t.c_str() + from);
      }
    } else if (t.compare(0, 5, "Mute:") == 0 && trim(t.substr(5)).compare(0, 3, "yes") == 0) muted = true;
  }
  return ours() ? said() : Json();
}

void SoundLocal::acquire(Done done) {
  users_++;
  apply();
  on_.later([alive = alive_, done] { if (*alive) done(true, "TwinDesk-Sound"); });
}
void SoundLocal::release() {
  if (users_) users_--;
  apply();
}
void SoundLocal::setMute(bool on) {
  want_ = on;
  apply();
}
void SoundLocal::apply() {
  const bool on = users_ && want_;
  if (on == muted_ || !on_.request) return;
  muted_ = on;
  on_.request("deckVolume", Json{{"input", false}, {"mute", on}}, 5000, [](bool, const Json &) {});
}
void SoundLocal::shutdown() {
  if (muted_ && on_.send) on_.send("deckVolume", Json{{"input", false}, {"mute", false}});
  muted_ = false, users_ = 0;
}

} // namespace td
