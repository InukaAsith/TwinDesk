// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "deckmodel.h"
#include "../ada/ada.h"
#include "js.h"
#include <chrono>
#include <map>
#include <set>

namespace td {
namespace deck {
namespace {

constexpr size_t kMaxSpaces = 12, kMaxPages = 20, kMaxSteps = 20, kMaxLayouts = 16, kMaxZones = 12, kMaxSets = 24, kMaxSetApps = 6;
constexpr int kLeast = 2, kMost = 8, kSpan = 4;
constexpr double kAspect = 16.0 / 9;
const char *const kMods[] = {"Mod", "Ctrl", "Alt", "Shift", "Meta"};

const std::vector<std::string> &whats(const std::string &k) {
  static const std::map<std::string, std::vector<std::string>> all = {
      {"media", {"playpause", "next", "prev", "stop"}},
      {"volume", {"up", "down", "set", "mute", "unmute", "toggle"}},
      {"mic", {"mute", "unmute", "toggle"}},
      {"bt", {"on", "off", "toggle", "connect", "disconnect", "toggleconn"}},
      {"bright", {"up", "down", "set"}},
      {"slider", {"volume", "mic", "bright", "app"}},
      {"mix", {"toggle", "mute", "unmute"}},
      {"spotify", {"play", "shuffle", "repeat"}},
      {"sys", {"lock", "sleep", "screenoff", "desktop", "switcher", "overview", "screenshot", "shotarea", "darkmode", "dnd"}},
      {"win", {"left", "right", "top", "bottom", "max", "center", "min", "full", "tl", "tr", "bl", "br", "third1", "third2", "third3", "nextdisplay", "close"}},
      {"clip", {"copy", "cut", "paste", "send"}},
      {"obs", {"record", "pause", "stream", "replay", "vcam", "scene", "mute"}},
      {"nav", {"page", "space", "next", "prev", "nextspace", "prevspace"}},
      {"widget", {"clock", "media", "cpu", "ram", "temp", "mixer", "agents", "quota", "build"}},
  };
  static const std::vector<std::string> none;
  const auto x = all.find(k);
  return x == all.end() ? none : x->second;
}

bool in(const std::vector<std::string> &l, const std::string &s) { return std::find(l.begin(), l.end(), s) != l.end(); }
bool object(const Json &v) { return v.kind() == Json::Object || v.kind() == Json::Array; } // v && typeof v === 'object'
bool array(const Json &v) { return v.kind() == Json::Array; }
bool ends(const std::string &s, std::string_view e) { return s.size() >= e.size() && s.compare(s.size() - e.size(), e.size(), e) == 0; }

std::string trim(const std::string &s) {
  static const char *const spaces[] = {" ", "\t", "\n", "\v", "\f", "\r", "\u00a0", "\u1680", "\u2000", "\u2001", "\u2002", "\u2003", "\u2004", "\u2005", "\u2006", "\u2007", "\u2008", "\u2009", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"};
  size_t a = 0, e = s.size();
  for (bool more = true; more;) {
    more = false;
    for (const char *x : spaces) {
      const size_t n = strlen(x);
      if (e - a >= n && !s.compare(a, n, x)) a += n, more = true;
      if (e - a >= n && !s.compare(e - n, n, x)) e -= n, more = true;
    }
  }
  return s.substr(a, e - a);
}

// A text without control characters (a new line and a tab may stay).
std::string str(const Json &v, size_t max) {
  if (v.kind() != Json::String) return "";
  const std::string &s = v.s();
  std::string o;
  o.reserve(std::min(s.size(), max * 3));
  for (size_t k = 0; k < s.size(); k++) {
    const uint8_t c = uint8_t(s[k]);
    if ((c < 32 && c != '\n' && c != '\t') || c == 127) continue;
    if (c == 0xc2 && k + 1 < s.size() && uint8_t(s[k + 1]) < 0xa0) {
      k++;
      continue;
    }
    o += char(c);
  }
  return js::cut(o, max);
}
std::string line(const Json &v, size_t max) {
  std::string s = str(v, max);
  for (char &c : s) if (c == '\n' || c == '\t') c = ' ';
  return s;
}
double whole(const Json &v, double lo, double hi, double other) {
  if (v.kind() == Json::Null || (v.kind() == Json::String && v.s().empty())) return other;
  const double d = toNumber(v);
  return std::isfinite(d) && d == std::floor(d) ? std::min(hi, std::max(lo, d)) : other;
}
double round(double d) { // Math.round
  const double f = std::floor(d);
  return d - f >= 0.5 ? f + 1 : f;
}
bool each(std::string_view s, size_t least, size_t most, bool (*ok)(char)) { return s.size() >= least && s.size() <= most && std::all_of(s.begin(), s.end(), ok); }
bool alnum(char c) { return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'); }
std::string idOf(const Json &v) {
  return v.kind() == Json::String && each(v.s(), 1, 40, [](char c) { return alnum(c) || c == '_' || c == '-'; }) ? v.s() : "";
}
std::string color(const Json &v) { // '#rrggbb' in small letters, or ''
  std::string s = v.s();
  if (v.kind() != Json::String || s.size() != 7 || s[0] != '#') return "";
  for (size_t k = 1; k < 7; k++) {
    if (s[k] >= 'A' && s[k] <= 'F') s[k] = char(s[k] | 32);
    if (!((s[k] >= '0' && s[k] <= '9') || (s[k] >= 'a' && s[k] <= 'f'))) return "";
  }
  return s;
}

// A Spotify link or URI: spotify:kind:id, '' if neither.
std::string spotifyUri(const Json &v) {
  const std::string s = js::truthy(v) ? js::str(v) : "";
  static const std::string site = "open.spotify.com/", app = "spotify:";
  const auto after = [&](size_t at) -> std::string {
    for (const char *k : {"track", "album", "playlist", "artist", "episode", "show"}) {
      const size_t n = strlen(k);
      if (s.compare(at, n, k) || at + n >= s.size() || (s[at + n] != '/' && s[at + n] != ':')) continue;
      const std::string id = s.substr(at + n + 1, 22);
      if (each(id, 22, 22, alnum)) return app + k + ":" + id;
    }
    return "";
  };
  for (size_t at = 0; at < s.size(); at++) {
    std::string r;
    if (!s.compare(at, site.size(), site)) {
      const size_t from = at + site.size();
      if (!s.compare(from, 5, "intl-")) {
        size_t e = from + 5;
        while (e < s.size() && ((s[e] >= 'a' && s[e] <= 'z') || s[e] == '-')) e++;
        if (e > from + 5 && e < s.size() && s[e] == '/') r = after(e + 1);
      }
      if (r.empty()) r = after(from);
    } else if (!s.compare(at, app.size(), app)) r = after(at + app.size());
    if (!r.empty()) return r;
  }
  return "";
}

std::string uniq(std::set<std::string> &ids, const char *p, const Json &v) {
  std::string id = idOf(v);
  if (id.empty()) id = newId(p);
  while (ids.count(id)) id = newId(p);
  ids.insert(id);
  return id;
}

struct Grid {
  int cols, rows;
};
int turned(int n) { return std::min(kMost, std::max(kLeast, int(round(n * kAspect)))); }
Grid fit(int n, bool portrait) { return portrait ? Grid{n, turned(n)} : Grid{turned(n), n}; }

// A page made for the other way the Deck is held is turned; a grid narrower than the screen only grows.
Grid shape(const Json &p, int cols, int rows, bool portrait, Json::List &list) {
  if (array(p["tiles"])) list = p["tiles"].list();
  if ((p["fit"].is("landscape") || p["fit"].is("portrait")) && p["fit"].is("portrait") != portrait) {
    std::swap(cols, rows);
    for (Json &t : list) {
      if (!object(t)) continue;
      const Json was = t;
      const auto put = [&](const char *k, const char *from) { was.has(from) ? t.set(k, was[from]) : t.erase(k); };
      put("x", "y"), put("y", "x"), put("w", "h"), put("h", "w");
    }
  }
  int length = portrait ? rows : cols, across = portrait ? cols : rows; // the long side, the short one
  if (length < round(across * kAspect)) length = std::min(kMost, int(round(across * kAspect)));
  if (length > across * kAspect * 1.35) across = std::min(kMost, std::max(across, int(round(length / kAspect))));
  return portrait ? Grid{across, length} : Grid{length, across};
}

// Tiles on a grid: each one inside it and on cells no earlier tile has.
Json::List placed(const Json::List &list, int cols, int rows) {
  std::set<int> taken;
  Json::List out;
  for (const Json &t : list) {
    if (!object(t)) continue;
    const double fx = numberOf(t, "x"), fy = numberOf(t, "y");
    if (!std::isfinite(fx) || !std::isfinite(fy) || fx != std::floor(fx) || fy != std::floor(fy) || fx < 0 || fy < 0 || fx >= cols || fy >= rows) continue;
    const int x = int(fx), y = int(fy);
    const int w = int(whole(t["w"], 1, std::min(kSpan, cols - x), 1)), h = int(whole(t["h"], 1, std::min(kSpan, rows - y), 1));
    std::vector<int> cells;
    for (int dx = 0; dx < w; dx++) for (int dy = 0; dy < h; dy++) cells.push_back((y + dy) * cols + x + dx);
    if (std::any_of(cells.begin(), cells.end(), [&](int c) { return taken.count(c) > 0; })) continue;
    taken.insert(cells.begin(), cells.end());
    std::string id = idOf(t["id"]), c = color(t["color"]);
    if (id.empty()) id = newId();
    out.push_back(Json{{"id", id}, {"x", x}, {"y", y}, {"w", w}, {"h", h}, {"label", line(t["label"], 40)}, {"icon", trim(line(t["icon"], 16))}, {"color", c.empty() ? "#2c2c2e" : c}, {"action", action(t["action"])}});
  }
  return out;
}

// v1 (one grid, buttons in slots) as one space of tiles.
Json fromV1(const Json &l) {
  const int cols = int(whole(l["cols"], kLeast, kMost, 4)), rows = int(whole(l["rows"], kLeast, kMost, 3));
  Json::List pages;
  for (const Json &p : l["pages"].list()) {
    if (!js::truthy(p)) {
      pages.push_back(p);
      continue;
    }
    Json::List tiles;
    if (array(p["buttons"])) for (const Json &b : p["buttons"].list()) {
      if (!js::truthy(b)) continue;
      Json t = b.kind() == Json::Object ? b : Json(std::initializer_list<std::pair<std::string, Json>>{});
      const double slot = numberOf(b, "slot");
      const Json &a = b["action"];
      const std::string what = js::str(a["what"]);
      t.set("x", std::fmod(slot, cols)), t.set("y", std::floor(slot / cols)), t.set("w", 1), t.set("h", 1);
      if (a["k"].is("page")) t.set("action", Json{{"k", "nav"}, {"what", "page"}, {"to", a["to"]}});
      else if (a["k"].is("media") && (!what.compare(0, 3, "vol") || what.find("mute") != std::string::npos))
        t.set("action", Json{{"k", "volume"}, {"what", what == "volup" ? "up" : what == "voldown" ? "down" : what == "mute" ? "toggle" : ""}});
      tiles.push_back(std::move(t));
    }
    pages.push_back(Json{{"id", p["id"]}, {"name", p["name"]}, {"cols", cols}, {"rows", rows}, {"tiles", std::move(tiles)}});
  }
  return Json{{"v", 2}, {"spaces", Json::List{Json{{"id", "deck"}, {"name", "Deck"}, {"kind", "tiles"}, {"pages", std::move(pages)}}}}};
}

// How the tiles are drawn. The defaults are the Deck as it always looked.
Json look(const Json &o) {
  const auto n = [&](const char *k, double lo, double hi, double other) {
    const Json &x = o[k];
    return x.kind() == Json::Number && std::isfinite(x.num()) ? std::min(hi, std::max(lo, x.num())) : other;
  };
  const Json &style = o["style"], &alpha = o["alpha"];
  return Json{{"style", style.is("solid") || style.is("glass") || style.is("outline") ? style : Json("solid")}, {"text", round(n("text", 0.8, 1.5, 1) * 20) / 20}, {"gap", round(n("gap", 0, 24, 8))}, {"radius", round(n("radius", 0, 28, 16))},
      {"bg", color(o["bg"])}, {"dim", round(n("dim", 0, 90, 28))}, {"alpha", alpha.kind() == Json::Number && alpha.num() >= 10 ? round(std::min(100.0, alpha.num())) : 0.0}, {"blur", round(n("blur", 0, 30, 0))}};
}

// The first layout: the media and sound everyone reaches for, the keyboard's everyday shortcuts, and the window space.
const Json &starter() {
  static const Json s = [] {
    Json o;
    Json::parse(R"({"v":2,"swipe":{"pages":true,"spaces":true},"orient":"landscape","spaces":[{"id":"deck","name":"Deck","kind":"tiles","pages":[
{"id":"main","name":"Main","cols":4,"rows":4,"tiles":[
{"id":"play","x":0,"y":0,"w":2,"h":1,"label":"Play or pause","action":{"k":"media","what":"playpause"}},
{"id":"prev","x":2,"y":0,"label":"Previous","action":{"k":"media","what":"prev"}},
{"id":"next","x":3,"y":0,"label":"Next","action":{"k":"media","what":"next"}},
{"id":"vol","x":0,"y":1,"w":2,"h":1,"label":"Volume","action":{"k":"slider","what":"volume"}},
{"id":"bright","x":2,"y":1,"w":2,"h":1,"label":"Brightness","action":{"k":"slider","what":"bright"}},
{"id":"mute","x":0,"y":2,"label":"Mute","color":"#ff3b30","action":{"k":"volume","what":"toggle"}},
{"id":"mic","x":1,"y":2,"label":"Microphone","color":"#ff9f0a","action":{"k":"mic","what":"toggle"}},
{"id":"shot","x":2,"y":2,"label":"Screenshot","color":"#5e5ce6","action":{"k":"sys","what":"shotarea"}},
{"id":"lock","x":3,"y":2,"label":"Lock","action":{"k":"sys","what":"lock"}},
{"id":"copy","x":0,"y":3,"label":"Copy","color":"#30b94d","action":{"k":"clip","what":"copy"}},
{"id":"paste","x":1,"y":3,"label":"Paste","color":"#30b94d","action":{"k":"clip","what":"paste"}},
{"id":"desk","x":2,"y":3,"label":"Desktop","color":"#0a84ff","action":{"k":"sys","what":"desktop"}},
{"id":"keys","x":3,"y":3,"label":"Shortcuts","icon":"keyboard","color":"#bf5af2","action":{"k":"nav","what":"page","to":"keys"}}]},
{"id":"keys","name":"Shortcuts","cols":4,"rows":4,"tiles":[
{"id":"esc","x":0,"y":0,"label":"Esc","action":{"k":"keys","combo":"Escape"}},
{"id":"tab","x":1,"y":0,"label":"Tab","action":{"k":"keys","combo":"Tab"}},
{"id":"undo","x":2,"y":0,"label":"Undo","action":{"k":"keys","combo":"Mod+KeyZ"}},
{"id":"redo","x":3,"y":0,"label":"Redo","action":{"k":"keys","combo":"Mod+Shift+KeyZ"}},
{"id":"up","x":1,"y":1,"label":"Up","icon":"up","action":{"k":"keys","combo":"ArrowUp"}},
{"id":"left","x":0,"y":2,"label":"Left","icon":"left","action":{"k":"keys","combo":"ArrowLeft"}},
{"id":"down","x":1,"y":2,"label":"Down","icon":"down","action":{"k":"keys","combo":"ArrowDown"}},
{"id":"right","x":2,"y":2,"label":"Right","icon":"right","action":{"k":"keys","combo":"ArrowRight"}},
{"id":"save","x":3,"y":1,"label":"Save","color":"#0a84ff","action":{"k":"keys","combo":"Mod+KeyS"}},
{"id":"find","x":3,"y":2,"label":"Find","color":"#0a84ff","action":{"k":"keys","combo":"Mod+KeyF"}},
{"id":"switch","x":0,"y":3,"w":2,"h":1,"label":"Switch apps","color":"#5e5ce6","action":{"k":"sys","what":"switcher"}},
{"id":"newtab","x":2,"y":3,"label":"New tab","color":"#0a84ff","action":{"k":"keys","combo":"Mod+KeyT"}},
{"id":"back","x":3,"y":3,"label":"Main","icon":"left","color":"#bf5af2","action":{"k":"nav","what":"page","to":"main"}}]}]},
{"id":"windows","name":"Windows","kind":"windows"}]})", o);
    return o;
  }();
  return s;
}

const Json &list(const Json &v) { // an array, or an empty one
  static const Json none = Json::List{};
  return array(v) ? v : none;
}
size_t upTo(const Json &l, size_t n) { return std::min(l.list().size(), n); }

Json windowSpace(const Json &s, const std::string &id, const std::string &name) {
  std::set<std::string> lids, sids;
  Json::List layouts, sets;
  const Json &l = list(s["layouts"]), &w = list(s["sets"]);
  for (size_t j = 0; j < upTo(l, kMaxLayouts); j++) {
    const Json &x = l.at(j);
    if (!js::truthy(x)) continue;
    const std::string lid = uniq(lids, "l", x["id"]), n = line(x["name"], 30);
    Json::List zones;
    const Json &z = list(x["zones"]);
    for (size_t k = 0; k < upTo(z, kMaxZones); k++) zones.push_back(zone(z.at(k)));
    if (!zones.empty()) layouts.push_back(Json{{"id", lid}, {"name", n.empty() ? "Layout " + std::to_string(j + 1) : n}, {"zones", std::move(zones)}});
  }
  for (size_t j = 0; j < upTo(w, kMaxSets); j++) {
    const Json &x = w.at(j), &its = list(x["items"]);
    if (!object(x)) continue;
    Json::List items;
    std::string names;
    for (size_t k = 0; k < upTo(its, kMaxSetApps); k++) {
      const Json &it = its.at(k);
      const std::string key = line(it["key"], 300), n = line(it["name"], 60);
      if (key.empty()) continue;
      names += (items.empty() ? "" : " + ") + (n.empty() ? "?" : n);
      items.push_back(Json{{"key", key}, {"name", n}, {"zone", zone(it["zone"])}});
    }
    if (items.empty()) continue;
    const std::string sid = uniq(sids, "w", x["id"]), n = line(x["name"], 60);
    sets.push_back(Json{{"id", sid}, {"name", n.empty() ? js::cut(names, 60) : n}, {"display", line(x["display"], 80)}, {"items", std::move(items)}});
  }
  return Json{{"id", id}, {"name", name}, {"kind", "windows"}, {"layouts", layouts.empty() ? starterLayouts() : Json(std::move(layouts))}, {"sets", std::move(sets)}};
}

Json tileSpace(const Json &s, const std::string &id, const std::string &name, std::set<std::string> &ids, bool portrait) {
  const char *const orient = portrait ? "portrait" : "landscape";
  Json::List pages;
  const Json &l = list(s["pages"]);
  for (size_t j = 0; j < upTo(l, kMaxPages); j++) {
    const Json &p = l.at(j);
    if (!object(p)) continue;
    Json::List t;
    const Grid g = shape(p, int(whole(p["cols"], kLeast, kMost, 4)), int(whole(p["rows"], kLeast, kMost, 4)), portrait, t);
    const std::string pid = uniq(ids, "p", p["id"]), n = line(p["name"], 30);
    pages.push_back(Json{{"id", pid}, {"name", n.empty() ? "Page " + std::to_string(j + 1) : n}, {"cols", g.cols}, {"rows", g.rows}, {"fit", orient}, {"tiles", placed(t, g.cols, g.rows)}});
  }
  if (pages.empty()) {
    const Grid g = fit(4, portrait);
    pages.push_back(Json{{"id", uniq(ids, "p", Json())}, {"name", "Page 1"}, {"cols", g.cols}, {"rows", g.rows}, {"fit", orient}, {"tiles", Json::List{}}});
  }
  return Json{{"id", id}, {"name", name}, {"kind", "tiles"}, {"pages", std::move(pages)}};
}

Json strip(const Json &a) { return local(a["k"]) ? Json{{"k", a["k"]}, {"set", !a["path"].s().empty()}} : a; }

} // namespace

