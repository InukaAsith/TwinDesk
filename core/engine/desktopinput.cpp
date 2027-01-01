// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "desktopinput.h"
#include "js.h"
#include "program.h"
#include <algorithm>
#include <cmath>
#include <regex>

namespace td {
namespace accel {
namespace {

const char *const kSpace = " \t\r\n\v\f";
std::string trim(const std::string &s) {
  const size_t a = s.find_first_not_of(kSpace);
  return a == s.npos ? "" : s.substr(a, s.find_last_not_of(kSpace) - a + 1);
}
std::string lower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](uint8_t c) { return char(tolower(c)); });
  return s;
}
bool has(const std::string &s, const char *word) { return lower(s).find(word) != std::string::npos; }
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> l;
  for (size_t at = 0;;) {
    const size_t end = s.find('\n', at);
    l.push_back(s.substr(at, end == s.npos ? s.npos : end - at));
    if (end == s.npos) return l;
    at = end + 1;
  }
}
// Number(v), kept within -1..1; 0 when it's none.
double speed(const std::string &v) {
  const std::string t = trim(v);
  if (t.empty()) return 0;
  static const std::regex decimal("[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?");
  if (t.size() > 60) return 0;
  const double n = std::regex_match(t, decimal) ? strtod(t.c_str(), nullptr) : 0;
  return std::isfinite(n) ? std::clamp(n, -1.0, 1.0) : 0;
}
double speed(const Json &v) { return v.kind() == Json::Number ? std::clamp(v.num(), -1.0, 1.0) : v.kind() == Json::String ? speed(v.s()) : v.is(true) ? 1 : 0; }
const char *profile(const std::string &v) { return has(v, "flat") ? "flat" : "adaptive"; }
bool on(const std::string &v) {
  std::string s;
  for (const char c : v) if (c != '\'' && c != '"') s += c;
  s = lower(trim(s));
  return s == "true" || s == "1" || s == "enabled" || s == "yes";
}
bool on(const Json &v, bool other) { return v.kind() == Json::Null ? other : on(js::str(v)); }
Json made(const char *profile, double speed, bool tap = true, bool natural = false) { // a desktop we can't read: taps on, as most set them
  return Json{{"accelProfile", profile}, {"accelSpeed", speed}, {"padTap", tap}, {"padNatural", natural}};
}

void gnome(const Exec &exec, std::function<void(Json)> done) {
  struct Four { std::optional<std::string> v[4]; int left = 4; };
  const auto all = std::make_shared<Four>();
  const std::string schema = "org.gnome.desktop.peripherals.";
  const std::pair<const char *, const char *> keys[] = {{"mouse", "accel-profile"}, {"mouse", "speed"}, {"touchpad", "tap-to-click"}, {"touchpad", "natural-scroll"}};
  for (int k = 0; k < 4; k++) exec({"gsettings", "get", schema + keys[k].first, keys[k].second}, 2000, [all, k, done](std::optional<std::string> s) {
    all->v[k] = std::move(s);
    if (--all->left) return;
    const auto &v = all->v;
    if (!v[0] && !v[1]) return done(Json());
    done(made(profile(v[0].value_or("")), speed(v[1].value_or("")), v[2] ? on(*v[2]) : true, v[3] ? on(*v[3]) : false));
  });
}
// hyprctl getoption … -j: {"str": "flat"} and {"float": 0.25}.
void hyprland(const Exec &exec, std::function<void(Json)> done) {
  struct Four { std::optional<std::string> v[4]; int left = 4; };
  const auto all = std::make_shared<Four>();
  const char *const keys[] = {"input:accel_profile", "input:sensitivity", "input:touchpad:tap-to-click", "input:touchpad:natural_scroll"};
  for (int k = 0; k < 4; k++) exec({"hyprctl", "getoption", keys[k], "-j"}, 2000, [all, k, done](std::optional<std::string> s) {
    all->v[k] = std::move(s);
    if (--all->left) return;
    if (!all->v[0] && !all->v[1]) return done(Json());
    Json j[4];
    for (int i = 0; i < 4; i++) if (!all->v[i] || !Json::parse(*all->v[i], j[i])) j[i] = Json();
    const auto whole = [&](int i, bool other) { const Json &n = j[i]["int"]; return n.kind() == Json::Number && n.num() == std::floor(n.num()) ? n.num() != 0 : other; };
    done(made(profile(js::str(j[0]["str"])), speed(j[1]["float"]), whole(2, true), whole(3, false)));
  });
}

