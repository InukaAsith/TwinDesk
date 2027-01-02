// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "settings.h"
#include "discovery.h"
#include "js.h"
#include "keys.h"
#include "portals.h"
#include "presets.h"
#include <cstring>
#include <functional>
#include <set>

namespace td {
namespace {

using Text = std::string;
using Pair = std::pair<Text, Json>;
using Words = std::initializer_list<const char *>;

Json object() { return Json{std::initializer_list<Pair>{}}; }
bool isObject(const Json &v) { return v.kind() == Json::Object || v.kind() == Json::Array; } // typeof v === 'object'
Json::Map entries(const Json &v) { // Object.entries
  if (v.kind() != Json::Array) return v.map();
  Json::Map o;
  for (size_t k = 0; k < v.list().size(); k++) o.emplace_back(std::to_string(k), v.at(k));
  return o;
}
template <class T> void first(T &l, size_t n) { if (l.size() > n) l.erase(l.begin() + ptrdiff_t(n), l.end()); }
template <class T> void last(T &l, size_t n) { if (l.size() > n) l.erase(l.begin(), l.end() - ptrdiff_t(n)); }

bool on(const Json &v, bool other) { return v.kind() == Json::Bool ? v.yes() : other; }
Text one(const Json &v, Words of, const char *other) { // of.includes(v) ? v : other
  return v.kind() == Json::String && std::any_of(of.begin(), of.end(), [&](const char *x) { return v.s() == x; }) ? v.s() : other;
}
int one(const Json &v, std::initializer_list<int> of, int other) {
  return std::any_of(of.begin(), of.end(), [&](int x) { return v.is(x); }) ? v.i() : other;
}
Text cut(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
bool said(const Json &v, size_t longest) { return v.kind() == Json::String && !v.s().empty() && js::length(v.s()) <= longest; }

double numberOf(const Json &v) { // Number(v)
  if (v.kind() == Json::Null) return 0;
  if (v.kind() == Json::Number || v.kind() == Json::Bool) return v.num();
  const Text s = v.kind() == Json::Object ? "x" : js::str(v);
  const size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n");
  if (a == Text::npos) return 0;
  const Text x = s.substr(a, b - a + 1);
  Json n;
  if (x.size() > 2 && x[0] == '0' && strchr("xXoObB", x[1])) { // 0x10, 0o17, 0b11
    const int base = strchr("xX", x[1]) ? 16 : strchr("oO", x[1]) ? 8 : 2;
    double d = 0;
    for (const char c : x.substr(2)) {
      const int n = c >= '0' && c <= '9' ? c - '0' : (c | 32) >= 'a' && (c | 32) <= 'f' ? (c | 32) - 'a' + 10 : 99;
      if (n >= base) return NAN;
      d = d * base + n;
    }
    return d;
  }
  Text plain = x[0] == '+' ? x.substr(1) : x; // JSON's numbers, and the few ways more that Number() reads
  const bool minus = !plain.empty() && plain[0] == '-';
  if (minus) plain = plain.substr(1);
  while (plain.size() > 1 && plain[0] == '0' && isdigit(uint8_t(plain[1]))) plain.erase(0, 1);
  if (!plain.empty() && plain[0] == '.') plain = "0" + plain;
  const size_t dot = plain.find('.');
  if (dot != Text::npos && dot > 0 && (dot + 1 == plain.size() || !isdigit(uint8_t(plain[dot + 1])))) plain.erase(dot, 1);
  if (plain.empty() || !isdigit(uint8_t(plain[0])) || !Json::parse(plain, n) || n.kind() != Json::Number) return NAN;
  return minus ? -n.num() : n.num();
}
double num(const Json &v, double other, double min, double max) {
  if (v.kind() == Json::Null || (v.kind() == Json::String && v.s().empty())) return other;
  const double d = numberOf(v);
  return std::isfinite(d) ? std::min(max, std::max(min, d)) : other;
}
double whole(double d) { return std::floor(d + 0.5); } // Math.round
double hundredth(double d) { return whole(d * 100) / 100; }
bool integer(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) && v.num() == std::floor(v.num()); }
bool finite(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()); }

// /^[…]{min,max}$/ for texts of plain letters
bool shape(const Text &s, size_t min, size_t max, const std::function<bool(char)> &is) { return s.size() >= min && s.size() <= max && std::all_of(s.begin(), s.end(), is); }
bool shape(const Json &v, size_t min, size_t max, const std::function<bool(char)> &is) { return v.kind() == Json::String && shape(v.s(), min, max, is); }
bool digit(char c) { return c >= '0' && c <= '9'; }
bool small(char c) { return c >= 'a' && c <= 'z'; }
bool big(char c) { return c >= 'A' && c <= 'Z'; }
bool alnum(char c) { return digit(c) || small(c) || big(c); }
bool hex(char c) { return digit(c) || (c >= 'a' && c <= 'f'); }
std::function<bool(char)> plus(bool (*is)(char), const char *more) {
  return [=](char c) { return is(c) || (c && strchr(more, c)); };
}
Text lower(Text s) {
  for (char &c : s) if (big(c)) c = char(c | 32);
  return s;
}

Json texts(const Json &v, const std::function<bool(const Text &)> &ok) { // the texts in a list
  Json o = Json::List{};
  for (const Json &x : v.list()) if (x.kind() == Json::String && ok(x.s())) o.push(x);
  return o;
}
Json once(const Json &v) { // [...new Set(v)]
  Json o = Json::List{};
  std::set<Text> seen;
  for (const Json &x : v.list()) if (seen.insert(x.s()).second) o.push(x);
  return o;
}
bool any(const Text &) { return true; }

Text accel(const Json &v, const char *other) { // a shortcut: Ctrl, Alt or the Windows key, plus one key
  if (v.kind() != Json::String) return other;
  std::vector<Text> l(1);
  for (const char c : v.s()) if (c == '+') l.emplace_back(); else l.back() += c;
  const Text key = l.back();
  l.pop_back();
  const auto among = [](const Text &s, Words w) { return std::any_of(w.begin(), w.end(), [&](const char *x) { return s == x; }); };
  if (l.empty() || l.size() > 4 || !std::all_of(l.begin(), l.end(), [&](const Text &x) { return among(x, {"Control", "Alt", "Shift", "Super"}); })) return other;
  if (!std::any_of(l.begin(), l.end(), [](const Text &x) { return x != "Shift"; })) return other;
  const bool f = key.size() > 1 && key.size() < 4 && key[0] == 'F' && key[1] != '0' && std::all_of(key.begin() + 1, key.end(), digit) && atoi(key.c_str() + 1) <= 24;
  return f || (key.size() == 1 && (digit(key[0]) || big(key[0]))) || among(key, {"Space", "Tab", "Backspace", "Delete", "Enter", "Up", "Down", "Left", "Right"}) ? v.s() : other;
}
bool absolute(const Text &p, bool win) {
  const auto slash = [&](size_t k) { return p.size() > k && (p[k] == '/' || (win && p[k] == '\\')); };
  return slash(0) || (win && p.size() > 2 && (small(p[0]) || big(p[0])) && p[1] == ':' && slash(2));
}

// ---- each part, by its file in shared/

Json portalsByPeer(const Json &v) {
  Json o = object();
  int n = 0;
  for (const auto &[id, rules] : entries(v)) {
    const Json l = portals::normalize(rules);
    if (l.kind() != Json::Null && n++ < 50) o.set(id, l);
  }
  return o;
}
Json linkedBy(const Json &v) {
  Json o = object();
  int n = 0;
  for (const auto &[id, x] : entries(v)) if (x.kind() == Json::Bool && n++ < 50) o.set(id, x);
  return o;
}
double timing(const Json &v, int other, int max) { return std::min<double>(max, std::max(0.0, finite(v) ? whole(v.num()) : other)); }

Json routes(const Json &v) { // sound-route.js normRoutes
  Json o = object();
  if (v.kind() != Json::Object) return o;
  Json::Map all = v.map();
  first(all, 32);
  for (const auto &[k, outs] : all) {
    if (k.empty() || js::length(k) > 200 || outs.kind() != Json::Array) continue;
    Json l = Json::List{};
    std::set<Text> seen;
    for (const Json &x : outs.list()) {
      if (!isObject(x)) continue;
      const Text id = cut(x["id"], 200);
      if (!seen.insert(id).second) continue;
      const auto zero = [](double d) { return std::isnan(d) ? 0 : d; };
      const double vol = zero(numberOf(x["vol"])), delay = std::max(0.0, std::min(1000.0, whole(zero(numberOf(x["delay"])))));
      Json out{{"id", id}, {"vol", hundredth(std::max(0.0, std::min(1.0, vol)))}};
      if (delay > 0) out.set("delay", delay);
      l.push(out);
      if (l.list().size() >= 8) break;
    }
    o.set(k, l);
  }
  return o;
}
Json ownOuts(const Json &v) {
  Json o = Json::List{};
  for (const Json &x : v.list()) {
    if (x["id"].kind() != Json::String || x["id"].s().empty() || x["id"].is("default")) continue;
    if (o.list().size() < 8) o.push(Json{{"id", cut(x["id"], 200)}, {"vol", hundredth(num(x["vol"], 1, 0, 1))}, {"delay", whole(num(x["delay"], 0, 0, 1000))}});
  }
  return o;
}

Json records(const Json &v) { // rezume.js: an allowlist
  std::vector<Pair> l;
  const auto when = [](const Json &x) { return finite(x) && x.num() > 0 ? whole(x.num()) : 0.0; };
  if (v.kind() == Json::Object) for (const auto &[k, r] : v.map()) {
    if (k.empty() || js::length(k) > 300 || !isObject(r)) continue;
    Text name = r["name"].kind() == Json::String ? r["name"].s() : "";
    for (char &c : name) if (uint8_t(c) < 32 || c == 127) c = ' ';
    const Json &sent = r["sent"];
    l.emplace_back(k, Json{{"name", js::cut(name, 100)}, {"on", !(r["on"].kind() == Json::Bool && !r["on"].yes())}, {"found", when(r["found"])}, {"sent", integer(sent) && sent.num() > 0 ? sent : Json(0)}, {"last", when(r["last"])}});
  }
  const auto at = [](const Pair &x) { return x.second["last"] ? x.second["last"].num() : x.second["found"].num(); };
  std::stable_sort(l.begin(), l.end(), [&](const Pair &a, const Pair &b) { return at(a) > at(b); });
  first(l, 100);
  Json o = object();
  for (auto &[k, r] : l) o.set(k, r);
  return o;
}
Json rezume(const Json &h) {
  Json o{{"on", false}, {"hotkey", ""}, {"send", true}, {"receive", true}, {"web", true}, {"docs", true}, {"apps", true}, {"mirror", true}, {"push", true}, {"notify", false}, {"taskbar", true},
    {"tray", true}, {"tab", true}, {"video", true}, {"windows", false}, {"newWindows", true}, {"newFiles", true}, {"live", false}};
  for (const auto &[k, v] : Json::Map(o.map())) if (h[k].kind() == Json::Bool) o.set(k, h[k]);
  o.set("windowApps", records(h["windowApps"])), o.set("fileApps", records(h["fileApps"]));
  o.set("hotkey", jumps::clean(Json{{"x", h["hotkey"]}})["x"].s());
  const Json &w = h["with"];
  o.set("with", said(w["id"], 64) ? Json{{"id", w["id"]}, {"at", finite(w["at"]) ? w["at"] : Json(0)}} : Json());
  return o;
}

Json notifications(const Json &nf) { // notifrules.js saved
  const auto time = [](const Json &v, const char *other) {
    const Text &s = v.s();
    const bool ok = v.kind() == Json::String && s.size() == 5 && s[2] == ':' && digit(s[0]) && digit(s[1]) && digit(s[3]) && digit(s[4]) && atoi(s.c_str()) < 24 && s[3] < '6';
    return ok ? s : Text(other);
  };
  const Json &q = nf["quiet"];
  Json apps = object(), from = object();
  Json::Map l = entries(nf["phoneApps"]);
  last(l, 300);
  for (const auto &[app, v] : l) {
    if (app.empty() || !(v["mode"].is("quiet") || v["mode"].is("hide"))) continue;
    const Text name = cut(v["name"], 100);
    apps.set(js::cut(app, 200), Json{{"mode", v["mode"]}, {"name", name.empty() ? app : name}});
  }
  l = entries(nf["fromApps"]);
  last(l, 32);
  for (const auto &[id, list] : l) {
    if (id.empty() || !isObject(list)) continue;
    Json some = object();
    Json::Map all = entries(list);
    last(all, 300);
    for (const auto &[app, v] : all) if (!app.empty()) some.set(js::cut(app, 200), cut(v, 100).empty() ? app : cut(v, 100));
    if (!some.map().empty()) from.set(js::cut(id, 64), some);
  }
  return Json{{"style", one(nf["style"], {"twindesk", "system", "none"}, "")}, {"look", one(nf["look"], {"card", "capsule"}, "card")}, {"at", one(nf["at"], {"left", "right"}, "")},
    {"otpCopy", nf["otpCopy"].yes()}, {"takeAll", nf["takeAll"].yes()}, {"followDnd", nf["followDnd"].yes()},
    {"quiet", Json{{"on", q["on"].yes()}, {"from", time(q["from"], "22:00")}, {"to", time(q["to"], "07:00")}}}, {"phoneApps", apps}, {"fromApps", from}};
}

Json ancs(const Json &a) { // ancsmanager.js clean
  Json o = object();
  bool some = false;
  for (const char *k : {"notif", "call", "media", "battery"}) o.set(k, a[k].yes()), some = some || a[k].yes();
  for (const char *k : {"talk", "ring"}) o.set(k, on(a[k], true));
  for (const char *k : {"mic", "out"}) o.set(k, cut(a[k], 200));
  o.set("book", a["book"].yes());
  o.set("mode", one(a["mode"], {"app", "hybrid", "ancs"}, some ? "hybrid" : "app"));
  o.set("off", a["off"].yes());
  const Json &d = a["dev"];
  const bool ok = d["addr"].kind() == Json::String && shape(lower(d["addr"].s()), 12, 36, plus(hex, "-"));
  o.set("dev", ok ? Json{{"addr", lower(d["addr"].s())}, {"name", js::truthy(d["name"]) ? js::cut(js::str(d["name"]), 100) : ""}} : Json());
  return o;
}

Json drop(const Json &d) {
  Json blocked = object();
  Json::Map l = entries(d["blocked"]);
  first(l, 64);
  for (const auto &[id, name] : l) if (shape(id, 1, 64, plus(alnum, "_.:-"))) blocked.set(id, cut(name, 64));
  return Json{{"on", d["on"].yes()}, {"blocked", blocked}};
}

Json relay(const Json &r) {
  const auto trim = [](const Text &s) {
    const size_t a = s.find_first_not_of(" \t\r\n\v\f"), b = s.find_last_not_of(" \t\r\n\v\f");
    return a == Text::npos ? Text() : s.substr(a, b - a + 1);
  };
  const Text v = js::truthy(r["addr"]) ? trim(js::str(r["addr"])) : "";
  const bool six = !v.empty() && v[0] == '[';
  const size_t end = six ? v.find(']') : std::min(v.find(':'), v.size());
  bool ok = v.size() <= 255 && end != Text::npos;
  if (ok) {
    const Text host = six ? v.substr(1, end - 1) : v.substr(0, end), rest = v.substr(six ? end + 1 : end);
    ok = six ? shape(lower(host), 1, 255, plus(hex, ":.")) : shape(host, 1, 255, plus(alnum, ".-"));
    if (ok && !rest.empty()) ok = rest[0] == ':' && shape(rest.substr(1), 1, 5, digit) && atoi(rest.c_str() + 1) > 0 && atoi(rest.c_str() + 1) < 65536;
  }
  Text key;
  if (ok && js::truthy(r["key"])) for (const char c : js::str(r["key"])) if (c >= 0x21 && c <= 0x7e && key.size() < 128) key += c;
  return Json{{"addr", ok ? v : ""}, {"key", key}};
}

// A name every system can hold as a folder. JavaScript's also puts letters and their accents together (NFC): not here.
Text safeName(const Json &n) {
  Text s;
  if (js::truthy(n)) for (const char c : js::str(n)) s += uint8_t(c) < 32 || strchr("\\/:*?\"<>|", c) ? ' ' : c;
  const auto ends = [](Text &t) { while (!t.empty() && (t.back() == '.' || t.back() == ' ')) t.pop_back(); };
  s.erase(0, std::min(s.find_first_not_of(". "), s.size()));
  ends(s), s = js::cut(s, 60), ends(s);
  Text base = lower(s.substr(0, s.find('.')));
  bool taken = base == "con" || base == "prn" || base == "aux" || base == "nul" || base == "conin$" || base == "conout$";
  if (base.rfind("com", 0) == 0 || base.rfind("lpt", 0) == 0) {
    base.erase(0, 3);
    taken = (base.size() == 1 && digit(base[0])) || base == "¹" || base == "²" || base == "³";
  }
  if (taken) s = js::cut("_" + s, 60), ends(s);
  return s.empty() ? "Folder" : s;
}
Json drive(const Json &d, bool win) { // drive-folders.js clean, and its own two
  const auto short64 = [](const Text &x) { return !x.empty() && js::length(x) <= 64; };
  const auto id = [](const Text &x) { return shape(x, 8, 40, hex); };
  const auto devices = [&](const Json &v) -> Json {
    if (v.kind() != Json::Array) return "all";
    Json l = once(texts(v, short64));
    return first(l.items(), 32), l;
  };
  Json folders = Json::List{};
  for (const Json &f : d["folders"].list()) {
    if (!isObject(f) || !id(js::str(f["id"]))) continue;
    if (std::any_of(folders.list().begin(), folders.list().end(), [&](const Json &x) { return x["id"].kind() == f["id"].kind() && x["id"].text() == f["id"].text(); })) continue;
    const Json &p = f["path"];
    folders.push(Json{{"id", f["id"]}, {"name", safeName(f["name"])}, {"path", p.kind() == Json::String && absolute(p.s(), win) ? cut(p, 1024) : ""}, {"devices", devices(f["devices"])}});
    if (folders.list().size() >= 10) break;
  }
  Json declined = texts(d["declined"], id), phones = once(texts(d["phones"], short64));
  last(declined.items(), 64), last(phones.items(), 32);
  return Json{{"on", on(d["on"], false)}, {"folder", cut(d["folder"], 1024)}, {"devices", devices(d["devices"])}, {"folders", folders}, {"declined", declined}, {"phones", phones}};
}

Json modules(const Json &v) {
  const auto ids = [](const Json &l) {
    static const std::set<Text> all{"home", "explore", "share", "receive", "apps", "cursor", "keyboard", "remote", "activity", "clipboard", "notifications", "files", "edgeflick", "fileshelf", "mount",
      "audio", "camera", "controller", "rezume", "terminal", "calls", "messages", "media", "pfiles", "papps", "mirror", "deck", "drop", "debug", "web", "airplay", "iossign", "multi", "fullkvm", "phoneunlock"};
    return once(texts(l, [&](const Text &x) { return all.count(x) > 0; }));
  };
  const Json off = ids(v["off"]);
  const Json gone = texts(ids(v["gone"]), [&](const Text &x) { return std::any_of(off.list().begin(), off.list().end(), [&](const Json &o) { return o.is(x); }); });
  Json o{{"off", off}, {"was", ids(v["was"])}};
  if (!gone.list().empty()) o.set("gone", gone);
  return o;
}

Json hotspots(const Json &v) {
  Json o = object();
  Json::Map l = entries(v);
  first(l, 20);
  for (const auto &[id, h] : l)
    if (h["ssid"].kind() == Json::String && h["pass"].kind() == Json::String) o.set(js::cut(id, 64), Json{{"ssid", cut(h["ssid"], 32)}, {"pass", cut(h["pass"], 2000)}});
  return o;
}
Json btDevices(const Json &v) {
  Json::Map l;
  for (const auto &[k, id] : entries(v)) if (js::length(k) <= 100 && id.kind() == Json::String && !id.s().empty()) l.emplace_back(k, cut(id, 400));
  last(l, 20);
  Json o = object();
  for (const auto &[k, id] : l) o.set(k, id);
  return o;
}
Json bleRoles(const Json &v) {
  Json o = object();
  Json::Map l = entries(v);
  first(l, 64);
  for (const auto &[id, r] : l) if (!id.empty() && (r.is("pc") || r.is("phone"))) o.set(js::cut(id, 64), r);
  return o;
}
Json installedKeys(const Json &v) {
  Json o = object();
  int n = 0;
  for (const auto &[k, x] : entries(v)) if (shape(k, 1, 64, plus(alnum, "._-")) && shape(x, 64, 64, hex) && n++ < 32) o.set(k, x);
  return o;
}
Json termPhones(const Json &v) {
  Json o = Json::List{};
  for (const Json &x : v.list()) if (shape(x, 1, 64, plus(alnum, "_.:-")) && o.list().size() < 32) o.push(x);
  return o;
}
Json phoneKeys(const Json &v) {
  Json o = object();
  for (const auto &[id, k] : entries(v)) {
    const Text &pub = k["pub"].s();
    Text body = pub;
    for (int n = 0; n < 2 && !body.empty() && body.back() == '='; n++) body.pop_back();
    if (id == "__proto__" || !shape(id, 1, 64, plus(alnum, "_.:-")) || !shape(k["key"], 8, 64, plus(alnum, "_-")) || pub.size() > 400 || !shape(body, 1, 400, plus(alnum, "+/"))) continue;
    o.set(id, Json{{"key", k["key"]}, {"pub", pub}, {"code", said(k["code"], 12) ? k["code"] : Json("")}});
  }
  return o;
}
Json unlocker(const Json &u) {
  Json keys = object();
  for (const auto &[id, k] : entries(u["keys"])) if (shape(id, 1, 64, plus(alnum, "_-")) && shape(js::str(k), 8, 64, plus(alnum, "_-"))) keys.set(id, k);
  return Json{{"on", u["on"].yes()}, {"keys", keys}};
}
Json menu(const Json &m) {
  Json o{{"on", on(m["on"], true)}};
  for (const char *k : {"send", "qr", "import", "capture", "share", "sendto"}) o.set(k, on(m[k], true));
  return o;
}

Json pairSync(const Json &v, bool win) { // {device: {feature: {out, in}}}, and the values both share
  Json o = object();
  Json::Map devices = entries(v);
  first(devices, 20);
  for (const auto &[id, feats] : devices) {
    if (!isObject(feats)) continue;
    Json mine = object();
    Json::Map l = entries(feats);
    first(l, win ? 20 : 10); // values come last: they need room
    for (const auto &[f, d] : l) {
      if (f != "values") {
        if (isObject(d)) mine.set(f, Json{{"out", d["out"].yes()}, {"in", d["in"].yes()}});
        continue;
      }
      Json x = object();
      const auto keep = [&x, &d = d](const char *k) { if (d[k].kind() == Json::Bool) x.set(k, d[k]); };
      if (!one(d["pace"], {"fast", "smooth", "steady"}, "").empty()) x.set("pace", d["pace"]);
      if (win) keep("rezume");
      if (win && (d["res"].is(0) || d["res"].is(720) || d["res"].is(1080) || d["res"].is(1440) || d["res"].is(2160))) x.set("res", d["res"]); // with a phone
      keep("gestures");
      if (win) keep("syncPads"), keep("ble");
      keep("keyboard"), keep("reverseScroll"); // with a phone
      if (finite(d["speed"])) x.set("speed", std::min(3.0, std::max(0.25, d["speed"].num())));
      mine.set("values", x);
    }
    o.set(id, mine);
  }
  return o;
}

Json wakePeers(const Json &v) { // wol.info, as wake.js kept it
  Json o = object();
  Json::Map l = entries(v);
  first(l, 20);
  for (const auto &[id, p] : l) {
    Json macs = texts(p["macs"], [](const Text &m) {
      if (m.size() != 17) return false;
      for (size_t k = 0; k < 17; k++) if (k % 3 == 2 ? m[k] != ':' : !hex(m[k])) return false;
      return true;
    });
    if (macs.list().empty()) continue;
    first(macs.items(), 8);
    const auto text = [](const Json &x) { return js::truthy(x) ? js::str(x) : ""; };
    const double at = numberOf(p["at"]);
    o.set(id, Json{{"name", js::cut(text(p["name"]), 200)}, {"os", text(p["os"])}, {"macs", macs}, {"address", cut(p["address"], 64)}, {"at", std::isnan(at) ? 0 : at}});
  }
  return o;
}

Json skipApps(const Json &v) { // Windows: copies made in these programs aren't sent
  Json o = Json::List{};
  std::set<Text> seen;
  for (const Json &x : v.list()) {
    if (x.kind() != Json::String) continue;
    const size_t a = x.s().find_first_not_of(" \t\r\n"), b = x.s().find_last_not_of(" \t\r\n");
    const Text s = a == Text::npos ? "" : lower(x.s().substr(a, b - a + 1));
    if (s.size() < 5 || s.compare(s.size() - 4, 4, ".exe") || !shape(s.substr(0, s.size() - 4), 1, 64, plus(alnum, "_ .()+-"))) continue;
    if (seen.insert(s).second && o.list().size() < 30) o.push(s);
  }
  return o;
}
Json virtuals(const Json &v) { // more monitors of the display driver
  Json o = Json::List{};
  const auto in = [](const Json &x, int min, int max) { return integer(x) && x.num() >= min && x.num() <= max; };
  for (const Json &x : v.list())
    if (in(x["slot"], 1, 10) && in(x["width"], 640, 3840) && in(x["height"], 480, 2160) && o.list().size() < 10) o.push(Json{{"slot", x["slot"]}, {"width", x["width"]}, {"height", x["height"]}});
  return o;
}
Json extendSize(const Json &v, bool win) {
  const Text s = one(v, {"mac", "1920x1080", "2560x1440", "3840x2160"}, "");
  if (!s.empty() || !win) return s.empty() ? Text("mac") : s;
  const Text t = js::truthy(v) ? js::str(v) : ""; // today's takes a list of one for what's in it, and keeps it as it is
  const size_t x = t.find('x');
  if (x == Text::npos) return "mac";
  const Text w = t.substr(0, x), h = t.substr(x + 1);
  const auto ok = [](const Text &n) { return shape(n, 3, 4, digit) && atoi(n.c_str()) >= 320 && atoi(n.c_str()) <= 7680; };
  return ok(w) && ok(h) ? v : Json("mac");
}

bool prefixed(const Text &s, size_t from, size_t max, const std::function<bool(char)> &head, const std::function<bool(char)> &rest) { // [head][rest]{0,max}
  return s.size() > from && head(s[from]) && shape(s.substr(from + 1), 0, max, rest);
}
Json look(const Json &ui) { // look.js, and which page is open
  static const std::set<Text> tabs{"home", "explore", "drop", "biounlock", "fullkvm", "meshmgr", "phone", "overview", "connection", "mirror", "papps", "calls", "messages", "media", "pfiles", "mac-pc", "pc-mac",
    "cursor", "keyboard", "activity", "clipboard", "notifications", "files", "mount", "terminal", "audio", "camera", "controller", "remote", "gamepad", "deck", "apps", "rezume", "multi", "debug", "web", "airplay",
    "iossign", "general", "about"};
  const Json &tab = ui["tab"];
  const Text t = js::str(tab); // today's takes a list of one for what's in it, and keeps it as it is
  const bool plugin = t.rfind("p-", 0) == 0 && shape(t.substr(2), 1, 62, [](char c) { return small(c) || digit(c) || c == '-'; });
  const Json &o = ui["overview"], &style = ui["style"], &theme = ui["themeAccent"];
  const auto low = [](char c) { return small(c) || digit(c) || c == '-'; };
  const auto lowOrDigit = [](char c) { return small(c) || digit(c); };
  const size_t slash = style.s().find('/');
  const bool skin = slash != Text::npos && slash >= 2 && prefixed(style.s().substr(0, slash), 0, 39, small, low) && prefixed(style.s(), slash + 1, 19, small, low);
  Text logo = ui["logo"].s(), of = logo;
  const size_t dash = of.find('-');
  if (dash != Text::npos && (of.substr(dash) == "-dark" || of.substr(dash) == "-light")) of = of.substr(0, dash);
  const bool known = of == "glass" || of == "flat" || of == "first" || of == "classic" || (of == "own" && of != logo);
  const Text accent = lower(ui["accent"].s());
  Json parts = object();
  for (const char *k : {"media", "qs", "notifs", "apps", "clipboard", "files"}) parts.set(k, on(o[k], true));
  return Json{{"tab", t == "display" || t == "receive" ? Json("mac-pc") : t == "share" ? Json("pc-mac") : (tab.kind() == Json::String && tabs.count(t)) || plugin ? tab : Json("overview")}, {"overview", parts}, {"chats", on(ui["chats"], false)},
    {"language", one(ui["language"], {"en", "zh-CN", "zh-TW", "ru", "tr", "pt-BR", "de", "es", "he", "pl", "pa", "it", "uk", "si", "id", "fr", "ar", "fa", "ko"}, "")},
    {"style", style.is("simple") || skin ? style.s() : Text("glass")}, {"theme", one(ui["theme"], {"light", "dark"}, "system")},
    {"accent", accent.size() == 7 && accent[0] == '#' && shape(accent.substr(1), 6, 6, hex) ? accent : ""}, {"themeAccent", prefixed(theme.s(), 0, 19, lowOrDigit, low) ? theme.s() : ""},
    {"backdrop", one(ui["backdrop"], {"solid"}, "")}, {"tray", one(ui["tray"], {"plain", "colour"}, "")}, {"logo", known ? logo : ""}, {"brand", one(ui["brand"], {"bar"}, "")}};
}

} // namespace

