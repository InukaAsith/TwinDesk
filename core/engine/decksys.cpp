// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "decksys.h"
#include "deckmodel.h"
#include "js.h"
#include "places.h"
#include <cmath>
#include <map>

namespace td {
namespace {

constexpr int64_t kAppsKept = 60000, kCapsKept = 5000; // a tool installed meanwhile is found then
const char *const kNotHere = "Not on this computer";
using Reply = DeckSys::Reply;
using Args = std::vector<std::string>;

Json none() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
double clamp01(double v) { return std::isnan(v) ? 0 : std::max(0.0, std::min(1.0, v)); }
double round(double v) { return std::floor(v + 0.5); }
std::string percent(const Json &level) { return Json::number(round(clamp01(level.num()) * 100)) + "%"; }
Json level(const Json &o, Json to) { // {level?, mute?} of o, as the helper wants them
  if (o.has("level")) to.set("level", clamp01(o["level"].num()));
  if (o.has("mute")) to.set("mute", js::truthy(o["mute"]));
  return to;
}
bool space(char c) { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v'; }
std::string trim(const std::string &s) {
  size_t a = 0, e = s.size();
  while (a < e && space(s[a])) a++;
  while (e > a && space(s[e - 1])) e--;
  return s.substr(a, e - a);
}
Args lines(const std::string &s) {
  Args o;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find('\n', at), s.size());
    o.push_back(s.substr(at, e - at)), at = e + 1;
  }
  return o;
}
// The blocks of what pactl lists: a new one starts at a line that doesn't start with a space.
Args blocks(const std::string &s) {
  Args o{""};
  bool first = true;
  for (const std::string &l : lines(s)) {
    if (!first && !l.empty() && !space(l[0])) o.emplace_back();
    else if (!first) o.back() += '\n';
    o.back() += l, first = false;
  }
  return o;
}
// What's after "Name:" on the first line that starts with it, at the next line that has something; false: no such line.
bool field(const std::string &b, const std::string &name, std::string &out) {
  for (size_t at = 0; at < b.size(); at = std::min(b.find('\n', at), b.size() - 1) + 1) {
    size_t k = at;
    while (k < b.size() && space(b[k])) k++;
    if (b.compare(k, name.size(), name)) continue;
    k += name.size();
    while (k < b.size() && space(b[k])) k++;
    if (k == b.size()) return false;
    return out = b.substr(k, std::min(b.find('\n', k), b.size()) - k), true;
  }
  return false;
}
bool says(const std::string &t, const std::string &key, const std::string &what) { // "Key: what" anywhere
  for (size_t at = t.find(key); at != std::string::npos; at = t.find(key, at + 1)) {
    size_t k = at + key.size();
    while (k < t.size() && space(t[k])) k++;
    if (!t.compare(k, what.size(), what)) return true;
  }
  return false;
}
double volumeOf(const std::string &b) { // the first percent of its Volume line; NaN: none
  for (const std::string &l : lines(b)) {
    const std::string t = trim(l);
    if (t.compare(0, 7, "Volume:")) continue;
    for (size_t e = t.find('%'); e != std::string::npos; e = t.find('%', e + 1)) {
      size_t a = e;
      while (a > 7 && t[a - 1] >= '0' && t[a - 1] <= '9') a--;
      if (a < e) return strtod(t.substr(a, e - a).c_str(), nullptr);
    }
  }
  return NAN;
}
bool muted(const std::string &b) {
  std::string v;
  return field(b, "Mute:", v) && !v.compare(0, 3, "yes");
}
bool ends(const std::string &s, const char *e) { const size_t n = strlen(e); return s.size() >= n && !s.compare(s.size() - n, n, e); }
bool address(const std::string &s) { return s.size() == 17 && s.find_first_not_of("0123456789ABCDEFabcdef:") == std::string::npos; }
const Json *byId(const Json &l, const Json &id) {
  for (const Json &x : l.list()) if (x["id"].kind() == Json::String && x["id"].s() == id.s()) return &x;
  return nullptr;
}

// Several at once: done when all have answered, or at the first that fails (one that may fail gives null).
struct All {
  size_t left;
  std::vector<Json> got;
  std::function<void(const std::string &, std::vector<Json> &)> done;
  static std::shared_ptr<All> of(size_t n, std::function<void(const std::string &, std::vector<Json> &)> f) { return std::make_shared<All>(All{n, std::vector<Json>(n), std::move(f)}); }
  static Reply one(const std::shared_ptr<All> &a, size_t k, bool may = false) {
    return [a, k, may](const std::string &why, const Json &v) {
      if (!a->done) return;
      if (!why.empty() && !may) return std::exchange(a->done, nullptr)(why, a->got);
      if (why.empty()) a->got[k] = v;
      if (!--a->left) std::exchange(a->done, nullptr)("", a->got);
    };
  }
};

// The keys each system presses for a step it has no API for.
const std::map<std::string, std::map<std::string, Args>> kKeys = {
    {"mac", {{"switcher", {"MetaLeft", "Tab"}}, {"screenshot", {"MetaLeft", "ShiftLeft", "Digit3"}}, {"shotarea", {"MetaLeft", "ShiftLeft", "Digit4"}}}},
    {"win", {{"desktop", {"MetaLeft", "KeyD"}}, {"switcher", {"AltLeft", "Tab"}}, {"overview", {"MetaLeft", "Tab"}}, {"screenshot", {"MetaLeft", "PrintScreen"}}, {"shotarea", {"MetaLeft", "ShiftLeft", "KeyS"}}}},
    {"linux", {{"desktop", {"MetaLeft", "KeyD"}}, {"switcher", {"AltLeft", "Tab"}}, {"overview", {"MetaLeft"}}, {"screenshot", {"ShiftLeft", "PrintScreen"}}, {"shotarea", {"PrintScreen"}},
                  {"left", {"MetaLeft", "ArrowLeft"}}, {"right", {"MetaLeft", "ArrowRight"}}, {"max", {"MetaLeft", "ArrowUp"}}, {"min", {"MetaLeft", "KeyH"}},
                  {"nextdisplay", {"MetaLeft", "ShiftLeft", "ArrowRight"}}, {"close", {"AltLeft", "F4"}}}},
};
const Args *keysOf(const std::string &os, const std::string &what) {
  const auto p = kKeys.find(os);
  if (p == kKeys.end()) return nullptr;
  const auto k = p->second.find(what);
  return k == p->second.end() ? nullptr : &k->second;
}
const Args kPlayer = {"--session", "--dest", "org.mpris.MediaPlayer2.spotify", "--object-path", "/org/mpris/MediaPlayer2"};
Args player(const char *method, const Args &rest) {
  Args a{"gdbus", "call"};
  a.insert(a.end(), kPlayer.begin(), kPlayer.end());
  a.push_back("--method"), a.push_back(method);
  a.insert(a.end(), rest.begin(), rest.end());
  return a;
}

} // namespace