// niri's config.kdl, one node a line: nodes end at a newline or a semicolon and a block may sit on one line. A // comment is out; what's inside a
// string is the string's.
std::vector<std::string> niriLines(const std::string &t) {
  std::string o;
  bool inside = false;
  for (size_t k = 0; k < t.size(); k++) {
    const char c = t[k];
    if (inside) {
      o += c;
      if (c == '\\') { if (++k < t.size()) o += t[k]; }
      else if (c == '"') inside = false;
    } else if (c == '"') inside = true, o += c;
    else if (c == '/' && k + 1 < t.size() && t[k + 1] == '/') {
      while (k < t.size() && t[k] != '\n') k++;
      o += '\n';
    } else if (c == ';') o += '\n';
    else if (c == '{') o += " {\n";
    else if (c == '}') o += "\n}\n";
    else o += c;
  }
  auto l = lines(o);
  for (auto &x : l) x = trim(x);
  return l;
}
std::optional<std::vector<std::string>> niriBlock(const std::vector<std::string> &l, const std::string &name) {
  const auto at = std::find_if(l.begin(), l.end(), [&](const std::string &x) { return x.rfind(name, 0) == 0 && trim(x.substr(name.size())).rfind('{', 0) == 0; });
  if (at == l.end()) return {};
  std::vector<std::string> o;
  long depth = 0;
  for (auto i = at; i != l.end(); ++i) {
    if (i != at && depth == 1) o.push_back(*i);
    depth += int(std::count(i->begin(), i->end(), '{') - std::count(i->begin(), i->end(), '}'));
    if (depth <= 0 && i != at) break;
  }
  return o;
}
bool wordChar(char c) { return isalnum(uint8_t(c)) || c == '_'; }
// A node of that name with nothing of a longer one; dash: nor name-more.
bool node(const std::string &l, const std::string &name, bool dash) {
  if (l.rfind(name, 0)) return false;
  return l.size() == name.size() || (!wordChar(l[name.size()]) && !(dash && l[name.size()] == '-'));
}

} // namespace

Json byDefault() { return made("adaptive", 0); }

// kcminputrc: a [Libinput][vendor][product][name] group for each device, PointerAccelerationProfile (libinput's: 1 flat, 2 adaptive) and
// PointerAcceleration. The first that sets either and isn't a touchpad: the mouse.
Json kde(const std::string &text) {
  std::string group;
  std::vector<std::pair<std::string, std::pair<const char *, double>>> devices;
  bool tap = true, natural = false;
  const auto value = [](const std::string &l, const char *name) -> std::optional<std::string> { // name = value, up to the next space
    const std::string t = trim(l), n = name;
    if (t.rfind(n, 0)) return {};
    size_t k = t.find_first_not_of(kSpace, n.size());
    if (k == t.npos || t[k] != '=') return {};
    k = t.find_first_not_of(kSpace, k + 1);
    if (k == t.npos) return {};
    return t.substr(k, t.find_first_of(kSpace, k) == t.npos ? t.npos : t.find_first_of(kSpace, k) - k);
  };
  for (const std::string &l : lines(text)) {
    const std::string t = trim(l);
    if (t.size() > 1 && t[0] == '[' && t.back() == ']') { group = t.substr(1, t.size() - 2); continue; }
    if (group.rfind("Libinput]", 0)) continue;
    if (has(group, "touchpad")) {
      if (const auto v = value(l, "TapToClick")) tap = on(*v);
      if (const auto v = value(l, "NaturalScroll")) natural = on(*v);
      continue;
    }
    const auto p = value(l, "PointerAccelerationProfile"), s = p ? std::nullopt : value(l, "PointerAcceleration");
    if (!p && !s) continue;
    auto d = std::find_if(devices.begin(), devices.end(), [&](const auto &x) { return x.first == group; });
    if (d == devices.end()) d = devices.insert(devices.end(), {group, {"adaptive", 0}});
    if (p) {
      static const std::regex one("[+]?0*1(\\.0*)?");
      d->second.first = std::regex_match(p->substr(0, 60), one) ? "flat" : "adaptive";
    } else d->second.second = speed(*s);
  }
  return devices.empty() ? made("adaptive", 0, tap, natural) : made(devices[0].second.first, devices[0].second.second, tap, natural);
}

// swaymsg -t get_inputs -r: the first pointer's libinput {accel_profile, accel_speed}.
Json sway(const std::string &text) {
  Json l;
  if (!Json::parse(text, l) || l.kind() != Json::Array) return {};
  const auto first = [&](const char *type) -> const Json * {
    for (const Json &i : l.list()) if (i["type"].is(type) && js::truthy(i["libinput"])) return &i["libinput"];
    return nullptr;
  };
  const Json *d = first("pointer"), *t = first("touchpad");
  if (!d && !t) return {};
  const bool tap = !t || on((*t)["tap"], true), natural = t && on((*t)["natural_scroll"], false);
  return d ? made(profile(js::str((*d)["accel_profile"])), speed((*d)["accel_speed"]), tap, natural) : made("adaptive", 0, tap, natural);
}