const std::vector<std::string> kKinds = {"keys", "text", "macro", "media", "volume", "mic", "output", "input", "bt", "bright", "slider", "mix", "spotify", "app", "url", "open", "script", "sys", "win", "clip", "obs", "nav", "widget", "none"};
int64_t (*now)() = [] { return int64_t(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count()); };

std::string newId(const char *p) {
  static unsigned seq = 0;
  const auto base36 = [](uint64_t v) {
    std::string s;
    do s.insert(s.begin(), "0123456789abcdefghijklmnopqrstuvwxyz"[v % 36]);
    while (v /= 36);
    return s;
  };
  return p + base36(uint64_t(now())) + base36(seq++ % 1296);
}

double toNumber(const Json &v) {
  switch (v.kind()) {
  case Json::Null: return 0;
  case Json::Bool: case Json::Number: return v.num();
  case Json::Object: return NAN;
  default: break;
  }
  const std::string s = trim(js::str(v));
  if (s.empty()) return 0;
  if (s.size() > 2 && s[0] == '0') { // 0x1f, 0b1, 0o7
    const int base = (s[1] | 32) == 'x' ? 16 : (s[1] | 32) == 'b' ? 2 : (s[1] | 32) == 'o' ? 8 : 0;
    double d = 0;
    for (size_t k = 2; base && k < s.size(); k++) {
      const char c = char(s[k] | 32);
      const int n = s[k] >= '0' && s[k] <= '9' ? s[k] - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : 99;
      if (n >= base) return NAN;
      d = d * base + n;
    }
    if (base) return d;
  }
  const bool sign = s[0] == '+' || s[0] == '-', minus = s[0] == '-';
  std::string t = s.substr(sign);
  if (t == "Infinity") return minus ? -INFINITY : INFINITY;
  // As JSON has numbers, but also 007, .5 and 5.
  size_t zeros = 0;
  while (zeros + 1 < t.size() && t[zeros] == '0' && t[zeros + 1] >= '0' && t[zeros + 1] <= '9') zeros++;
  t.erase(0, zeros);
  if (t.empty() || !((t[0] >= '0' && t[0] <= '9') || t[0] == '.')) return NAN;
  const size_t dot = t.find('.');
  const auto digit = [&](size_t k) { return k < t.size() && t[k] >= '0' && t[k] <= '9'; };
  if (dot != std::string::npos) {
    if (!digit(dot + 1)) {
      if (dot == 0) return NAN;
      t.erase(dot, 1); // 5. is 5
    } else if (dot == 0) t.insert(0, "0");
  }
  Json o;
  return Json::parse(t, o) && o.kind() == Json::Number ? (minus ? -o.num() : o.num()) : NAN;
}
double numberOf(const Json &m, const char *k) { return m.has(k) ? toNumber(m[k]) : NAN; }
bool local(const Json &kind) { return kind.is("open") || kind.is("script"); }