Reply DeckSystem::then(Reply done, Then fn) {
  return [done = std::move(done), fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &v) {
    if (alive.expired()) return;
    if (!why.empty()) return done(why, Json());
    fn(v);
  };
}
void DeckSystem::press(const Args &codes, const Reply &done) { done(on_.press(codes) ? "" : "TwinDesk’s helper isn’t running", Json()); }

// What this computer can do, for the editor and the device. Linux looks for the tools on disk: kept for a while.
Json DeckSystem::caps() {
  if (linux_ && caps_.kind() != Json::Null && on_.now() - capsAt_ < kCapsKept) return caps_;
  Json c{{"audio", true}, {"outputs", true}, {"mic", true}, {"mixer", !mac_}, {"spotify", true}, {"spotifyModes", !mac_}, {"bt", true}, {"bright", true}, {"win", true}, {"windows", !linux_ || on_.x11},
      {"darkmode", true}, {"dnd", !mac_}, {"screenoff", !linux_}, {"perf", true}, {"temp", mac_ || (linux_ && on_.thermal())}};
  if (!linux_) return c;
  const bool pactl = on_.which("pactl"), settings = on_.which("gsettings");
  for (const char *k : {"audio", "outputs", "mic", "mixer"}) c.set(k, pactl);
  c.set("spotifyModes", on_.which("gdbus")), c.set("bt", on_.which("bluetoothctl")), c.set("bright", on_.which("brightnessctl"));
  c.set("darkmode", settings), c.set("dnd", settings);
  capsAt_ = on_.now();
  return caps_ = c;
}
std::vector<std::string> DeckSystem::winKeys(const std::string &what) {
  const Args *k = linux_ ? keysOf("linux", what) : nullptr;
  return k ? *k : Args();
}