// The acceleration is the mouse block's where it sets one, else the touchpad's.
Json niri(const std::string &text) {
  const auto l = niriLines(text);
  const auto pad = niriBlock(l, "touchpad"), mouse = niriBlock(l, "mouse");
  const auto any = [&](const char *name, bool dash) { return pad && std::any_of(pad->begin(), pad->end(), [&](const std::string &x) { return node(x, name, dash); }); };
  Json o = made("adaptive", 0, any("tap", true), any("natural-scroll", false));
  const auto take = [&](const std::optional<std::vector<std::string>> &block) {
    bool some = false;
    if (block) for (const std::string &x : *block) {
      if (x.rfind("accel-speed", 0) == 0 && x.size() > 11 && strchr(kSpace, x[11])) {
        const std::string v = trim(x.substr(11));
        some = true, o.set("accelSpeed", speed(v.substr(0, v.find_first_of(kSpace))));
      } else if (x.rfind("accel-profile", 0) == 0 && x.size() > 13 && strchr(kSpace, x[13])) some = true, o.set("accelProfile", profile(x));
    }
    return some;
  };
  if (!take(mouse)) take(pad);
  return o;
}

std::string mode(const Env &env) {
  const std::string e = trim(env("TWINDESK_POINTER"));
  return e == "output" || e == "box" ? e : has(env("XDG_CURRENT_DESKTOP"), "cosmic") ? "output" : "";
}

void read(const Env &env, const Exec &exec, std::function<std::optional<std::string>(const std::string &)> file, std::function<void(Json)> done) {
  const std::string desk = lower(env("XDG_CURRENT_DESKTOP"));
  const auto is = [&](const char *w) { return desk.find(w) != desk.npos; };
  const auto then = [done = std::move(done)](Json r) { done(r.kind() == Json::Object ? std::move(r) : byDefault()); };
  const std::string own = env("XDG_CONFIG_HOME"), dir = own.empty() ? env("HOME") + "/.config" : own;
  if (!env("NIRI_SOCKET").empty() || is("niri")) {
    const auto t = file(dir + "/niri/config.kdl");
    return then(t ? niri(*t) : made("adaptive", 0, true, true)); // no config: niri's default one, tap and natural-scroll on
  }
  if (!env("HYPRLAND_INSTANCE_SIGNATURE").empty()) return hyprland(exec, then);
  if (!env("SWAYSOCK").empty()) return exec({"swaymsg", "-t", "get_inputs", "-r"}, 2000, [then](std::optional<std::string> s) { then(s ? sway(*s) : Json()); });
  if (is("kde")) {
    const auto t = file(dir + "/kcminputrc");
    return then(t ? kde(*t) : Json()); // never changed: libinput's default
  }
  if (is("gnome") || is("unity") || is("budgie") || is("pantheon")) return gnome(exec, then);
  then(Json());
}

Exec programs(Loop &loop, std::shared_ptr<bool> alive) {
  struct Running { std::map<int, std::unique_ptr<Program>> all; int next = 0; };
  return [&loop, alive, r = std::make_shared<Running>()](std::vector<std::string> command, int ms, std::function<void(std::optional<std::string>)> done) {
    const int n = ++r->next;
    Program::Options o;
    o.ms = ms, o.most = 1024 * 1024;
    r->all[n] = std::make_unique<Program>(loop, std::move(command), std::move(o), [&loop, alive, w = std::weak_ptr<Running>(r), n, done = std::move(done)](const Program::Result &x) {
      loop.post([w, n] { if (const auto r = w.lock()) r->all.erase(n); }); // not inside its own call
      if (*alive) done(x.code == 0 ? std::optional<std::string>(trim(x.out)) : std::nullopt);
    });
  };
}

} // namespace accel