// A shortcut, as typed or recorded: modifiers first (in a fixed order), then one key.
std::string combo(const Json &v) {
  const std::string s = js::truthy(v) ? js::str(v) : "";
  bool mods[5] = {}, any = false;
  std::string key;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find('+', at), s.size());
    const std::string p = trim(s.substr(at, e - at));
    at = e + 1;
    if (p.empty()) continue;
    const auto m = std::find(std::begin(kMods), std::end(kMods), p);
    if (m != std::end(kMods)) mods[m - kMods] = any = true;
    else if (!each(p, 1, 32, alnum) || !key.empty()) return "";
    else key = p;
  }
  if (key.empty() && !any) return "";
  std::string o;
  for (size_t k = 0; k < 5; k++) if (mods[k]) o += (o.empty() ? "" : "+") + std::string(kMods[k]);
  return key.empty() ? o : o.empty() ? key : o + "+" + key;
}
std::vector<std::string> codesOf(const std::string &c, bool mac) {
  std::vector<std::string> o;
  const std::string s = combo(c);
  for (size_t at = 0; at < s.size();) {
    const size_t e = std::min(s.find('+', at), s.size());
    const std::string p = s.substr(at, e - at);
    at = e + 1;
    o.push_back(p == "Mod" ? (mac ? "MetaLeft" : "ControlLeft") : p == "Ctrl" ? "ControlLeft" : p == "Alt" || p == "Shift" || p == "Meta" ? p + "Left" : p);
  }
  return o;
}
const char *mediaKey(const std::string &w) { return w == "next" ? "MediaTrackNext" : w == "prev" ? "MediaTrackPrevious" : w == "stop" ? "MediaStop" : "MediaPlayPause"; }

