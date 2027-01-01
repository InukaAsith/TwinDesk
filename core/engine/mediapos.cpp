// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/mediapos.js. Unknown time leaves an existing start time alone.
#include "mediapos.h"
#include "../ada/ada.h"
#include "jstext.h"
#include <regex>
namespace td {
namespace {
using S = std::string;
bool file(std::string_view path) {
  auto k = path.rfind('.');
  if (k == path.npos || path.size() - k > 5) return false;
  auto ext = js::lower(path.substr(k));
  return ext == ".mp4" || ext == ".m4v" || ext == ".webm" || ext == ".mov" || ext == ".ogv" || ext == ".mkv";
}
const char mac[] = R"mac(
function run(argv) {
  const id = argv[0];
  try {
    const b = Application(id);
    if (/^com\.apple\.Safari/.test(id)) return String(b.doJavaScript("(function(){var v=[].slice.call(document.querySelectorAll('video'));var p=v.filter(function(x){return !x.paused})[0]||v[0];return p?Math.floor(p.currentTime):''})()", { in: b.windows[0].currentTab }));
    return String(b.windows[0].activeTab.execute({ javascript: "(function(){var v=[].slice.call(document.querySelectorAll('video'));var p=v.filter(function(x){return !x.paused})[0]||v[0];return p?Math.floor(p.currentTime):''})()" }));
  } catch (e) { return ''; }
})mac";
}
void MediaPos::position(const S &app, Done done) {
  auto finish = [weak = std::weak_ptr<bool>(alive_), done](const S *out) {
    if (weak.expired()) return;
    if (!out || out->size() > 1048576) return done({});
    auto s = js::trim(*out);
    s = js::trim(s.substr(s.rfind('\n') + 1));
    size_t used = 0;
    double n = std::floor(js::real(s, &used));
    done(used == s.size() && std::isfinite(n) && n >= 0 ? Json(n) : Json());
  };
  if (h_.os == "win")
    return h_.deckMedia([finish](Json r) {
      auto &p = r["playing"];
      auto &v = p["position"];
      auto s = js::str(v);
      finish(js::number(v) > 0 || (v.is(0) && js::number(p["duration"]) > 0) ? &s : nullptr);
    });
  if (h_.os == "linux")
    return h_.browser([weak = std::weak_ptr<bool>(alive_), run = h_.run, finish](const Mpris::Playing &p) {
      if (weak.expired()) return;
      if (!p.asked) return run({"playerctl", "--player=chromium,chrome,firefox,brave,%any", "position"}, 6000, finish);
      auto s = js::str(p.player["position"]);
      finish(&s);
    });
  static const std::regex id("^[A-Za-z0-9.-]{1,200}$"), unsupported("firefox|librewolf|zen", std::regex::icase);
  if (h_.os == "mac" && app.size() <= 200 && std::regex_match(app, id) && !std::regex_search(app, unsupported))
    return h_.run({"/usr/bin/osascript", "-l", "JavaScript", "-e", mac, app}, 5000, finish);
  finish(nullptr);
}
bool MediaPos::isVideo(const S &s) {
  static const std::regex video(
      R"rx(^https?://(((www|m)\.)?youtube\.com/(watch|shorts/|live/)|music\.youtube\.com/watch|((www|m)\.)?youtu\.be/|((www|m)\.)?vimeo\.com/\d|player\.vimeo\.com/video/\d|((www|m)\.)?(twitch\.tv/videos/|dailymotion\.com/video/)))rx",
      std::regex::icase);
  if (s.size() > 65536) return false;
  if (std::regex_search(s, video)) return true;
  auto u = ada::parse<ada::url_aggregator>(s);
  return u && file(u->get_pathname());
}
S MediaPos::atTime(const S &s, const Json &sec) {
  if (sec.kind() != Json::Number || sec.num() < 0 || !std::isfinite(sec.num()) || s.size() > 65536) return s;
  auto u = ada::parse<ada::url_aggregator>(s);
  if (!u) return s;
  auto h = u->get_hostname(), p = u->get_pathname();
  if (h.substr(0, 4) == "www." || h.substr(0, 2) == "m.") h.remove_prefix(h.find('.') + 1);
  ada::url_search_params q(u->get_search());
  if (sec.num() < 3) {
    if (!isVideo(s)) return s;
    bool had = false;
    if (!file(p))
      for (auto key : {"t", "start", "time_continue"})
        if (q.has(key)) {
          q.remove(key);
          had = true;
        }
    if (had) u->set_search(q.to_string());
    if (u->get_hash().substr(0, 3) == "#t=") {
      u->set_hash("");
      had = true;
    }
    return had ? S(u->get_href()) : s;
  }
  auto set = [&](const S &key, const S &v) {
    q.set(key, v);
    u->set_search(q.to_string());
  };
  auto num = sec.text();
  auto n = sec.num();
  auto digit = [&](size_t i) { return p.size() > i && p[i] >= '0' && p[i] <= '9'; };
  if (((h == "youtube.com" || h == "music.youtube.com") && (p == "/watch" || p.substr(0, 8) == "/shorts/" || p.substr(0, 6) == "/live/")) ||
      h == "youtu.be")
    set("t", num + "s");
  else if ((h == "vimeo.com" && digit(1)) || (h == "player.vimeo.com" && p.substr(0, 7) == "/video/" && digit(7)))
    u->set_hash("t=" + num + "s");
  else if (h == "twitch.tv" && p.substr(0, 8) == "/videos/")
    set("t", Json::number(std::floor(n / 3600)) + "h" + Json::number(std::floor(std::fmod(n, 3600) / 60)) + "m" +
                 Json::number(std::fmod(n, 60)) + "s");
  else if (h == "dailymotion.com" && p.substr(0, 7) == "/video/")
    set("start", num);
  else if (file(p))
    u->set_hash("t=" + num);
  else
    return s;
  return S(u->get_href());
}
}