// The widgets' processor, memory and heat: the processor's use since the last ask.
Json DeckSystem::perf(const Json &st) {
  const auto now = on_.cpu(), was = cpuWas_.second < 0 ? now : cpuWas_;
  cpuWas_ = now;
  const double all = now.second - was.second;
  Json o{{"cpu", clamp01(all > 0 ? 1 - (now.first - was.first) / all : on_.load())}, {"ram", clamp01(st["memUsed"].kind() == Json::Number ? st["memUsed"].num() : on_.ram())}};
  if (st["temp"].kind() == Json::Number) o.set("temp", round(st["temp"].num()));
  return o;
}

void DeckSystem::ask(const char *name, Json a, Reply done) {
  const std::string what = name;
  if (what == "audio") return audio(done);
  if (what == "volume") return volume(a, done);
  if (what == "setDefault") return linux_ ? run({"pactl", js::truthy(a["input"]) ? "set-default-source" : "set-default-sink", a["id"].s()}, done) : request("deckAudioDefault", Json{{"dev", a["id"]}, {"input", js::truthy(a["input"])}}, 15000, done);
  if (what == "mix") return mix(done);
  if (what == "mixSet") return mixSet(a, done);
  if (what == "spotify") return spotify(a, done);
  if (what == "bt") return bt(done);
  if (what == "btRadio") return linux_ ? run({"bluetoothctl", "power", js::truthy(a["on"]) ? "on" : "off"}, done) : request("deckBtRadio", Json{{"on", js::truthy(a["on"])}}, 15000, done);
  if (what == "btConnect") {
    const bool on = js::truthy(a["on"]);
    if (!linux_) return request("deckBtConnect", Json{{"dev", a["id"]}, {"on", on}}, 30000, done);
    if (!address(a["id"].s())) return done("That Bluetooth device isn’t paired with this computer", Json());
    return run({"bluetoothctl", on ? "connect" : "disconnect", a["id"].s()}, done, 30000);
  }
  if (what == "bright") {
    if (!linux_) return request("deckBright", none(), 20000, done);
    return run({"brightnessctl", "-m", "-c", "backlight"}, [done](const std::string &why, const Json &out) {
      Json::List l;
      for (const std::string &x : why.empty() ? lines(out.s()) : Args()) {
        Args p{""};
        for (const char c : x) if (c == ',') p.emplace_back(); else p.back() += c;
        if (p.size() < 5) continue;
        const char *s = p[3].c_str();
        char *end = nullptr;
        const double v = double(strtol(s, &end, 10));
        l.push_back(Json{{"id", p[0]}, {"name", "Built-in display"}, {"level", end == s ? NAN : v / 100}, {"internal", true}});
      }
      done("", Json{{"displays", std::move(l)}});
    });
  }
  if (what == "setBright") {
    if (!linux_) return request("deckBrightSet", Json{{"dev", a["id"].s()}, {"level", clamp01(a["level"].num())}}, 20000, done);
    if (!on_.which("brightnessctl")) return done("Install brightnessctl to change the brightness from the Deck", Json());
    Args c{"brightnessctl"};
    if (!a["id"].s().empty()) c.push_back("-d"), c.push_back(a["id"].s());
    c.push_back("set"), c.push_back(percent(a["level"]));
    return run(c, done);
  }
  // The light under the keys. Windows gives no way to it.
  if (what == "keyLight") {
    if (win_) return done("", Json{{"level", Json()}});
    if (mac_) return request("deckKeyLight", none(), 8000, done);
    return run({"brightnessctl", "-m", "-c", "leds", "-l"}, [done](const std::string &why, const Json &out) {
      for (const std::string &x : why.empty() ? lines(out.s()) : Args()) {
        Args p{""};
        for (const char c : x) if (c == ',') p.emplace_back(); else p.back() += c;
        if (p.size() >= 5 && p[0].find("kbd_backlight") != std::string::npos) return done("", Json{{"id", p[0]}, {"level", strtod(p[3].c_str(), nullptr) / 100}});
      }
      done("", Json{{"level", Json()}});
    });
  }
  if (what == "setKeyLight") {
    if (win_) return done(kNotHere, Json());
    if (mac_) return request("deckKeyLightSet", Json{{"level", clamp01(a["level"].num())}}, 8000, done);
    return ask("keyLight", none(), then(done, [this, done, level = a["level"]](const Json &k) {
      if (k["id"].s().empty()) return done(kNotHere, Json());
      run({"brightnessctl", "-c", "leds", "-d", k["id"].s(), "set", percent(level)}, done);
    }));
  }
  if (what == "wins") return wins(done);
  if (what == "frame") {
    const Json r{{"wid", a["wid"].num()}, {"x", round(a["x"].num())}, {"y", round(a["y"].num())}, {"w", round(a["w"].num())}, {"h", round(a["h"].num())}};
    if (linux_ && !r["wid"]) return done("No window in front", Json());
    return request(linux_ ? "winFrame" : "deckWinFrame", r, 15000, done);
  }
  if (what == "desks") return desks(done);
  if (what == "deskGo") return deskGo(a["id"].s(), done);
  if (what == "deskMove") return win_ ? request("deckDeskMove", Json{{"wid", a["wid"]}, {"desk", a["id"]}}, 15000, [done](const std::string &why, const Json &) { done(why, Json()); }) : done(kNotHere, Json());
  if (what == "winOp") {
    const std::string &op = a["op"].s();
    if (!linux_) return request("deckWinOp", Json{{"wid", a["wid"].num()}, {"op", op}}, 15000, done);
    const char *cmd = op == "min" ? "winMin" : op == "restore" ? "winRaise" : op == "close" ? "winClose" : nullptr;
    return cmd && a["wid"] ? request(cmd, Json{{"wid", a["wid"]}}, 15000, done) : done("Not a window action", Json());
  }
  if (what == "sys") return sys(a["what"].s(), done);
  if (what == "state") return state(done);
  if (what == "apps") return apps(done);
  if (what == "openApp") {
    const std::string &id = a["id"].s();
    if (win_) return request("deckAppOpen", Json{{"dev", id}}, 20000, done);
    if (mac_) {
      const bool ok = !id.empty() && id.size() <= 200 && std::all_of(id.begin(), id.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '.' || c == '-'; });
      return ok ? request("appLaunch", Json{{"appId", id}}, 20000, done) : done("No such app on this Mac", Json());
    }
    return apps(then(done, [this, id, done](const Json &l) {
      const Json *x = byId(l, id);
      done(x ? on_.launch((*x)["entry"]) : "No such app on this computer", Json());
    }));
  }
  if (what == "open" || what == "script") { // a script is opened as the file manager opens it, never passed to a shell
    const std::string &p = a["path"].s();
    const int s = !p.empty() && places::absolute(p, win_) ? on_.there(p) : 0;
    if (what == "open" ? !s : s != 2) return done(what == "open" ? "That file or folder isn’t on this computer any more" : "That script isn’t on this computer any more", Json());
    return on_.openPath(p, done);
  }
  if (what == "url") return on_.openUrl(a["url"].s(), done);
  done(kNotHere, Json());
}