std::string url(const Json &v) {
  const std::string s = trim(str(v, 2000));
  if (s.empty()) return "";
  // A name before ':' is a scheme, unless a port follows: example.com:8080
  size_t e = 0;
  while (e < s.size() && (alnum(s[e]) || (e && strchr("+.-", s[e])))) e++;
  bool scheme = e && e < s.size() && s[e] == ':' && !(s[0] >= '0' && s[0] <= '9');
  if (scheme) {
    size_t d = e + 1;
    while (d < s.size() && s[d] >= '0' && s[d] <= '9') d++;
    if (d > e + 1 && (d == s.size() || strchr("/?#", s[d]))) scheme = false;
  }
  const auto u = ada::parse<ada::url_aggregator>(scheme ? s : "https://" + s);
  return u && (u->get_protocol() == "http:" || u->get_protocol() == "https:") ? std::string(u->get_href()) : "";
}

// owner/name, or a github.com link to it; '' if neither.
std::string repoOf(const Json &v) {
  std::string s = trim(js::truthy(v) ? js::str(v) : "");
  for (const char *p : {"https://github.com/", "http://github.com/"}) if (!s.compare(0, strlen(p), p)) {
    s.erase(0, strlen(p));
    break;
  }
  const size_t slash = s.find('/');
  if (slash == std::string::npos) return "";
  const auto ok = [](char c) { return alnum(c) || c == '_' || c == '.' || c == '-'; };
  std::string name = s.substr(slash + 1);
  if (ends(name, "/")) name.pop_back();
  if (ends(name, ".git") && name.size() > 4) name.resize(name.size() - 4);
  return each(std::string_view(s).substr(0, slash), 1, 100, ok) && each(name, 1, 100, ok) ? s.substr(0, slash + 1) + name : "";
}