PointerAccel::PointerAccel(Clock &clock, accel::Env env, accel::Exec exec, std::function<std::optional<std::string>(const std::string &)> file, std::function<void(const Json &)> change)
    : clock_(clock), env_(std::move(env)), exec_(std::move(exec)), file_(std::move(file)), change_(std::move(change)), now_(accel::byDefault()) {
  if (!env_("WAYLAND_DISPLAY").empty()) again();
}
PointerAccel::~PointerAccel() {
  *alive_ = false;
  clock_.cancel(timer_);
}
void PointerAccel::again() {
  timer_ = clock_.after(30000, [this] { again(); }); // the desktop's mouse settings changed meanwhile
  accel::read(env_, exec_, file_, [this, alive = alive_](Json r) {
    if (!*alive || r.text() == now_.text()) return;
    now_ = std::move(r), change_(get());
  });
}
Json PointerAccel::get() const {
  Json o = now_;
  o.set("pointerMode", accel::mode(env_));
  return o;
}

// ---- input methods ----

namespace {
bool digits(const std::string &s, size_t from) { return std::all_of(s.begin() + long(from), s.end(), [](uint8_t c) { return isdigit(c); }); }
bool words(const std::string &s, size_t from) { return std::all_of(s.begin() + long(from), s.end(), [](uint8_t c) { return isalnum(c) || c == '_'; }); }
bool one(const std::string &s, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *x) { return s == x; }); }
} // namespace

// Fcitx 5's and IBus's names.
std::string InputMethods::language(const std::string &e) {
  if (one(e, {"mozc", "mozc-jp", "anthy", "kkc", "skk"})) return "ja";
  const std::string b = e.rfind("table:", 0) ? e : e.substr(6);
  if (one(e, {"chewing", "new-chewing", "zhuyin", "bopomofo", "mcbopomofo"}) || (b.rfind("cangjie", 0) == 0 && digits(b, 7)) || (b.rfind("quick", 0) == 0 && digits(b, 5))) return "zh-Hant";
  if (one(e, {"pinyin", "libpinyin", "shuangpin", "sunpinyin", "googlepinyin", "rime", "wbx"}) || (b.rfind("wubi", 0) == 0 && words(b, 4))) return "zh-Hans";
  return e == "hangul" ? "ko" : "";
}