// ---- sound ----

void DeckSystem::audio(Reply done) {
  if (!linux_) return request("deckAudio", none(), 15000, done);
  const auto all = All::of(4, [done](const std::string &why, std::vector<Json> &r) {
    if (!why.empty()) return done(why, Json());
    Json o = none();
    const auto kind = [&](size_t k, const char *name, const char *vol, const char *mute) {
      const std::string def = trim(r[k + 2].s());
      Json::List l;
      bool found = false;
      for (const std::string &b : blocks(r[k].s())) {
        std::string id, label;
        if (!field(b, "Name:", id) || ends(id, ".monitor")) continue;
        if (!field(b, "Description:", label)) label = id;
        const bool on = !found && id == def;
        l.push_back(Json{{"id", id}, {"name", label}, {"on", on}});
        if (on) found = true, o.set(vol, volumeOf(b) / 100), o.set(mute, muted(b));
      }
      Json m{{name, std::move(l)}};
      return m;
    };
    const Json out = kind(0, "outputs", "volume", "muted"), in = kind(1, "inputs", "micVolume", "micMuted");
    Json all{{"outputs", out["outputs"]}, {"inputs", in["inputs"]}};
    for (const auto &[k, v] : o.map()) all.set(k, v);
    done("", all);
  });
  run({"pactl", "list", "sinks"}, All::one(all, 0)), run({"pactl", "list", "sources"}, All::one(all, 1));
  run({"pactl", "get-default-sink"}, All::one(all, 2)), run({"pactl", "get-default-source"}, All::one(all, 3));
}
void DeckSystem::volume(const Json &o, Reply done) {
  const bool input = js::truthy(o["input"]);
  if (!linux_) return request("deckVolume", level(o, Json{{"input", input}}), 15000, done);
  const std::string dev = input ? "@DEFAULT_SOURCE@" : "@DEFAULT_SINK@";
  const Then mute = [this, input, dev, o, done](const Json &) {
    if (!o.has("mute")) return done("", Json());
    run({"pactl", input ? "set-source-mute" : "set-sink-mute", dev, js::truthy(o["mute"]) ? "1" : "0"}, [done](const std::string &why, const Json &) { done(why, Json()); });
  };
  o.has("level") ? run({"pactl", input ? "set-source-volume" : "set-sink-volume", dev, percent(o["level"])}, then(done, mute)) : mute(Json());
}