// One action, in shape. What's empty while it's being set up stays: it does nothing then.
Json action(const Json &a, int depth) {
  const std::string k = a["k"].kind() == Json::String && in(kKinds, a["k"].s()) ? a["k"].s() : "none";
  const auto what = [&](const char *other) { return a["what"].kind() == Json::String && in(whats(k), a["what"].s()) ? a["what"].s() : std::string(other); };
  const auto name = [&](size_t n = 80) { return line(a["name"], n); };
  if (k == "keys") return Json{{"k", k}, {"combo", combo(a["combo"])}};
  if (k == "text") return Json{{"k", k}, {"text", str(a["text"], 4000)}, {"enter", js::truthy(a["enter"])}};
  if (k == "macro") {
    if (depth) return Json{{"k", "none"}}; // no macro inside a macro
    Json::List steps;
    const Json &l = list(a["steps"]);
    for (size_t n = 0; n < upTo(l, kMaxSteps); n++) {
      const Json &s = l.at(n);
      Json x = action(s["action"], 1);
      const Json &w = x["k"];
      if (!w.is("nav") && !w.is("widget") && !w.is("none") && !w.is("slider")) steps.push_back(Json{{"action", std::move(x)}, {"wait", whole(s["wait"], 0, 10000, 0)}});
    }
    return Json{{"k", k}, {"steps", std::move(steps)}};
  }
  if (k == "media") return Json{{"k", k}, {"what", what("playpause")}};
  if (k == "volume") return Json{{"k", k}, {"what", what("up")}, {"level", whole(a["level"], 0, 100, 50)}, {"step", whole(a["step"], 1, 25, 6)}};
  if (k == "mic") return Json{{"k", k}, {"what", what("toggle")}};
  if (k == "output" || k == "input") return Json{{"k", k}, {"id", str(a["id"], 300)}, {"name", name()}};
  if (k == "bt") return Json{{"k", k}, {"what", what("toggle")}, {"id", str(a["id"], 100)}, {"name", name()}};
  if (k == "bright") return Json{{"k", k}, {"what", what("up")}, {"level", whole(a["level"], 0, 100, 70)}, {"display", str(a["display"], 100)}};
  if (k == "slider") {
    const std::string w = what("volume");
    return w == "app" ? Json{{"k", k}, {"what", w}, {"name", name()}} : Json{{"k", k}, {"what", w}, {"display", str(a["display"], 100)}};
  }
  if (k == "mix") return Json{{"k", k}, {"what", what("toggle")}, {"name", name()}};
  if (k == "spotify") {
    const std::string w = what("play");
    return w == "play" ? Json{{"k", k}, {"what", w}, {"uri", spotifyUri(a["uri"])}, {"name", name()}} : Json{{"k", k}, {"what", w}};
  }
  if (k == "app") return Json{{"k", k}, {"id", str(a["id"], 500)}, {"name", name()}};
  if (k == "url") return Json{{"k", k}, {"url", url(a["url"])}};
  if (k == "open" || k == "script") return Json{{"k", k}, {"path", trim(str(a["path"], 2000))}};
  if (k == "sys") return Json{{"k", k}, {"what", what("lock")}};
  if (k == "win") return Json{{"k", k}, {"what", what("max")}};
  if (k == "clip") return Json{{"k", k}, {"what", what("copy")}};
  if (k == "obs") {
    const std::string w = what("record");
    return w == "scene" || w == "mute" ? Json{{"k", k}, {"what", w}, {"name", name(120)}} : Json{{"k", k}, {"what", w}};
  }
  if (k == "nav") {
    const std::string w = what("next");
    return w == "page" || w == "space" ? Json{{"k", k}, {"what", w}, {"to", idOf(a["to"])}} : Json{{"k", k}, {"what", w}};
  }
  if (k == "widget") {
    const std::string w = what("clock");
    if (w == "agents" || w == "quota") return Json{{"k", k}, {"what", w}, {"tool", a["tool"].is("claude") || a["tool"].is("codex") ? a["tool"] : Json("")}};
    if (w == "build") return Json{{"k", k}, {"what", w}, {"repo", repoOf(a["repo"])}, {"branch", trim(line(a["branch"], 100))}};
    return Json{{"k", k}, {"what", w}};
  }
  return Json{{"k", "none"}};
}