Json settings::normalize(const Json &s, bool win) {
  const double rev = js::truthy(s["rev"]) ? numberOf(s["rev"]) : 0;
  const Json &kvm = s["kvm"], &keys = s["keys"], &app = s["app"], &up = s["updates"], &c = s["clipboard"], &mon = s["monitor"], &remote = s["remote"], &web = s["web"], &cam = s["camera"], &audio = s["audio"],
             &term = s["terminal"], &files = s["files"], &nf = s["notifs"], &pcs = s["pcScreen"], &full = s["fullkvm"], &pca = s["pcApps"], &ph = s["phone"], &net = s["net"], &hub = s["hub"], &setup = s["setup"], &obs = s["deckObs"];
  // What a file doesn't hold is off, whatever wrote it.
  const auto off = [](const Json &v) { return on(v, false); };
  const auto yes = [](const Json &v) { return on(v, true); };
  Json o{{"rev", 12}};

  Json k{{"jumps", jumps::clean(kvm["jumps"])}, {"mouse", off(kvm["mouse"])}, {"keyboard", off(kvm["keyboard"])}, {"driveOther", yes(kvm["driveOther"])}, {"beDriven", yes(kvm["beDriven"])},
    {"resistancePx", whole(num(kvm["resistancePx"], 0, 0, 400))}, {"crossCooldownMs", timing(kvm["crossCooldownMs"], 250, 500)}, {"arrivalGuardMs", timing(kvm["arrivalGuardMs"], 500, 500)},
    {"arrivalGuardPx", timing(kvm["arrivalGuardPx"], 8, 32)}, {"crossingModifier", crossing::modifier(kvm["crossingModifier"])}, {"stayFullscreen", off(kvm["stayFullscreen"])},
    {"portalsOn", off(kvm["portalsOn"])}, {"portalsByPeer", portalsByPeer(kvm["portalsByPeer"])}, {"pcSide", one(kvm["pcSide"], {"left", "right", "top", "bottom"}, "")},
    {"along", finite(kvm["along"]) ? Json(whole(kvm["along"].num())) : Json()}, {"speed", hundredth(num(kvm["speed"], 1, 0.25, 3))}, {"reverseScroll", off(kvm["reverseScroll"])},
    {"linked", yes(kvm["linked"])}, {"linkedBy", linkedBy(kvm["linkedBy"])}, {"gestures", yes(kvm["gestures"])}, {"shakeHome", off(kvm["shakeHome"])}};
  if (!k["pcSide"]) k.set("pcSide", Json());
  if (win) k.set("shakeLevel", one(kvm["shakeLevel"], {"gentle", "normal", "firm"}, "normal"));
  k.set("crossAnim", yes(kvm["crossAnim"])), k.set("syncPads", off(kvm["syncPads"])), k.set("hotkeySwitch", off(kvm["hotkeySwitch"])), k.set("ble", yes(kvm["ble"])), k.set("stopFlicks", off(kvm["stopFlicks"]));
  o.set("kvm", k);

  k = Json{{"swapCtrlCmd", yes(keys["swapCtrlCmd"])}};
  if (win) k.set("typeTheirs", keys["typeTheirs"].yes());
  k.set("hotkey", one(keys["hotkey"], {"AltRight", "AltLeft", "Alt", "ControlRight", "ControlLeft", "Control", "ShiftRight", "ShiftLeft", "Shift", "MetaRight", "MetaLeft", "Meta"}, "AltRight"));
  k.set("lockKeys", lockkey::valid(keys["lockKeys"], "Scrolllock")), k.set("emergencyKeys", crossing::emergency(keys["emergencyKeys"]));
  k.set("modMap", modmap::clean(keys["modMap"], true)), k.set("presets", presets::clean(keys["presets"]));
  o.set("keys", k);

  k = Json{{"hud", yes(app["hud"])}, {"keepAwake", yes(app["keepAwake"])}, {"keepAwakeAlways", app["keepAwakeAlways"].yes()}, {"inputProtocol", one(app["inputProtocol"], {"tcp"}, "udp")},
    {"tcpPort", ports::clean(app["tcpPort"], true)}, {"udpPort", ports::clean(app["udpPort"], false)}};
  for (const char *x : {"onePort", "keepPinging", "proximityLock", "localApi", "lockTogether", "hideFromShares", "proximityLockAway"}) k.set(x, app[x].yes());
  if (win) k.set("menu", menu(app["menu"]));
  o.set("app", k);

  o.set("updates", Json{{"auto", yes(up["auto"])}, {"remind", yes(up["remind"])}, {"notified", cut(up["notified"], 40)}, {"skipped", cut(up["skipped"], 40)}, {"install", up["install"].yes()}});

  k = Json{{"enabled", off(c["enabled"])}, {"send", yes(c["send"])}, {"receive", yes(c["receive"])}, {"images", off(c["images"])}, {"mode", c["mode"].is("switch") && rev >= 7 ? "switch" : "instant"},
    {"skipConcealed", yes(c["skipConcealed"])}};
  if (win) k.set("skipApps", skipApps(c["skipApps"]));
  k.set("maxKB", whole(num(c["maxKB"], 256, 1, 256))), k.set("historySize", whole(num(c["historySize"], 20, 0, 100))), k.set("historyPaused", off(c["historyPaused"]));
  k.set("historyToTop", yes(c["historyToTop"])), k.set("queue", yes(c["queue"])), k.set("queueLatest", off(c["queueLatest"]));
  o.set("clipboard", k);

  o.set("monitor", Json{{"volume", hundredth(num(mon["volume"], 1, 0, 1))}, {"mute", off(mon["mute"])}, {"pacing", rev >= 8 ? one(mon["pacing"], {"smooth", "steady"}, "fast") : "fast"},
    {"framegen", off(mon["framegen"])}, {"bar", one(mon["bar"], {"top", "bottom", "left", "right", "none"}, "top")}, {"webrtc", off(mon["webrtc"])}});
  o.set("remote", Json{{"allow", off(remote["allow"])}, {"pad", off(remote["pad"])}, {"padKind", one(remote["padKind"], {"ds4"}, "xbox")}});
  const double port = web["port"].kind() == Json::Null ? 0 : numberOf(web["port"]);
  o.set("web", Json{{"on", off(web["on"])}, {"port", port == std::floor(port) && port >= 1024 && port < 65000 ? port : 47870}, {"screen", yes(web["screen"])}, {"control", yes(web["control"])},
    {"camera", yes(web["camera"])}, {"mic", yes(web["mic"])}, {"pad", off(web["pad"])}, {"airplay", off(web["airplay"])}, {"airplayMusic", yes(web["airplayMusic"])}, {"airplaySound", yes(web["airplaySound"])},
    {"airplayFull", off(web["airplayFull"])}});
  o.set("rezume", rezume(s["rezume"]));
  o.set("camera", Json{{"on", (rev >= 9 || off(cam["share"])) && off(cam["on"])}, {"share", off(cam["share"])}, {"virtual", off(cam["virtual"])}, {"rotate", one(cam["rotate"], {90, 180, 270}, 0)},
    {"device", cut(cam["device"], 200)}});
  o.set("audio", Json{{"receive", off(audio["receive"])}, {"volume", hundredth(num(audio["volume"], 1, 0, 1))}, {"send", off(audio["send"])}, {"muteLocal", off(audio["muteLocal"])}, {"routes", routes(audio["routes"])},
    {"buffer", one(audio["buffer"], {100, 250}, 0)}, {"sync", off(audio["sync"])}, {"ownMode", one(audio["ownMode"], {"custom"}, "system")}, {"ownOuts", ownOuts(audio["ownOuts"])},
    {"phoneMedia", off(audio["phoneMedia"])}, {"mediaTray", off(audio["mediaTray"])}, {"phoneBt", off(audio["phoneBt"])}, {"micSend", off(audio["micSend"])}, {"micReceive", off(audio["micReceive"])},
    {"micDevice", cut(audio["micDevice"], 200)}, {"micOut", cut(audio["micOut"], 200)}, {"micFollow", off(audio["micFollow"])}, {"micFollowMs", whole(num(audio["micFollowMs"], 2000, 0, 10000))},
    {"phoneBtDevice", cut(audio["phoneBtDevice"], 400)}});
  o.set("terminal", Json{{"enabled", off(term["enabled"])}, {"allowMac", off(term["allowMac"])}, {"installedKey", term["installedKey"].s()}, {"installedKeys", installedKeys(term["installedKeys"])}});
  if (const Json l = termPhones(term["phones"]); !l.list().empty()) o.ref("terminal").set("phones", l); // may open a terminal here (phoneterm.h)

  const Json &folder = files["receivedFolder"];
  Json from = "all";
  if (files["mountFrom"].kind() == Json::Array) from = texts(files["mountFrom"], any), first(from.items(), 32);
  o.set("files", Json{{"dropToMac", off(files["dropToMac"])}, {"shelf", off(files["shelf"])}, {"flickOpen", off(files["flickOpen"])}, {"clipReceived", off(files["clipReceived"])},
    {"outboxHours", one(files["outboxHours"], {0, 1, 24, 168}, 24)}, {"shareOn", off(files["shareOn"])}, {"shareFolder", files["shareFolder"].s()}, {"mountMac", off(files["mountMac"])}, {"mountFrom", from},
    {"acceptFromMac", off(files["acceptFromMac"])}, {"edgeDrag", off(files["edgeDrag"])}, {"flickThrow", off(files["flickThrow"])}, {"flick", one(files["flick"], {"none"}, "glow")},
    {"dragShow", yes(files["dragShow"])}, {"dragStyle", one(files["dragStyle"], {"glow"}, "edge")}, {"shortcuts", off(files["shortcuts"])}, {"copyKeys", accel(files["copyKeys"], "Control+Alt+C")},
    {"pasteKeys", accel(files["pasteKeys"], "Control+Alt+V")}, {"plain", off(files["plain"])},
    {"receivedFolder", folder.kind() == Json::String && js::length(folder.s()) <= 1000 && absolute(folder.s(), win) ? folder.s() : ""}});

  Json muted = Json::List{};
  for (const Json &x : nf["muted"].list()) if (x.kind() == Json::String && muted.list().size() < 500) muted.push(cut(x, 300));
  k = Json{{"send", off(nf["send"])}, {"receive", off(nf["receive"])}, {"hideText", off(nf["hideText"])}, {"batteryAlerts", off(nf["batteryAlerts"])}, {"disconnectAlerts", off(nf["disconnectAlerts"])}, {"muted", muted}};
  const Json more = notifications(nf);
  for (const auto &[n, v] : more.map()) k.set(n, v);
  o.set("notifs", k);
  o.set("ancs", ancs(s["ancs"]));

  Json height = one(pcs["maxHeight"], {0, 720, 1080, 1440, 2160}, 1080);
  if (win && pcs["maxHeight"].is("extend")) height = "extend"; // it follows the screen made for the viewer
  k = Json{{"monitor", pcs["monitor"].s()}, {"mbps", one(pcs["mbps"], {10, 20, 30, 50, 80}, 30)}, {"maxHeight", height}, {"fps", one(pcs["fps"], {0, 30, 60, 120}, 0)}, {"soundKbps", one(pcs["soundKbps"], {0, 64, 96, 128, 192}, 0)}, {"extendSize", extendSize(pcs["extendSize"], win)},
    {"sound", off(pcs["sound"])}, {"input", yes(pcs["input"])}, {"codec", one(pcs["codec"], {"h265"}, "h264")}, {"webrtc", off(pcs["webrtc"])}};
  if (!win) k.set("colors", one(pcs["colors"], {"full"}, "")), k.set("multitouch", pcs["multitouch"].yes());
  if (win) k.set("capture", one(pcs["capture"], {"auto", "chromium", "dda", "wgc"}, "chromium"));
  k.set("remote", yes(pcs["remote"])), k.set("stopOnDrop", off(pcs["stopOnDrop"]));
  if (win) k.set("virtuals", virtuals(pcs["virtuals"]));
  o.set("pcScreen", k);

  o.set("pairSync", pairSync(s["pairSync"], win));
  o.set("drop", drop(s["drop"]));
  o.set("fullkvm", Json{{"unlock", off(full["unlock"])}, {"unlockAsk", rev >= 12 && off(full["unlockAsk"])}, {"unlockPhones", yes(full["unlockPhones"])}, {"unlockComputers", off(full["unlockComputers"])}});
  if (win) o.set("phoneKeys", phoneKeys(s["phoneKeys"])), o.set("unlocker", unlocker(s["unlocker"]));
  o.set("wake", Json{{"peers", wakePeers(s["wake"]["peers"])}});
  Json hidden = once(texts(pca["hidden"], [](const Text &x) { return !x.empty() && js::length(x) <= 1024; }));
  first(hidden.items(), 500);
  o.set("pcApps", Json{{"allow", off(pca["allow"])}, {"moveWindows", off(pca["moveWindows"])},
    {"moveKey", one(pca["moveKey"], {"ControlRight", "ControlLeft", "ShiftRight", "ShiftLeft", "AltRight", "AltLeft", "MetaRight", "MetaLeft"}, "ControlRight")}, {"hidden", hidden}});

  Json manage = texts(ph["manageApps"], [](const Text &x) { return !x.empty() && js::length(x) <= 100; });
  last(manage.items(), 32);
  k = Json{{"sound", off(ph["sound"])}, {"bitrateMbps", whole(num(ph["bitrateMbps"], 8, 2, 40))}, {"maxSize", one(ph["maxSize"], {1920, 1600, 1280, 1024}, 0)}};
  if (win) k.set("appDensity", one(ph["appDensity"], {100, 85, 75, 66}, 100));
  k.set("wallpaper", yes(ph["wallpaper"])), k.set("input", one(ph["input"], {"phone"}, "adb"));
  if (win) k.set("tvAdb", off(ph["tvAdb"]));
  k.set("inputPicked", off(ph["inputPicked"])), k.set("mirror", one(ph["mirror"], {"adb", "native"}, "auto")), k.set("soundVia", one(ph["soundVia"], {"adb", "native"}, "auto"));
  if (win) k.set("controls", rev >= 11 ? one(ph["controls"], {"side"}, "top") : "top");
  else k.set("panel", yes(ph["panel"]));
  k.set("enterSends", yes(ph["enterSends"])), k.set("enterAll", off(ph["enterAll"])), k.set("uhid", off(ph["uhid"])), k.set("arrowSwipe", off(ph["arrowSwipe"])), k.set("adbHold", yes(ph["adbHold"]));
  if (win) k.set("fingerUnlock", off(ph["fingerUnlock"]));
  k.set("hopWake", yes(ph["hopWake"])), k.set("hover", yes(ph["hover"])), k.set("direct", off(ph["direct"])), k.set("engine", one(ph["engine"], {"scrcpy"}, "own")), k.set("fps", one(ph["fps"], {30, 120}, 60)), k.set("lowLatency", off(ph["lowLatency"])), k.set("manageApps", manage);
  o.set("phone", k);

  k = Json{{"ble", yes(net["ble"])}, {"blePc", off(net["blePc"])}, {"bleWifiOff", yes(net["bleWifiOff"])}, {"bleSteady", off(net["bleSteady"])}, {"autoPhone", off(net["autoPhone"])}, {"hotspots", hotspots(net["hotspots"])},
    {"tailscale", yes(net["tailscale"])}, {"bleInput", off(net["bleInput"])}, {"fallback", off(net["fallback"])}, {"keepDevice", off(net["keepDevice"])}, {"relay", relay(net["relay"])}};
  if (win) k.set("bleRole", one(net["bleRole"], {"pc", "phone"}, "auto")), k.set("bleRoleBy", bleRoles(net["bleRoleBy"]));
  else {
    Text iface;
    for (const char ch : net["iface"].s()) if (iface.size() < 32 && (alnum(ch) || (ch && strchr("_.:@-", ch)))) iface += ch;
    k.set("keepWifi", yes(net["keepWifi"])), k.set("iface", iface);
  }
  if (off(net["filesDirect"])) k.set("filesDirect", true); // only the C++ engine has it (fastlink.h)
  o.set("net", k);
  o.set("mount", Json{{"on", off(s["mount"]["on"])}});
  o.set("drive", drive(s["drive"], win));
  o.set("hub", Json{{"calls", off(hub["calls"])}, {"messages", off(hub["messages"])}, {"media", off(hub["media"])}, {"files", off(hub["files"])}, {"callAudio", yes(hub["callAudio"])}, {"btDevices", btDevices(hub["btDevices"])},
    {"callVia", one(hub["callVia"], {"bt", "link"}, "auto")}, {"callRing", yes(hub["callRing"])}, {"callPause", off(hub["callPause"])}, {"shareMount", off(hub["shareMount"])}, {"shareServe", off(hub["shareServe"])},
    {"shareFolder", cut(hub["shareFolder"], 1000)}, {"tether", off(hub["tether"])}, {"phoneNet", off(hub["phoneNet"])}});
  o.set("macApps", Json{{"on", off(s["macApps"]["on"])}});
  Json skipped = texts(setup["skipped"], any);
  first(skipped.items(), 10);
  o.set("setup", Json{{"skipped", skipped}, {"done", on(setup["done"], !setup["skipped"].list().empty())}});
  o.set("ui", look(s["ui"]));
  o.set("windows", isObject(s["windows"]) ? s["windows"] : object());
  o.set("modules", modules(s["modules"]));
  o.set("deckOff", s["deckOff"].yes());
  o.set("deck", isObject(s["deck"]) && js::length(s["deck"].text()) < 400000 ? s["deck"] : Json());
  if (const Json &git = s["deckGitHub"]; git.kind() == Json::String && !git.s().empty() && js::length(git.s()) < 2000) o.set("deckGitHub", git); // sealed
  const Json &op = obs["port"], &pass = obs["pass"];
  o.set("deckObs", isObject(obs) ? Json{{"port", integer(op) && op.num() > 0 && op.num() < 65536 ? op : Json(4455)}, {"pass", pass.kind() == Json::String && js::length(pass.s()) < 2000 ? pass : Json("")}} : Json());
  return o;
}