// Each app's volume: one per app, by its name (it keeps it when it's started again).
void DeckSystem::mix(Reply done) {
  if (!linux_) return request("deckMix", none(), 15000, then(done, [done](const Json &r) {
    Json::List l;
    for (const Json &a : r["apps"].list()) l.push_back(Json{{"name", js::truthy(a["name"]) ? js::str(a["name"]) : ""}, {"level", [&] { const double v = deck::numberOf(a, "level"); return std::isnan(v) ? 0 : v; }()}, {"muted", js::truthy(a["muted"])}, {"id", a["id"]}});
    done("", std::move(l));
  }));
  run({"pactl", "list", "sink-inputs"}, then(done, [done](const Json &out) {
    Json::List l;
    for (const std::string &b : blocks(out.s())) {
      static const std::string head = "Sink Input #", key = "application.name = \"";
      if (b.compare(0, head.size(), head)) continue;
      const std::string id = b.substr(head.size(), b.find_first_not_of("0123456789", head.size()) - head.size());
      const size_t at = b.find(key), e = at == std::string::npos ? at : b.find('"', at + key.size());
      const std::string name = e == std::string::npos ? "" : b.substr(at + key.size(), e - at - key.size());
      if (id.empty() || name.empty()) continue;
      const auto x = std::find_if(l.begin(), l.end(), [&](const Json &y) { return y["name"].is(name); });
      if (x != l.end()) {
        x->ref("ids").push(id);
        continue;
      }
      const double v = volumeOf(b) / 100;
      l.push_back(Json{{"name", name}, {"level", std::isnan(v) ? 0 : v}, {"muted", muted(b)}, {"ids", Json::List{id}}});
    }
    done("", std::move(l));
  }));
}
void DeckSystem::mixSet(const Json &o, Reply done) { // every stream of that app
  mix(then(done, [this, o, done](const Json &l) {
    const std::string name = places::lower(o["name"].s());
    const auto app = std::find_if(l.list().begin(), l.list().end(), [&](const Json &x) { return places::lower(x["name"].s()) == name; });
    if (app == l.list().end()) return done((o["name"] ? o["name"].s() : "That app") + " isn’t playing sound now", Json());
    if (!linux_) return request("deckMixSet", level(o, Json{{"dev", (*app)["id"]}}), 15000, done);
    // One command after the other.
    const auto all = std::make_shared<std::vector<Args>>();
    for (const Json &id : (*app)["ids"].list()) {
      if (o.has("level")) all->push_back({"pactl", "set-sink-input-volume", id.s(), percent(o["level"])});
      if (o.has("mute")) all->push_back({"pactl", "set-sink-input-mute", id.s(), js::truthy(o["mute"]) ? "1" : "0"});
    }
    const auto next = std::make_shared<std::function<void(size_t)>>();
    *next = [this, all, done, me = std::weak_ptr<std::function<void(size_t)>>(next)](size_t n) {
      if (n == all->size()) return done("", Json());
      run((*all)[n], then(done, [n, me = me.lock()](const Json &) { (*me)(n + 1); }));
    };
    (*next)(0);
  }));
}