Json zone(const Json &z) {
  if ((z.kind() == Json::Bool || z.kind() == Json::Number) && !z) return Json{{"x", 0}, {"y", 0}, {"w", 1}, {"h", 1}}; // false and 0 count as 0 there
  const double x = whole(z["x"], 0, kZoneGrid - 1, 0), y = whole(z["y"], 0, kZoneGrid - 1, 0);
  return Json{{"x", x}, {"y", y}, {"w", whole(z["w"], 1, kZoneGrid - x, kZoneGrid - x)}, {"h", whole(z["h"], 1, kZoneGrid - y, kZoneGrid - y)}};
}

Json starterLayouts() {
  static const Json l = [] {
    Json o;
    Json::parse(R"([{"id":"full","name":"Full","zones":[{"x":0,"y":0,"w":12,"h":12}]},
{"id":"halves","name":"Halves","zones":[{"x":0,"y":0,"w":6,"h":12},{"x":6,"y":0,"w":6,"h":12}]},
{"id":"thirds","name":"Thirds","zones":[{"x":0,"y":0,"w":4,"h":12},{"x":4,"y":0,"w":4,"h":12},{"x":8,"y":0,"w":4,"h":12}]},
{"id":"focus","name":"Main and side","zones":[{"x":0,"y":0,"w":8,"h":12},{"x":8,"y":0,"w":4,"h":12}]},
{"id":"quarters","name":"Quarters","zones":[{"x":0,"y":0,"w":6,"h":6},{"x":6,"y":0,"w":6,"h":6},{"x":0,"y":6,"w":6,"h":6},{"x":6,"y":6,"w":6,"h":6}]},
{"id":"center","name":"Centered","zones":[{"x":2,"y":1,"w":8,"h":10}]}])", o);
    return o;
  }();
  return l;
}