bool settings::apply(Json &settings, const std::string &section, const Json &partial, bool win) {
  if (!isObject(partial) || !settings.has(section)) return false;
  Json all = settings, part = object();
  for (const Json *from : {&settings[section], &partial}) for (const auto &x : entries(*from)) part.set(x.first, x.second);
  all.set(section, part);
  const Json next = normalize(all, win)[section];
  const bool changed = next.text() != settings[section].text();
  settings.set(section, next);
  return changed;
}

// mac/store.js: what a file doesn't hold is as it was there from the start, and what it holds stays as it is but for what's checked below.
static const char *const kMac = R"json({"macId":null
  ,"macName":null
  ,"rev":9
  ,"sharing":{"on":false,"displayId":null,"audio":false,"remote":true,"pace":"fast","codec":"h264","webrtc":false,"fps":0}
  ,"virtual":{"enabled":true,"width":1920,"height":1080,"hiDPI":false,"hz":60}
  ,"virtuals":[]
  ,"bitrateMbps":30
  ,"streamInput":true
  ,"streamMaxHeight":1080
  ,"kvm":{"pcSide":"right","along":null,"mouse":false,"keyboard":false,"driveOther":true,"beDriven":true,"resistancePx":0,"stopFlicks":false,"crossCooldownMs":250,"arrivalGuardMs":500,"arrivalGuardPx":8,"crossingModifier":"","stayFullscreen":false,"speed":1,"reverseScroll":false,"scrollSpeed":1,"linked":true,"linkedBy":{},"portalsOn":false,"portalsByPeer":{},"gestures":true,"shakeHome":false,"crossAnim":true,"syncPads":false,"ble":true,"hotkeySwitch":false}
  ,"keys":{"swapCtrlCmd":true,"hotkey":"AltRight","lockKeys":"F14","emergencyKeys":"Control+Alt+Command+Escape","modMap":{"on":false,"keys":{}},"presets":null}
  ,"clipboard":{"enabled":false,"send":true,"receive":true,"mode":"instant","skipConcealed":true,"maxKB":256,"historySize":20,"historyPaused":false,"historyToTop":true,"images":false,"queue":true,"queueLatest":false}
  ,"ui":{"tab":"overview","setupSkipped":"","setupDone":false,"language":"","style":"glass","theme":"system","accent":"","themeAccent":"","backdrop":"","logo":"","brand":""}
  ,"app":{"openAtLogin":false,"keepAwake":true,"keepAwakeAlways":false,"hud":true,"proximityLock":false,"inputProtocol":"udp","tcpPort":0,"udpPort":0,"onePort":false,"keepPinging":false,"localApi":false,"lockTogether":false,"hideFromShares":false,"proximityLockAway":false}
  ,"updates":{"auto":true,"remind":true,"notified":"","skipped":"","install":false}
  ,"audio":{"send":false,"receive":false,"muteLocal":false,"engine":"helper","volume":1,"phoneMedia":false,"micSend":false,"micReceive":false,"micDevice":"","micOut":"","micFollow":false,"micFollowMs":2000,"routes":{},"sync":false,"buffer":0}
  ,"rezume":{"on":false,"hotkey":"","send":true,"receive":true,"web":true,"docs":true,"apps":true,"mirror":true,"push":true,"notify":false,"taskbar":true,"tray":true,"tab":true,"video":true,"windows":false,"newWindows":true,"newFiles":true,"live":false,"windowApps":{},"fileApps":{},"with":null}
  ,"remote":{"allow":false}
  ,"camera":{"on":false,"share":false,"device":"","virtual":false,"rotate":0,"target":"obs"}
  ,"terminal":{"allowPc":false,"connectPc":false}
  ,"files":{"flick":"glow","flickThrow":false,"dragShow":true,"dragStyle":"edge","shelf":false,"acceptDrops":false,"folder":"","reveal":true,"dragEdge":false,"flickOpen":false,"clipReceived":false,"outboxHours":24,"plain":false,"shortcuts":false,"copyKeys":"Control+Alt+C","pasteKeys":"Control+Alt+V"}
  ,"notifs":{"send":false,"receive":false,"hideText":false,"muted":[],"style":"","look":"card","at":"","otpCopy":false,"takeAll":false,"followDnd":false,"quiet":{"on":false,"from":"22:00","to":"07:00"},"phoneApps":{},"fromApps":{},"batteryAlerts":false,"disconnectAlerts":false}
  ,"apps":{"offer":false,"onVirtual":false,"moveWindows":false,"moveKey":"MetaRight","hidden":[]}
  ,"papps":{"on":false}
  ,"phone":{"sound":false,"bitrateMbps":8,"maxSize":0,"wallpaper":true,"input":"adb","inputPicked":false,"mirror":"auto","soundVia":"auto","enterSends":true,"enterAll":false,"arrowSwipe":false,"hover":true,"hopWake":true,"adbHold":true,"fingerUnlock":false,"uhid":false,"direct":false,"lowLatency":false,"keepPanelOff":false,"manageApps":[]}
  ,"mount":{"on":false}
  ,"drive":{"on":false,"folder":""}
  ,"hub":{"calls":false,"messages":false,"media":false,"files":false,"callAudio":true,"callVia":"auto","callRing":true,"callPause":false,"shareMount":false,"shareServe":false,"shareFolder":"","tether":false,"phoneNet":false}
  ,"net":{"ble":true,"blePc":false,"bleWifiOff":true,"autoPhone":false,"hotspots":{},"tailscale":true,"bleInput":false,"fallback":false,"keepDevice":false}
  ,"ancs":{"notif":false,"call":false,"media":false,"battery":false,"talk":true,"ring":true,"mic":"","out":"","book":false,"mode":"app","off":false,"dev":null}
  ,"receive":{"on":false,"fullScreen":false,"input":true,"framegen":false,"bar":"top","webrtc":false}
  ,"wake":{"peers":{}}
  ,"pairSync":{}
  ,"smb":{"connectPc":false,"sharing":false,"folder":"","secret":""}
  ,"web":{"on":false,"port":47870,"screen":true,"control":true,"camera":true,"mic":true}
  ,"modules":{"off":[],"was":[]}
})json";