// Spotify: its own app, its own links; no internet from here, no permission asked.
void DeckSystem::spotify(const Json &o, Reply done) {
  if (o["what"].is("play")) {
    const std::string uri = o["uri"].s();
    if (uri.empty()) return done("No playlist, album or song set for this tile", Json());
    if (!linux_ || !on_.which("gdbus")) return on_.openUrl(uri, done);
    return run(player("org.mpris.MediaPlayer2.Player.OpenUri", {uri}), [this, uri, done, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &) {
      if (alive.expired()) return;
      why.empty() ? done("", Json()) : on_.openUrl(uri, done); // which also starts it
    });
  }
  if (!linux_) return request("deckMediaCtl", Json{{"a", o["what"]}, {"app", "Spotify"}}, 15000, done);
  const bool shuffle = o["what"].is("shuffle");
  const std::string prop = shuffle ? "Shuffle" : "LoopStatus", face = "org.mpris.MediaPlayer2.Player";
  run(player("org.freedesktop.DBus.Properties.Get", {face, prop}), [this, shuffle, prop, face, done, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &cur) {
    if (alive.expired()) return;
    if (!why.empty()) return done("Spotify isn’t open", Json());
    const bool on = cur.s().find(shuffle ? "true" : "'None'") != std::string::npos;
    const std::string next = shuffle ? (on ? "false" : "true") : (on ? "'Playlist'" : "'None'");
    run(player("org.freedesktop.DBus.Properties.Set", {face, prop, "<" + next + ">"}), [done](const std::string &bad, const Json &) { done(bad, Json()); });
  });
}

// ---- Bluetooth ----

void DeckSystem::bt(Reply done) {
  if (!linux_) return request("deckBt", none(), 20000, done);
  const auto may = [this](std::function<void(const std::string &)> fn) -> Reply { // it failed: nothing said
    return [fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &v) { if (!alive.expired()) fn(why.empty() ? v.s() : ""); };
  };
  run({"bluetoothctl", "show"}, may([this, may, done](const std::string &show) {
    const auto with = [this, done, show](const std::string &list) {
      const auto found = std::make_shared<Json::List>();
      for (const std::string &raw : lines(list)) {
        const std::string l = trim(raw), head = places::lower(l.substr(0, 6));
        size_t a = 6;
        while (a < l.size() && space(l[a])) a++;
        size_t n = a + 17;
        if (head != "device" || a == 6 || n >= l.size() || !address(l.substr(a, 17)) || !space(l[n])) continue;
        while (n < l.size() && space(l[n])) n++;
        found->push_back(Json{{"id", l.substr(a, 17)}, {"name", l.substr(n)}});
      }
      const bool radio = says(show, "Powered:", "yes");
      if (found->empty()) return done("", Json{{"radio", radio}, {"devices", Json::List{}}});
      const auto all = All::of(found->size(), [found, radio, done](const std::string &, std::vector<Json> &r) {
        for (size_t k = 0; k < r.size(); k++) {
          (*found)[k].set("connected", says(r[k].s(), "Connected:", "yes"));
          (*found)[k].set("audio", says(r[k].s(), "Icon:", "audio"));
        }
        done("", Json{{"radio", radio}, {"devices", *found}});
      });
      for (size_t k = 0; k < found->size(); k++) run({"bluetoothctl", "info", (*found)[k]["id"].s()}, All::one(all, k, true));
    };
    run({"bluetoothctl", "devices", "Paired"}, may([this, may, with](const std::string &list) {
      if (list.find("Device ") != std::string::npos) return with(list);
      run({"bluetoothctl", "paired-devices"}, may(with)); // an older one
    }));
  }));
}

// ---- windows ----

// {windows: [{wid, pid, app, title, x, y, w, h}], minimized: [{wid, pid, app, title}], front}
void DeckSystem::wins(Reply done) {
  const auto list = [](const Json &v) { return v.kind() == Json::Array ? v : Json(Json::List{}); };
  const auto front = [](const Json &v) { return js::truthy(v) ? v : Json(0); };
  if (mac_) return request("deckWins", none(), 15000, then(done, [list, front, done](const Json &r) { done("", Json{{"windows", list(r["windows"])}, {"minimized", list(r["minimized"])}, {"front", front(r["front"])}}); }));
  if (linux_ && !on_.x11) return done("Not on Wayland", Json());
  const bool linux = linux_;
  const auto all = All::of(3, [linux, list, front, done](const std::string &why, std::vector<Json> &r) {
    if (!why.empty()) return done(why, Json());
    const auto named = [&](const Json &l) { // Linux: a window's app is its class
      Json o = Json::List{};
      for (const Json &w : l.list()) {
        Json x = w;
        const Json name = js::truthy(w["cls"]) ? w["cls"] : js::truthy(w["inst"]) ? w["inst"] : Json("");
        if (linux) x.set("app", name), x.set("cls", places::lower(js::str(name)));
        o.push(std::move(x));
      }
      return o;
    };
    Json shown = Json::List{};
    for (const Json &w : r[0]["windows"].list()) if (!js::truthy(w["popup"])) shown.push(w);
    done("", Json{{"windows", named(shown)}, {"minimized", named(list(r[2]["windows"]))}, {"front", front(r[1]["wid"])}});
  });
  request("windows", none(), 15000, All::one(all, 0));
  request(linux ? "activeWindow" : "deckWinFront", none(), 15000, All::one(all, 1, linux));
  request(linux ? "windows" : "deckMinWins", linux ? Json{{"minimized", true}} : none(), 15000, All::one(all, 2, true));
}