// A switch may wait for the engine to load the first time (libpinyin: over a second).
void InputMethods::run(std::vector<std::string> command, std::function<void(std::string)> then) {
  const int ms = command.size() > 2 ? 4000 : 1000;
  exec_(std::move(command), ms, [alive = alive_, then = std::move(then)](std::optional<std::string> s) { if (*alive) then(s.value_or("")); });
}
void InputMethods::kind(std::function<void()> then) {
  if (!kind_.empty()) return then();
  if (probing_) return waiting_.push_back(std::move(then));
  if (checked_ && clock_.now() - *checked_ < 30000) return then();
  checked_ = clock_.now(), probing_ = true;
  waiting_.push_back(std::move(then));
  const auto over = [this](const char *k) {
    kind_ = k, probing_ = false;
    for (const auto &fn : std::exchange(waiting_, {})) fn();
  };
  run({"fcitx5-remote", "-n"}, [this, over](const std::string &s) {
    if (!s.empty()) return over("fcitx5");
    run({"ibus", "engine"}, [over](const std::string &s) { over(s.empty() ? "" : "ibus"); });
  });
}
void InputMethods::now(bool again, Found then) {
  kind([this, again, then = std::move(then)] {
    if (kind_.empty()) return then({});
    const bool fcitx = kind_ == "fcitx5";
    run(fcitx ? std::vector<std::string>{"fcitx5-remote", "-n"} : std::vector<std::string>{"ibus", "engine"}, [this, again, fcitx, then](const std::string &engine) {
      if (engine.empty()) { // it stopped: the other one may have taken over
        kind_.clear(), checked_.reset();
        return again ? now(false, then) : then({});
      }
      if (!fcitx) return then(Now{engine, true});
      run({"fcitx5-remote"}, [then, engine](const std::string &s) { then(Now{engine, s == "2"}); });
    });
  });
}
void InputMethods::enabled(std::function<void(std::vector<std::string>)> then) {
  // Fcitx 5's enabled ones are in its profile; trying each name is simpler and as good.
  if (kind_ != "ibus") return then({"mozc", "anthy", "kkc", "skk", "chewing", "cangjie", "quick", "zhuyin", "pinyin", "shuangpin", "rime", "wbx", "hangul"});
  // GNOME keeps them in its input sources ([('xkb', 'us'), ('ibus', 'mozc-jp')]), elsewhere IBus's own.
  run({"gsettings", "get", "org.gnome.desktop.input-sources", "sources"}, [this, then = std::move(then)](const std::string &gnome) {
    run({"ibus", "read-config"}, [gnome, then](const std::string &config) {
      std::vector<std::string> l;
      const auto add = [&l](const std::string &s) { if (std::find(l.begin(), l.end(), s) == l.end()) l.push_back(s); };
      static const std::regex source("\\('ibus',\\s*'([^']+)'\\)");
      for (std::sregex_iterator it(gnome.begin(), gnome.end(), source), end; it != end; ++it) add((*it)[1]);
      const std::string key = "preload-engines:";
      for (size_t at = config.find(key); at != config.npos; at = config.find(key, at + 1)) {
        const size_t open = config.find_first_not_of(accel::kSpace, at + key.size()), close = open == config.npos ? open : config.find(']', open);
        if (close == config.npos || config[open] != '[') continue;
        for (size_t k = open + 1; k <= close;) {
          const size_t end = std::min(config.find(',', k), close);
          std::string s = accel::trim(config.substr(k, end - k));
          if (!s.empty() && s[0] == '\'') s.erase(0, 1);
          if (!s.empty() && s.back() == '\'') s.pop_back();
          if (!s.empty()) add(s);
          k = end + 1;
        }
        break;
      }
      for (const char *s : {"mozc-jp", "anthy", "libpinyin", "pinyin", "chewing", "hangul"}) add(s);
      then(std::move(l));
    });
  });
}
void InputMethods::select(const std::string &lang, std::function<void()> then) {
  now(true, [this, lang, then = std::move(then)](std::optional<Now> was) {
    if (!was || (was->active && language(was->engine) == lang)) return then();
    enabled([this, lang, was = *was, then](std::vector<std::string> l) { next(std::move(l), 0, lang, was, then); });
  });
}
void InputMethods::next(std::vector<std::string> l, size_t k, const std::string &lang, Now was, std::function<void()> then) {
  while (k < l.size() && (lang.empty() || language(l[k]) != lang)) k++;
  if (k == l.size()) return then();
  const std::string engine = l[k];
  const bool fcitx = kind_ == "fcitx5";
  const auto kept = [this, was, then] {
    if (!before_) before_ = was;
    then();
  };
  run(fcitx ? std::vector<std::string>{"fcitx5-remote", "-s", engine} : std::vector<std::string>{"ibus", "engine", engine}, [=](const std::string &) {
    run(fcitx ? std::vector<std::string>{"fcitx5-remote", "-n"} : std::vector<std::string>{"ibus", "engine"}, [=](const std::string &s) {
      if (s != engine) return next(l, k + 1, lang, was, then); // not enabled or not installed here
      fcitx ? run({"fcitx5-remote", "-o"}, [kept](const std::string &) { kept(); }) : kept();
    });
  });
}
void InputMethods::restore(std::function<void()> then) {
  const auto was = std::exchange(before_, std::nullopt);
  if (!was || was->engine.empty() || kind_.empty()) return then();
  if (kind_ == "ibus") return run({"ibus", "engine", was->engine}, [then](const std::string &) { then(); });
  run({"fcitx5-remote", "-s", was->engine}, [this, was, then](const std::string &) {
    if (was->active) return then();
    run({"fcitx5-remote", "-c"}, [then](const std::string &) { then(); });
  });
}
void InputMethods::turn() {
  if (turning_ || queue_.empty()) return;
  turning_ = true;
  const Json a = std::move(queue_.front());
  queue_.pop_front();
  const auto then = [this] { turning_ = false, turn(); };
  js::truthy(a["restore"]) ? restore(then) : select(a["lang"].s(), then);
}

HelperCalls InputMethods::wrap(HelperCalls to) {
  HelperCalls o;
  o.request = [this, ask = to.request](const std::string &cmd, Json args, std::function<void(bool, const Json &)> done) {
    if (cmd != "keyLayout") return ask(cmd, std::move(args), std::move(done));
    struct Both { bool failed = false, can = false; Json r; std::string lang; int left = 2; };
    const auto b = std::make_shared<Both>();
    const auto over = [b, done] {
      if (b->failed || --b->left) return;
      Json o = b->r.kind() == Json::Object ? b->r : Json{{"selectInput", b->can}};
      o.set("selectInput", b->can);
      if (!b->lang.empty()) o.set("im", b->lang);
      done(true, o);
    };
    ask(cmd, std::move(args), [b, over, done](bool ok, const Json &r) { ok ? (b->r = r, over()) : (b->failed = true, done(false, r)); });
    kind([this, b] { b->can = !kind_.empty(); });
    now(true, [b, over](std::optional<Now> n) {
      if (n && n->active) b->lang = language(n->engine);
      over();
    });
  };
  o.send = [this, say = to.send](const std::string &cmd, Json args) {
    if (cmd != "selectInput") return say(cmd, std::move(args));
    queue_.push_back(std::move(args)), turn();
  };
  return o;
}

} // namespace td