Json normalize(const Json &l) {
  const Json v1 = !array(l["spaces"]) && array(l["pages"]) ? fromV1(l) : Json();
  const Json &src = v1.kind() == Json::Null ? l : v1;
  const bool portrait = src["orient"].is("portrait");
  std::set<std::string> ids;
  Json::List spaces;
  const Json &from = list(src["spaces"]);
  for (size_t k = 0; k < upTo(from, kMaxSpaces); k++) {
    const Json &s = from.at(k);
    if (!object(s)) continue;
    const std::string id = uniq(ids, "s", s["id"]);
    std::string name = line(s["name"], 30);
    if (name.empty()) name = "Space " + std::to_string(k + 1);
    spaces.push_back(s["kind"].is("windows") ? windowSpace(s, id, name) : tileSpace(s, id, name, ids, portrait));
  }
  if (spaces.empty()) return normalize(starter());
  // Navigate to a page or space that's gone: no target, the tile stays to be pointed elsewhere.
  for (Json &s : spaces) if (s.has("pages")) for (Json &p : s.ref("pages").items()) for (Json &t : p.ref("tiles").items()) {
    Json &a = t.ref("action");
    if (a["k"].is("nav") && (a["what"].is("page") || a["what"].is("space")) && !ids.count(a["to"].s())) a.set("to", "");
  }
  const auto off = [&](const char *k) { return src["swipe"][k].kind() == Json::Bool && !src["swipe"][k]; };
  return Json{{"v", 2}, {"swipe", Json{{"pages", !off("pages")}, {"spaces", !off("spaces")}}}, {"orient", portrait ? "portrait" : "landscape"}, {"look", look(src["look"])}, {"spaces", std::move(spaces)}};
}