// The virtual desktops: which there are, which is shown, the windows on the others (Windows). A Mac's displays each have
// their own.
void DeckSystem::desks(Reply done) {
  const Json nothing{{"desks", Json::List{}}, {"windows", Json::List{}}, {"can", none()}};
  if (linux_) return done("", nothing);
  if (win_) return request("deckDesks", none(), 15000, then(done, [done](const Json &r) {
    const auto list = [](const Json &v) { return v.kind() == Json::Array ? v : Json(Json::List{}); };
    done("", Json{{"desks", list(r["desks"])}, {"windows", list(r["windows"])}, {"can", Json{{"add", true}, {"move", true}}}});
  }));
  request("spacesLook", none(), 15000, then(done, [nothing, done](const Json &l) {
    Json::List o;
    size_t n = 0;
    for (const Json &d : l["displays"].list()) {
      if (!js::truthy(d["cgId"])) continue;
      n++;
      const std::string on = js::str(d["cgId"]);
      for (const Json &id : d["spaces"].list()) o.push_back(Json{{"id", on + ":" + js::str(id)}, {"name", ""}, {"on", id.kind() == d["current"].kind() && js::str(id) == js::str(d["current"])}, {"display", on}});
    }
    if (js::truthy(l["error"]) || (n > 1 && !js::truthy(l["separate"]))) return done("", nothing);
    done("", Json{{"desks", std::move(o)}, {"windows", Json::List{}}, {"can", none()}});
  }));
}
void DeckSystem::deskGo(const std::string &id, Reply done) {
  if (id == "new" && win_) return press({"MetaLeft", "ControlLeft", "KeyD"}, done);
  desks(then(done, [this, id, done](const Json &r) {
    const Json::List &l = r["desks"].list();
    const auto at = [&](auto ok) { return int(std::find_if(l.begin(), l.end(), ok) - l.begin()); };
    const int to = at([&](const Json &d) { return d["id"].kind() == Json::String && d["id"].s() == id; });
    if (to == int(l.size())) return done("That desktop is gone", Json());
    if (js::truthy(l[size_t(to)]["on"])) return done("", Json());
    if (win_) { // its own keys, one desktop at a time
      int on = at([](const Json &d) { return js::truthy(d["on"]); });
      if (on == int(l.size())) on = -1;
      const int n = to - on;
      const auto next = std::make_shared<std::function<void(int)>>();
      *next = [this, n, done, me = std::weak_ptr<std::function<void(int)>>(next)](int k) {
        if (!on_.press({"MetaLeft", "ControlLeft", n > 0 ? "ArrowRight" : "ArrowLeft"})) return done("TwinDesk’s helper isn’t running", Json());
        if (k + 1 == std::abs(n)) return done("", Json());
        on_.after(140, [k, me = me.lock(), alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) (*me)(k + 1); });
      };
      return (*next)(0);
    }
    const std::string on = id.substr(0, id.find(':')), space = id.substr(id.find(':') + 1), token = "deck" + std::to_string(on_.now());
    int index = 0, count = 0;
    for (size_t k = 0; k < l.size(); k++) if (l[k]["display"].is(on)) index += int(k) < to, count++;
    const Reply failed = [this, token, done, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &) {
      if (alive.expired()) return;
      if (why.empty()) return done("", Json());
      request("spacesAbort", Json{{"token", token}}, 15000, [done](const std::string &, const Json &) { done("macOS didn’t change the desktop", Json()); });
    };
    request("spacesSwitch", Json{{"displayId", strtod(on.c_str(), nullptr)}, {"spaceId", space}, {"index", index}, {"count", count}, {"token", token}}, 15000, then(failed, [this, token, failed](const Json &) {
      request("spacesCommit", Json{{"token", token}}, 15000, failed);
    }));
  }));
}

