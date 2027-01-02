// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugmodel.h"
#include <climits>
#include <set>

namespace td::plug {

namespace {

bool lower(char c) { return c >= 'a' && c <= 'z'; }
bool digit(char c) { return c >= '0' && c <= '9'; }
bool alpha(char c) { return lower(c) || (c >= 'A' && c <= 'Z'); }
bool word(char c) { return alpha(c) || digit(c) || c == '_'; } // \w
template <class F> bool shape(std::string_view s, size_t least, size_t most, F ok) { return s.size() >= least && s.size() <= most && std::all_of(s.begin(), s.end(), ok); }
bool starts(const std::string &s, const char *with) { return s.rfind(with, 0) == 0; }

size_t space(std::string_view s, size_t at) { // how long the one there is; 0: none
  const uint8_t c = uint8_t(s[at]);
  if (c == ' ' || (c >= 9 && c <= 13)) return 1;
  const std::string_view r = s.substr(at);
  if (r.substr(0, 2) == "\xc2\xa0") return 2;
  if (r.size() < 3) return 0;
  const uint32_t u = uint32_t(c & 15) << 12 | uint32_t(uint8_t(r[1]) & 63) << 6 | (uint8_t(r[2]) & 63);
  return c >= 0xe0 && c < 0xf0 && (u == 0x1680 || (u >= 0x2000 && u <= 0x200a) || u == 0x2028 || u == 0x2029 || u == 0x202f || u == 0x205f || u == 0x3000 || u == 0xfeff) ? 3 : 0;
}

Json object() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
Json array() { return Json(Json::List{}); }
bool text(const Json &v) { return v.kind() == Json::String; }
bool finite(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()); }
bool some(const Json &v) { return v.kind() == Json::Object || v.kind() == Json::Array; } // v && typeof v === 'object'
template <class F> bool any(const Json &list, F f) { return std::any_of(list.list().begin(), list.list().end(), f); }
bool in(const Json &list, const std::string &s) { return any(list, [&](const Json &x) { return x.is(s); }); }
double between(double lo, double v, double hi) { return std::min(hi, std::max(lo, v)); }
double rounded(double v) { return std::floor(v + 0.5); } // Math.round

bool hex6(const Json &v) { return text(v) && v.s().size() == 7 && v.s()[0] == '#' && shape(v.s().substr(1), 6, 6, [](char c) { return digit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'); }); }
std::string lowered(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
Json smalls(const Json &list) {
  Json o = array();
  for (const Json &c : list.list()) o.push(lowered(c.s()));
  return o;
}
Json or_(std::string a, const std::string &b) { return Json(a.empty() ? b : std::move(a)); }

// Colours to pick from.
Json colors(const Json &list) {
  Json o = array();
  for (size_t k = 0; k < std::min<size_t>(12, list.list().size()); k++) {
    const Json &x = list.at(k), &v = x["value"];
    if (!text(v) || v.s().empty()) continue;
    Json c{{"value", hex6(v) ? lowered(v.s()) : js::cut(v.s(), 40)}, {"label", or_(str(x["label"], 60), js::cut(v.s(), 40))}, {"color", hex6(x["color"]) ? x["color"] : hex6(v) ? v : Json("")}};
    const size_t n = x["colors"].list().size();
    if (n > 1 && n < 7 && !any(x["colors"], [](const Json &y) { return !hex6(y); })) c.set("colors", smalls(x["colors"]));
    o.push(std::move(c));
  }
  return o;
}
std::string colorOf(const Json &list, const Json &v) {
  return !text(v) ? "" : hex6(v) ? lowered(v.s()) : any(list, [&](const Json &x) { return x["value"].is(v.s()); }) ? v.s() : "";
}

Json setting(const Json &s) {
  const std::string &key = s["key"].s(), &type = s["type"].s();
  if (!text(s["key"]) || !shape(key, 1, 40, word) || !alpha(key[0]) || !text(s["type"])) return Json();
  Json o{{"key", key}, {"type", type}, {"label", or_(str(s["label"], 80), key)}, {"hint", str(s["hint"], 300)}};
  if (type == "bool") o.set("default", s["default"].yes());
  else if (type == "text") {
    const double n = number(s["max"]), max = between(1, std::isnan(n) || n == 0 ? 200 : n, 2000);
    o.set("max", max), o.set("default", str(s["default"], size_t(max)));
  } else if (type == "number") {
    const double lo = finite(s["min"]) ? s["min"].num() : 0, hi = finite(s["max"]) ? s["max"].num() : 1e9;
    if (hi < lo) return Json();
    o.set("min", lo), o.set("max", hi), o.set("default", between(lo, finite(s["default"]) ? s["default"].num() : lo, hi));
  } else if (type == "choice") {
    Json l = array();
    for (size_t k = 0; k < std::min<size_t>(20, s["options"].list().size()); k++) {
      const Json &x = s["options"].at(k);
      if (text(x["value"])) l.push(Json{{"value", js::cut(x["value"].s(), 40)}, {"label", or_(str(x["label"], 60), x["value"].s())}});
    }
    if (l.list().empty()) return Json();
    const bool has = text(s["default"]) && any(l, [&](const Json &x) { return x["value"].is(s["default"].s()); });
    const Json first = l.at(0)["value"];
    o.set("options", std::move(l)), o.set("default", has ? s["default"] : first);
  } else if (type == "color") {
    Json l = colors(s["options"]);
    const std::string c = colorOf(l, s["default"]);
    const Json first = l.list().empty() ? Json("#0a84ff") : l.at(0)["value"];
    o.set("options", std::move(l)), o.set("default", c.empty() ? first : Json(c));
  } else return Json();
  return o;
}

// ---- what a plugin adds to TwinDesk's window ----

bool contribId(const Json &v) { return text(v) && shape(v.s(), 1, 20, [](char c) { return lower(c) || digit(c) || c == '-'; }) && lower(v.s()[0]); }
bool pageId(const Json &v) { return text(v) && shape(v.s(), 1, 40, [](char c) { return lower(c) || digit(c) || c == '-'; }) && lower(v.s()[0]); }
// A name in the window: {me} and {name} would be filled in as TwinDesk's own names are.
std::string bare(std::string s) {
  s.erase(std::remove_if(s.begin(), s.end(), [](char c) { return c == '{' || c == '}'; }), s.end());
  return s;
}
std::string title(const Json &v, size_t max) { return text(v) ? str(bare(v.s()), max) : ""; }

double lum(const std::string &hex) {
  static const double part[] = {0.2126, 0.7152, 0.0722};
  double n = 0;
  for (size_t k = 0; k < 3; k++) {
    const double c = double(strtol(hex.substr(1 + 2 * k, 2).c_str(), nullptr, 16)) / 255;
    n += (c <= 0.04045 ? c / 12.92 : std::pow((c + 0.055) / 1.055, 2.4)) * part[k];
  }
  return n;
}
double contrast(const std::string &a, const std::string &b) {
  const double x = lum(a), y = lum(b);
  return (std::max(x, y) + 0.05) / (std::min(x, y) + 0.05);
}
std::string fixed1(double d) { // toFixed(1), whatever the computer's language is
  const long n = long(std::floor(d * 10 + 0.5));
  return std::to_string(n / 10) + "." + std::to_string(n % 10);
}

constexpr const char *kShades[] = {"background", "card", "text", "accent", "sidebar", "control", "muted", "good", "warn", "bad"}; // the first four: needed
std::string themes(const Json &list, Json &out) { // what's wrong
  const auto bad = [](const std::string &why) { return "contributes.themes: " + why; };
  if (list.kind() != Json::Array || list.list().size() > 8) return bad("a list of up to 8");
  out = array();
  for (const Json &x : list.list()) {
    const std::string &id = x["id"].s();
    if (!contribId(x["id"]) || any(out, [&](const Json &o) { return o["id"].is(id); })) return bad("each needs an id of its own, 1–20 lowercase letters, digits and dashes");
    Json o{{"id", id}, {"name", title(x["name"], 40)}, {"radius", finite(x["radius"]) ? between(0, rounded(x["radius"].num()), 24) : 10}};
    if (!o["name"]) return bad(id + ": name");
    if (x.has("base")) {
      if (!x["base"].is("glass") && !x["base"].is("simple")) return bad(id + ".base: glass, simple, or none");
      o.set("base", x["base"]);
    }
    for (const char *k : {"light", "dark"}) {
      const Json &c = x[k];
      Json made = object();
      for (size_t i = 0; i < std::size(kShades); i++) {
        if (c.has(kShades[i]) ? !hex6(c[kShades[i]]) : i < 4) return bad(id + "." + k + "." + kShades[i] + ": a colour like #1e1e1f");
        if (c.has(kShades[i])) made.set(kShades[i], lowered(c[kShades[i]].s()));
      }
      struct Pair {
        const char *a, *b;
        double least;
        const char *say;
      };
      for (const Pair &p : {Pair{"text", "background", 4.5, "4.5"}, {"text", "card", 4.5, "4.5"}, {"text", "sidebar", 4.5, "4.5"}, {"text", "control", 4.5, "4.5"}, {"muted", "card", 4.5, "4.5"}, {"accent", "card", 3, "3"}}) {
        if (!made.has(p.a) || !made.has(p.b)) continue;
        const double n = contrast(made[p.a].s(), made[p.b].s());
        if (n < p.least) return bad(id + "." + k + ": " + p.a + " can’t be read on " + p.b + " (contrast " + fixed1(n) + ", at least " + p.say + ")");
      }
      o.set(k, std::move(made));
    }
    if (x.has("colors")) {
      if (x["colors"].list().size() != 3 || any(x["colors"], [](const Json &c) { return !hex6(c); })) return bad(id + ".colors: three colours");
      o.set("colors", smalls(x["colors"]));
    }
    if (x.has("accents")) {
      if (x["accents"].kind() != Json::Array || x["accents"].list().size() > 12) return bad(id + ".accents: a list of up to 12");
      Json l = array();
      for (const Json &a : x["accents"].list()) {
        Json n{{"id", a["id"]}, {"name", title(a["name"], 40)}};
        if (!contribId(a["id"]) || !n["name"] || any(l, [&](const Json &y) { return y["id"].is(a["id"].s()); })) return bad(id + ".accents: each needs a name, and an id of its own");
        for (const char *k : {"light", "dark"}) {
          const std::string at = id + ".accents." + a["id"].s() + "." + k;
          if (!hex6(a[k])) return bad(at + ": a colour like #1e1e1f");
          if (const double c = contrast(a[k].s(), o[k]["card"].s()); c < 3) return bad(at + ": can’t be read on card (contrast " + fixed1(c) + ", at least 3)");
          n.set(k, lowered(a[k].s()));
        }
        l.push(std::move(n));
      }
      if (!l.list().empty()) o.set("accents", std::move(l));
    }
    out.push(std::move(o));
  }
  return "";
}

// An icon of its own for the sidebar: SVG path data.
Json drawing(const Json &v) {
  Json o;
  for (const char *k : {"line", "fill"}) {
    const std::string &s = v[k].s();
    if (text(v[k]) && s.size() <= 1500 && !s.empty() && (s[0] == 'M' || s[0] == 'm') && std::all_of(s.begin(), s.end(), [](char c) { return digit(c) || (c && strchr("MmLlHhVvCcSsQqTtAaZz .,-", c)); })) o.set(k, s);
  }
  return o;
}
std::string contributes(const Json &raw, const std::string &name, Json &out) { // what's wrong
  static const std::set<std::string> icons = {"folder", "apps", "deck", "explore", "overview", "display", "phone", "multi", "link", "globe", "cursor", "keyboard", "remote",
      "message", "call", "bell", "photo", "camera", "audio", "files", "doc", "clipboard", "activity", "terminal", "rezume", "pin", "general"}; // navlayout.js
  if (raw.kind() == Json::Null) return "";
  if (raw.kind() != Json::Object) return "contributes: an object of pages, cards, general and themes";
  Json o{{"pages", array()}, {"cards", array()}, {"general", array()}};
  bool has = false;
  if (raw.has("themes")) {
    Json l;
    if (std::string why = themes(raw["themes"], l); !why.empty()) return why;
    if (!l.list().empty()) o.set("themes", std::move(l)), has = true;
  }
  struct Kind {
    std::string name;
    size_t max;
  };
  for (const Kind &kind : {Kind{"pages", 8}, {"cards", 20}, {"general", 8}}) {
    if (!raw.has(kind.name)) continue;
    const Json &list = raw[kind.name];
    if (list.kind() != Json::Array || list.list().size() > kind.max) return "contributes." + kind.name + ": a list of up to " + std::to_string(kind.max);
    std::set<std::string> ids;
    for (const Json &x : list.list()) {
      if (!contribId(x["id"]) || !ids.insert(x["id"].s()).second) return "contributes." + kind.name + ": each needs an id of its own, 1–20 lowercase letters, digits and dashes";
      Json one{{"id", x["id"]}, {"title", or_(title(x["title"], 40), name)}};
      if (kind.name == "pages") {
        one.set("desc", title(x["desc"], 300));
        const Json own = drawing(x["icon"]);
        one.set("icon", text(x["icon"]) && icons.count(x["icon"].s()) ? x["icon"] : own ? own : Json("apps"));
        one.set("color", hex6(x["color"]) ? x["color"] : Json("#6e6e73"));
        if (x.has("html")) {
          if (!inside(x["html"], ".html")) return "contributes.pages: html is an .html file inside the plugin";
          one.set("html", x["html"]);
        }
      } else if (kind.name == "cards") {
        if (!pageId(x["page"])) return "contributes.cards: page is the id of a TwinDesk page";
        one.set("page", x["page"]);
        if (pageId(x["tab"])) one.set("tab", x["tab"]);
      }
      o.ref(kind.name).push(std::move(one)), has = true;
    }
  }
  if (has) out = std::move(o);
  return "";
}

bool versionParts(const std::string &s, double out[3]) {
  size_t at = 0;
  for (int k = 0; k < 3; k++) {
    const size_t was = at;
    double n = 0;
    while (at < s.size() && digit(s[at])) n = n * 10 + (s[at++] - '0');
    if (at == was) return false;
    out[k] = n;
    if (k < 2 && (at >= s.size() || s[at++] != '.')) return false;
  }
  return at == s.size() || (s[at] == '-' && at + 1 < s.size() && std::all_of(s.begin() + long(at) + 1, s.end(), [](char c) { return alpha(c) || digit(c) || c == '.' || c == '-'; }));
}
size_t dotted(const std::string &s, size_t at, std::string &out) { // \d+(?:\.\d+){0,2} from there, filled up to three; where it ends, 0: it isn't one
  int n = 0;
  size_t end = 0;
  for (size_t k = at; n < 3; k++) {
    const size_t was = k;
    while (k < s.size() && digit(s[k])) k++;
    if (k == was) break;
    out += (n++ ? "." : "") + s.substr(was, k - was), end = k;
    if (k >= s.size() || s[k] != '.') break;
  }
  if (!n) return 0;
  for (; n < 3; n++) out += ".0";
  return end;
}

} // namespace

const std::vector<Cap> &caps() {
  static const std::vector<Cap> l = {
      {"peer", "Communicate with this plugin on your other computers", false},
      {"notify", "Show notifications", false},
      {"open", "Open links and files", false},
      {"files", "Access files you select", false},
      {"clipboard", "Read and change the clipboard", false},
      {"devices", "View your connected devices", false},
      {"actions", "Perform actions on this computer and your phones: apps, files, scripts, key presses, sound and windows", false},
      {"events", "Receive events: devices, calls, notifications, messages, battery, the active app and clipboard changes", false},
      {"phone", "Access your phones: notifications, messages, calls, photos, files, media and apps, where enabled", false},
      {"control", "View and change TwinDesk’s settings, and send files and the clipboard", false},
      {"computer", "View and change this computer’s sound, playing media, brightness, Bluetooth, windows and apps", false},
      {"confirm", "Ask for your confirmation", false},
      {"shortcuts", "Register keyboard shortcuts that work in every app", false},
      {"window", "Open its own windows", false},
      {"phonewindow", "Read and send keyboard, mouse and touch input in your phone’s windows", false},
      {"crossing", "Change the animation shown when the pointer crosses to another computer", false},
      {"flick", "Change the animation shown when files are dragged or flicked to another device, with their names and small pictures", false},
      {"screen", "See this computer’s screen, once you allow it", true},
      {"input", "Use this computer’s mouse and keyboard, once you allow it", true},
      {"trackpad", "Use the edges of this computer’s trackpad as sliders", false},
      {"net", "Access the local network or the internet", false},
      {"exec", "Run programs on this computer", false},
  };
  return l;
}
const Cap *cap(const std::string &id) {
  for (const Cap &c : caps()) if (id == c.id) return &c;
  return nullptr;
}

std::string trim(const std::string &s) {
  size_t a = 0, b = s.size();
  while (a < b) {
    const size_t n = space(s, a);
    if (!n) break;
    a += n;
  }
  while (b > a) {
    size_t k = b - 1;
    while (k > a && (uint8_t(s[k]) & 0xc0) == 0x80) k--;
    if (space(s, k) != b - k) break;
    b = k;
  }
  return s.substr(a, b - a);
}
std::string str(const Json &v, size_t max) { return text(v) ? js::cut(trim(v.s()), max) : ""; }
double number(const Json &v) {
  if (v.kind() == Json::Number || v.kind() == Json::Bool) return v.num();
  if (v.kind() != Json::String && v.kind() != Json::Array) return std::nan("");
  std::string s = trim(js::str(v));
  if (s.empty()) return 0;
  if (s.size() > 2 && s[0] == '0' && (s[1] == 'x' || s[1] == 'X')) return shape(s.substr(2), 1, 13, [](char c) { return isxdigit(uint8_t(c)) != 0; }) ? double(strtoull(s.c_str() + 2, nullptr, 16)) : std::nan("");
  const bool minus = s[0] == '-';
  if (s[0] == '+' || minus) s.erase(0, 1);
  while (s.size() > 1 && s[0] == '0' && digit(s[1])) s.erase(0, 1);
  if (!s.empty() && s[0] == '.') s = s.size() > 1 && digit(s[1]) ? "0" + s : "x";
  if (const size_t dot = s.find('.'); dot != std::string::npos && dot && digit(s[dot - 1]) && (dot + 1 == s.size() || !digit(s[dot + 1]))) s.erase(dot, 1);
  Json n;
  if (s.empty() || !digit(s[0]) || !Json::parse(s, n)) return std::nan("");
  return minus ? -n.num() : n.num();
}
bool isObj(const Json &v) { return v.kind() == Json::Object; }
bool whole(const Json &v) { return finite(v) && v.num() == std::floor(v.num()) && std::fabs(v.num()) <= 9007199254740991.0; }
bool isId(const std::string &s) { return shape(s, 2, 40, [](char c) { return lower(c) || digit(c) || c == '-'; }) && lower(s[0]); }
bool isOp(const std::string &s) { return shape(s, 1, 64, [](char c) { return word(c) || c == '.' || c == '-'; }) && alpha(s[0]); }
bool isVersion(const std::string &s) {
  double n[3];
  return versionParts(s, n);
}

int compare(const std::string &a, const std::string &b) {
  double x[3], y[3];
  const bool p = versionParts(a, x), q = versionParts(b, y);
  if (!p || !q) return !p && !q ? 0 : !p ? -1 : 1;
  for (int k = 0; k < 3; k++) if (x[k] != y[k]) return x[k] < y[k] ? -1 : 1;
  return 0;
}
bool satisfies(const std::string &version, const std::string &range) {
  if (range.empty()) return true;
  std::vector<std::string> parts(1);
  const std::string r = trim(range);
  for (size_t k = 0; k < r.size();) {
    if (const size_t n = space(r, k)) {
      if (!parts.back().empty()) parts.emplace_back();
      k += n;
    } else parts.back() += r[k++];
  }
  if (parts.size() > 2) return false;
  return std::all_of(parts.begin(), parts.end(), [&](const std::string &p) {
    const bool least = starts(p, ">=");
    std::string v;
    if ((!least && !starts(p, "<")) || dotted(p, least ? 2 : 1, v) != p.size()) return false;
    const int c = compare(version, v);
    return least ? c >= 0 : c < 0;
  });
}
std::string from(const std::string &range) {
  for (size_t at = 0; (at = range.find(">=", at)) != std::string::npos; at++) {
    std::string v;
    if (dotted(range, at + 2, v)) return v;
  }
  return "";
}
bool inside(const Json &v, const char *ending) {
  const std::string &s = v.s(), e = ending;
  if (!text(v) || s.size() > 200 || s.size() < e.size() || s.compare(s.size() - e.size(), e.size(), e) != 0 || !word(s[0]) || !std::all_of(s.begin(), s.end(), [](char c) { return word(c) || c == '.' || c == '/' || c == '-'; })) return false;
  for (size_t at = 0; at <= s.size();) {
    const size_t to = std::min(s.find('/', at), s.size());
    const std::string part = s.substr(at, to - at);
    if (part.empty() || part == "." || part == "..") return false;
    at = to + 1;
  }
  return true;
}
bool onlyThemes(const Json &m) { return !m["main"] && m["contributes"].has("themes"); }
bool asksFor(const Json &m, const std::string &c) { return in(m["needs"], c) || in(m["wants"], c); }

Checked manifest(const Json &raw) {
  const auto bad = [](std::string why) { return Checked{Json(), std::move(why)}; };
  static const std::vector<std::string> systems = {"mac", "win", "linux"}, uses = {"notify", "voice", "record", "motion", "clipboard", "share", "open"};
  if (!isObj(raw)) return bad("not a JSON object");
  if (!text(raw["id"]) || !isId(raw["id"].s())) return bad("id: 2–40 lowercase letters, digits and dashes, starting with a letter");
  if (!text(raw["version"]) || !isVersion(raw["version"].s())) return bad("version: like 1.0.0");
  const std::string name = str(raw["name"], 60);
  if (name.empty()) return bad("name");
  Json con;
  if (std::string why = contributes(raw["contributes"], bare(name), con); !why.empty()) return bad(why);
  const Json main = js::truthy(raw["main"]) ? raw["main"] : Json(con.has("themes") && !js::truthy(raw["page"]) ? "" : "main.js");
  if (js::truthy(main) && !inside(main, ".js")) return bad("main: a .js file inside the plugin");
  const Json &eng = raw["engines"];
  if (eng.has("api") && !eng["api"].is(kApi)) return bad("engines.api: this TwinDesk has plugin API " + std::to_string(kApi));
  Json platforms = array();
  if (raw["platforms"].kind() == Json::Array) {
    for (const Json &p : raw["platforms"].list()) if (text(p) && std::count(systems.begin(), systems.end(), p.s())) platforms.push(p);
  } else for (const auto &p : systems) platforms.push(p);
  if (platforms.list().empty()) return bad("platforms: mac, win and/or linux");
  std::string odd;
  bool strange = false;
  for (const Json &c : raw["needs"].list()) if (!c.is("page") && !(text(c) && cap(c.s()))) odd += (strange ? ", " : "") + js::str(c), strange = true;
  if (strange) return bad("needs: this TwinDesk doesn’t give " + js::cut(odd, 100));
  const auto capsOf = [](const Json &v) {
    Json o = array();
    for (const Json &c : v.list()) if (text(c) && cap(c.s()) && !in(o, c.s())) o.push(c);
    return o;
  };
  const Json needs = capsOf(raw["needs"]);
  Json wants = array();
  const Json wanted = capsOf(raw["wants"]);
  for (const Json &c : wanted.list()) if (!in(needs, c.s())) wants.push(c);
  Json page, phone;
  if (const Json &p = raw["page"]; some(p)) {
    page = Json{{"title", or_(str(p["title"], 40), name)}, {"desc", str(p["desc"], 300)}};
    if (p.has("html")) {
      if (!inside(p["html"], ".html")) return bad("page.html: an .html file inside the plugin");
      page.set("html", p["html"]);
    }
  }
  if (const Json &p = raw["phone"]; some(p)) {
    if (!inside(p["html"], ".html") || p["html"].s().find('/') == std::string::npos) return bad("phone.html: an .html file in a folder of the plugin");
    Json u = array();
    for (const auto &x : uses) if (in(p["uses"], x)) u.push(x);
    phone = Json{{"title", or_(str(p["title"], 40), name)}, {"desc", str(p["desc"], 200)}, {"html", p["html"]}, {"uses", std::move(u)}, {"away", p["away"].yes()}};
    if (p["scene"].yes()) phone.set("scene", true);
  }
  Json sets = array();
  std::set<std::string> keys;
  for (size_t k = 0; k < std::min<size_t>(80, raw["settings"].list().size()); k++) {
    Json s = setting(raw["settings"].at(k));
    if (!isObj(s)) continue;
    keys.insert(s["key"].s());
    sets.push(std::move(s));
  }
  if (keys.size() != sets.list().size()) return bad("settings: two with the same key");
  return {Json{{"id", raw["id"]}, {"name", name}, {"version", raw["version"]}, {"main", main}, {"platforms", platforms}, {"needs", needs}, {"wants", wants}, {"page", page}, {"phone", phone}, {"contributes", con}, {"settings", sets},
              {"description", str(raw["description"], 300)}, {"author", str(raw["author"], 100)}, {"license", str(raw["license"], 40)},
              {"homepage", starts(raw["homepage"].s(), "https://") ? str(raw["homepage"], 300) : ""}, {"twindesk", str(eng["twindesk"], 40)}},
      ""};
}

std::string fit(const Json &m, const std::string &system, const std::string &version) {
  if (!in(m["platforms"], system)) return "Not made for " + (system == "mac" ? "Mac" : system == "win" ? "Windows" : system == "linux" ? "Linux" : system);
  const std::string &range = m["twindesk"].s(), first = from(range);
  if (range.empty() || satisfies(version, range)) return "";
  return !first.empty() && !satisfies(version, ">=" + first) ? "Requires TwinDesk " + first + " or later" : "Not made for this version of TwinDesk";
}

Json value(const Json &d, const Json &v) {
  const std::string &type = d["type"].s();
  if (type == "bool") return v.kind() == Json::Bool ? v : d["default"];
  if (type == "text") return text(v) ? Json(js::cut(v.s(), size_t(d["max"].num()))) : d["default"];
  if (type == "number") {
    const double n = text(v) && v.s().empty() ? std::nan("") : number(v);
    return std::isfinite(n) ? Json(between(d["min"].num(), n, d["max"].num())) : d["default"];
  }
  if (type == "color") {
    const std::string c = colorOf(d["options"], v);
    return c.empty() ? d["default"] : Json(c);
  }
  return any(d["options"], [&](const Json &o) { return text(v) && o["value"].is(v.s()); }) ? v : d["default"];
}
Json settings(const Json &m, const Json &saved) {
  Json o = object();
  for (const Json &d : m["settings"].list()) o.set(d["key"].s(), value(d, saved[d["key"].s()]));
  return o;
}
Json changed(const Json &m, const Json &saved, const Json &partial) {
  Json o = settings(m, saved);
  for (const Json &d : m["settings"].list()) if (const std::string &k = d["key"].s(); partial.has(k)) o.set(k, value(d, partial[k]));
  return o;
}

// ---- a page as a plugin describes it. Text only: everything else is dropped. ----

namespace {

constexpr size_t kIcon = (32 * 1024 + 2) / 3 * 4 + 30, kList = 1000;

std::string kind(const Json &v) { return v.is("good") || v.is("warn") || v.is("bad") ? v.s() : ""; }
double num(const Json &v, double other) { return finite(v) ? v.num() : other; }
Json scalar(const Json &v) { return v.kind() == Json::Bool || finite(v) ? v : text(v) ? Json(js::cut(v.s(), 4000)) : Json(); }
Json args(const Json &x) { return isObj(x["args"]) ? x["args"] : object(); }
bool runs(const Json &x) { return isObj(x) && text(x["op"]) && isOp(x["op"].s()); }
Json run(const Json &x) { return Json{{"op", x["op"]}, {"args", args(x)}}; }
bool data(const Json &v, std::initializer_list<const char *> types) {
  if (!text(v) || v.s().size() > kIcon) return false;
  for (const char *t : types) {
    const std::string head = std::string("data:image/") + t + ";base64,";
    if (!starts(v.s(), head.c_str())) continue;
    size_t end = v.s().size();
    while (end > head.size() && v.s()[end - 1] == '=') end--;
    return end > head.size() && std::all_of(v.s().begin() + long(head.size()), v.s().begin() + long(end), [](char c) { return alpha(c) || digit(c) || c == '+' || c == '/'; });
  }
  return false;
}
Json button(const Json &b) {
  if (!runs(b)) return Json();
  Json o{{"label", or_(str(b["label"], 40), b["op"].s())}, {"op", b["op"]}, {"args", args(b)}, {"primary", b["primary"].yes()}};
  if (b["danger"].yes()) o.set("danger", true);
  if (text(b["confirm"]) && !trim(b["confirm"].s()).empty()) o.set("confirm", str(b["confirm"], 300));
  return o;
}
Json options(const Json &list) {
  Json o = array();
  for (size_t k = 0; k < std::min<size_t>(200, list.list().size()); k++) {
    const Json &x = list.at(k);
    const Json v = scalar(isObj(x) ? x["value"] : x);
    if (v.kind() != Json::Null) o.push(Json{{"value", v}, {"label", or_(isObj(x) ? str(x["label"], 80) : "", js::str(v))}});
  }
  return o;
}
Json row(const Json &r) {
  Json o{{"label", str(r["label"], 120)}, {"hint", str(r["hint"], 300)}};
  if (data(r["icon"], {"png", "webp"})) o.set("icon", r["icon"]);
  if (r["value"].kind() != Json::Null) o.set("value", Json{{"text", str(js::str(r["value"]), 200)}, {"kind", kind(r["kind"])}});
  else if (const Json b = button(r["button"])) o.set("button", b);
  else if (text(r["setting"])) o.set("setting", js::cut(r["setting"].s(), 40));
  const auto many = [&](const char *name, size_t most) {
    Json l = array();
    for (size_t k = 0; k < std::min(most, r[name].list().size()); k++) if (Json b = button(r[name].at(k))) l.push(std::move(b));
    if (!l.list().empty()) o.set(name, std::move(l));
  };
  many("buttons", 6), many("menu", 20);
  if (const Json &x = r["switch"]; runs(x)) {
    Json c = run(x);
    c.set("value", x["value"].yes());
    if (x["disabled"].yes()) c.set("disabled", true);
    o.set("switch", std::move(c));
  }
  if (const Json &x = r["select"]; runs(x)) if (Json l = options(x["options"]); !l.list().empty()) {
    Json c = run(x);
    c.set("value", scalar(x["value"])), c.set("options", std::move(l)), o.set("select", std::move(c));
  }
  if (const Json &x = r["pick"]; runs(x)) {
    Json l = array();
    for (size_t k = 0; k < std::min<size_t>(40, x["options"].list().size()); k++) {
      const Json &y = x["options"].at(k);
      const Json v = scalar(y["value"]);
      if (isObj(y) && v.kind() != Json::Null && data(y["image"], {"png", "webp", "svg+xml"})) l.push(Json{{"value", v}, {"label", or_(str(y["label"], 40), js::str(v))}, {"image", y["image"]}});
    }
    if (!l.list().empty()) {
      Json c = run(x);
      c.set("value", scalar(x["value"])), c.set("options", std::move(l)), o.set("pick", std::move(c));
    }
  }
  if (const Json &x = r["slider"]; runs(x)) if (const double lo = num(x["min"], 0), hi = num(x["max"], 100); hi > lo) {
    Json c = run(x);
    c.set("min", lo), c.set("max", hi), c.set("step", num(x["step"], 1) > 0 ? num(x["step"], 1) : 1), c.set("value", between(lo, num(x["value"], lo), hi)), o.set("slider", std::move(c));
  }
  if (const Json &x = r["input"]; runs(x)) {
    Json c = run(x);
    c.set("value", text(x["value"]) || x["value"].kind() == Json::Number ? js::cut(text(x["value"]) ? x["value"].s() : Json::number(x["value"].num()), 4000) : "");
    c.set("placeholder", str(x["placeholder"], 120)), c.set("max", rounded(between(1, num(x["max"], 200), 4000)));
    if (x["password"].yes()) c.set("password", true);
    o.set("input", std::move(c));
  }
  if (const Json &x = r["color"]; runs(x)) {
    Json c = run(x), l = colors(x["options"]);
    c.set("value", colorOf(l, x["value"])), c.set("options", std::move(l)), o.set("color", std::move(c));
  }
  if (const Json &x = r["keys"]; runs(x)) {
    Json c = run(x);
    c.set("value", str(x["value"], 80));
    if (x["any"].yes()) c.set("any", true);
    o.set("keys", std::move(c));
  }
  return o;
}
Json rows(const Json &list, size_t max) {
  Json o = array();
  for (size_t k = 0; k < std::min(max, list.list().size()); k++) if (isObj(list.at(k))) o.push(row(list.at(k)));
  return o;
}
Json card(const Json &c) {
  const Json &n = c["note"];
  Json o{{"title", str(c["title"], 80)}, {"note", js::truthy(n) ? Json{{"kind", kind(n["kind"])}, {"text", str(n["text"], 500)}} : Json()}, {"rows", rows(c["rows"], 50)}};
  if (c["list"].kind() == Json::Array) o.set("list", rows(c["list"], kList)); // long: it scrolls in a box of its own
  return o;
}

} // namespace

Json page(const Json &model) {
  Json o = array();
  for (size_t k = 0; k < std::min<size_t>(20, model.list().size()); k++) o.push(card(model.at(k)));
  return o;
}
Json one(const Json &model) { return model.kind() == Json::Array ? card(Json{{"rows", model}}) : card(isObj(model) ? model : object()); }

// A plugin's README as its page in the Plugins window shows it: without its title and the bold line under it, the pictures
// (they're shown above it) and what only makes sense on GitHub.
std::string about(const std::string &readme) {
  std::string s = readme;
  s.erase(std::remove(s.begin(), s.end(), '\r'), s.end());
  size_t at = 0;
  while (at < s.size()) {
    const size_t n = space(s, at);
    if (!n) break;
    at += n;
  }
  if (!s.compare(at, 2, "# ") && s.find('\n', at) != std::string::npos) {
    at = s.find_first_not_of('\n', s.find('\n', at));
    if (at == std::string::npos) at = s.size();
    const size_t end = std::min(s.find('\n', at), s.size());
    const std::string l = s.substr(at, end - at);
    if (end < s.size() && l.size() > 4 && starts(l, "**") && l.find('*', 2) == l.size() - 2 && l.back() == '*') at = end + 1;
    s.erase(0, at);
  }
  const auto ends = [](std::string l) { // without the spaces after it
    while (!l.empty()) {
      size_t k = l.size() - 1;
      while (k && (uint8_t(l[k]) & 0xc0) == 0x80) k--;
      if (space(l, k) != l.size() - k) break;
      l.resize(k);
    }
    return l;
  };
  std::string o;
  bool skip = false, picture = false, first = true;
  for (size_t k = 0; k <= s.size();) {
    const size_t end = std::min(s.find('\n', k), s.size());
    const std::string l = s.substr(k, end - k), bare = ends(l);
    k = end + 1;
    if (starts(l, "## ")) skip = bare == "## Install" || bare == "## Pictures" || bare == "## Tests";
    const bool caption = picture && l.size() > 2 && l[0] == '*' && l[1] != '*' && l.back() == '*';
    picture = starts(l, "![") && bare.back() == ')' && l.find("](") != std::string::npos;
    if (!skip && !picture && !caption) o += (first ? "" : "\n") + l, first = false;
  }
  std::string few;
  for (size_t k = 0, run = 0; k < o.size(); k++) if (run = o[k] == '\n' ? run + 1 : 0; run < 3) few += o[k];
  return js::cut(trim(few), 20000);
}

} // namespace td::plug