// What a device gets: no paths (it shows their tile's label and icon only).
Json forDevice(const Json &l, bool windows) {
  Json out = normalize(l);
  Json::List &spaces = out.ref("spaces").items();
  for (Json &s : spaces) if (s.has("pages")) for (Json &p : s.ref("pages").items()) for (Json &t : p.ref("tiles").items()) {
    Json &a = t.ref("action");
    a = strip(a);
    if (a["k"].is("macro")) for (Json &x : a.ref("steps").items()) x.set("action", strip(x["action"]));
  }
  if (!windows) spaces.erase(std::remove_if(spaces.begin(), spaces.end(), [](const Json &s) { return s["kind"].is("windows"); }), spaces.end());
  if (spaces.empty()) spaces.push_back(Json{{"id", "deck"}, {"name", "Deck"}, {"kind", "tiles"}, {"pages", Json::List{Json{{"id", "main"}, {"name", "Page 1"}, {"cols", 4}, {"rows", 4}, {"tiles", Json::List{}}}}}});
  return out;
}

// A layout edited on a device, onto the one kept here: a tile that opens a path keeps this computer's; a new one from the
// device can't have one. A window space the device didn't get stays.
Json fromDevice(const Json &kept, const Json &incoming) {
  const Json old = normalize(kept);
  std::map<std::string, const Json *> mine;
  tiles(old, [&](const Json &t) { return mine[t["id"].s()] = &t["action"], false; });
  Json n = incoming;
  if (array(n["spaces"])) {
    Json::List &spaces = n.ref("spaces").items();
    for (Json &s : spaces) if (array(s["pages"])) for (Json &p : s.ref("pages").items()) if (array(p["tiles"])) for (Json &t : p.ref("tiles").items()) {
      if (!js::truthy(t["action"])) continue;
      const auto m = t["id"].kind() == Json::String ? mine.find(t["id"].s()) : mine.end();
      const Json a = t["action"];
      if (a["k"].is("macro")) { // its steps may hold paths: only edited here
        Json::List steps;
        if (m != mine.end() && (*m->second)["k"].is("macro")) {
          t.set("action", *m->second);
          continue;
        }
        for (const Json &x : list(a["steps"]).list()) if (js::truthy(x["action"]) && !local(x["action"]["k"])) steps.push_back(x);
        t.set("action", Json{{"k", "macro"}, {"steps", std::move(steps)}});
      } else if (local(a["k"])) t.set("action", m != mine.end() && (*m->second)["k"].is(a["k"].s()) ? *m->second : Json{{"k", a["k"]}});
    }
    for (const Json &s : old["spaces"].list())
      if (s["kind"].is("windows") && std::none_of(spaces.begin(), spaces.end(), [&](const Json &x) { return x["id"].is(s["id"].s()); })) spaces.push_back(s);
  }
  return normalize(n);
}

bool tiles(const Json &l, const std::function<bool(const Json &)> &fn) {
  for (const Json &s : l["spaces"].list()) for (const Json &p : s["pages"].list()) for (const Json &t : p["tiles"].list()) if (fn(t)) return true;
  return false;
}
const Json *find(const Json &l, const std::string &id) {
  const Json *o = nullptr;
  tiles(l, [&](const Json &t) { return t["id"].is(id) ? (o = &t, true) : false; });
  return o;
}
bool uses(const Json &l, const char *kind) {
  return tiles(l, [&](const Json &t) {
    const Json &a = t["action"];
    if (a["k"].is(kind)) return true;
    const Json::List &s = a["steps"].list();
    return a["k"].is("macro") && std::any_of(s.begin(), s.end(), [&](const Json &x) { return x["action"]["k"].is(kind); });
  });
}
std::vector<Json> widgets(const Json &l) {
  std::vector<Json> o;
  tiles(l, [&](const Json &t) {
    if (t["action"]["k"].is("widget")) o.push_back(t["action"]);
    return false;
  });
  return o;
}

} // namespace deck
} // namespace td