// ---- system ----

void DeckSystem::sys(const std::string &what, Reply done) {
  if (const Args *keys = keysOf(on_.platform, what)) return press(*keys, done);
  if (!linux_) return request("deckSys", Json{{"what", what}}, 15000, done);
  if (what == "lock") return run({"loginctl", "lock-session"}, done);
  if (what == "sleep") return run({"systemctl", "suspend"}, done);
  const bool dark = what == "darkmode";
  if (!dark && what != "dnd") return done(kNotHere, Json());
  const std::string schema = dark ? "org.gnome.desktop.interface" : "org.gnome.desktop.notifications", key = dark ? "color-scheme" : "show-banners";
  run({"gsettings", "get", schema, key}, [this, dark, schema, key, done, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &cur) {
    if (alive.expired()) return;
    if (!why.empty() && !dark) return done(why, Json());
    const bool on = dark ? !why.empty() || cur.s().find("dark") == std::string::npos : cur.s().find("true") != std::string::npos;
    run({"gsettings", "set", schema, key, dark ? (on ? "prefer-dark" : "default") : on ? "false" : "true"}, then(done, [on, done](const Json &) { done("", Json{{"on", on}}); }));
  });
}
void DeckSystem::state(Reply done) {
  if (!linux_) return request("deckState", none(), 15000, [done](const std::string &why, const Json &r) { done("", why.empty() ? r : none()); });
  run({"gsettings", "get", "org.gnome.desktop.interface", "color-scheme"}, [this, done, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &dark) {
    if (alive.expired()) return;
    on_.zones([done, dark = why.empty() && dark.s().find("dark") != std::string::npos, alive](const std::vector<std::pair<std::string, double>> &zones) {
      if (alive.expired()) return;
      double cpu = 0, any = 0; // the processor's zone, else the hottest
      for (const auto &[kind, t] : zones) {
        if (!(t > 5 && t < 130)) continue;
        const std::string k = places::lower(kind);
        any = std::max(any, t);
        for (const char *x : {"x86_pkg", "cpu", "soc", "k10temp", "coretemp"}) if (k.find(x) != std::string::npos) cpu = std::max(cpu, t);
      }
      Json o{{"dark", dark}};
      if (cpu || any) o.set("temp", cpu ? cpu : any);
      done("", o);
    });
  });
}

// ---- apps ----

void DeckSystem::apps(Reply done) {
  if (apps_.kind() != Json::Null && on_.now() - appsAt_ < kAppsKept) return done("", apps_);
  const Then keep = [this, done](const Json &l) { apps_ = l, appsAt_ = on_.now(), done("", l); };
  if (linux_) return on_.apps(then(done, keep));
  request(mac_ ? "appsList" : "deckApps", none(), mac_ ? 20000 : 30000, then(done, [this, keep](const Json &r) {
    const auto l = std::make_shared<Json::List>();
    for (const Json &a : r["apps"].list()) l->push_back(Json{{"id", a["id"]}, {"name", a["name"]}, {"icon", mac_ && js::truthy(a["icon"]) ? a["icon"] : Json("")}});
    if (mac_) return keep(*l);
    icons(l, 0, [keep](const std::string &, const Json &all) { keep(all); });
  }));
}
void DeckSystem::icons(std::shared_ptr<Json::List> l, size_t from, Reply done) { // 15 at a time
  if (from >= l->size()) return done("", *l);
  Json::List paths;
  for (size_t k = from; k < std::min(from + 15, l->size()); k++) paths.push_back("shell:AppsFolder\\" + (*l)[k]["id"].s());
  request("icons", Json{{"size", 64}, {"paths", std::move(paths)}}, 15000, [this, l, from, done, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &r) {
    if (alive.expired()) return;
    for (size_t k = from; why.empty() && k < std::min(from + 15, l->size()); k++) if (js::truthy(r["icons"].at(k - from))) (*l)[k].set("icon", r["icons"].at(k - from));
    icons(l, from + 15, done);
  });
}

} // namespace td