Json settings::mac(const Json &s) {
  Json start;
  Json::parse(kMac, start);
  Json o = start;
  for (const auto &[k, v] : entries(s)) o.set(k, v);
  for (const char *k : {"wake", "sharing", "virtual", "kvm", "keys", "clipboard", "ui", "app", "audio", "terminal", "files", "smb", "apps", "receive", "papps", "notifs", "updates", "phone", "mount", "drive", "hub", "camera", "remote", "web", "ancs", "net"}) {
    Json part = start[k];
    for (const auto &[x, v] : entries(s[k])) part.set(x, v);
    o.set(k, part);
  }
  o.ref("sharing").set("on", false); // screen sharing never starts by itself
  o.set("ancs", ancs(s["ancs"]));
  Json &app = o.ref("app"), &kvm = o.ref("kvm"), &keys = o.ref("keys"), &ui = o.ref("ui");
  for (const char *k : {"proximityLock", "proximityLockAway"}) app.set(k, Json(app[k].yes()));
  kvm.set("crossingModifier", one(kvm["crossingModifier"], {"Command", "Control", "Alt", "Shift"}, ""));
  kvm.set("crossCooldownMs", timing(kvm["crossCooldownMs"], 250, 500)), kvm.set("arrivalGuardMs", timing(kvm["arrivalGuardMs"], 500, 500)), kvm.set("arrivalGuardPx", timing(kvm["arrivalGuardPx"], 8, 32));
  keys.set("modMap", modmap::clean(keys["modMap"], true)), keys.set("presets", presets::clean(keys["presets"]));
  o.set("rezume", rezume(s["rezume"])), o.set("modules", modules(s["modules"]));
  const Json checked = look(ui);
  for (const char *k : {"language", "style", "theme", "accent", "themeAccent", "backdrop", "logo", "brand"}) ui.set(k, checked[k]);
  if (js::truthy(s["ui"]["setupSkipped"]) && !s["ui"].has("setupDone")) ui.set("setupDone", true);
  const double rev = js::truthy(s["rev"]) ? numberOf(s["rev"]) : 0;
  if (rev < 7) o.ref("clipboard").set("mode", "instant"), o.set("rev", 7); // the clipboard is instant from the start
  if (rev < 8) { // an upgrade never turns the camera on
    if (!js::truthy(o["camera"]["share"])) o.ref("camera").set("on", false);
    o.set("rev", 8);
  }
  if (rev < 9) { // Right Command: most Mac keyboards have no Right Control
    if (o["apps"]["moveKey"].is("ControlRight")) o.ref("apps").set("moveKey", "MetaRight");
    o.set("rev", 9);
  }
  return o;
}

} // namespace td
