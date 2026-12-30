// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "keys.h"
#include "letters.h"
#include <filesystem>
#include <fstream>

namespace td {
namespace {

using Text = std::vector<uint32_t>;
bool either(const std::string &s, std::initializer_list<const char *> l) {
  return std::any_of(l.begin(), l.end(), [&](const char *x) { return s == x; });
}
std::vector<std::string> split(const std::string &s) { // .split('+')
  std::vector<std::string> o(1);
  for (const char c : s) {
    if (c == '+') o.emplace_back();
    else o.back() += c;
  }
  return o;
}
bool unique(const std::vector<std::string> &l) { return std::set<std::string>(l.begin(), l.end()).size() == l.size(); }
bool isF(const std::string &k, int from, int to) { // F1 to F24, no F01
  if (k.size() < 2 || k.size() > 3 || k[0] != 'F' || k[1] < '1' || k[1] > '9' || (k.size() == 3 && !isdigit(uint8_t(k[2])))) return false;
  const int n = atoi(k.c_str() + 1);
  return n >= from && n <= to;
}
bool isLetterOrDigit(const std::string &k) { return k.size() == 1 && ((k[0] >= 'A' && k[0] <= 'Z') || (k[0] >= '0' && k[0] <= '9')); }
bool sided(const std::string &code, std::initializer_list<const char *> l) { // ShiftLeft, ShiftRight…
  return std::any_of(l.begin(), l.end(), [&](const char *x) { return code == std::string(x) + "Left" || code == std::string(x) + "Right"; });
}

Text text(const std::string &s) {
  Text o;
  for (size_t k = 0; k < s.size();) {
    const uint8_t c = uint8_t(s[k]);
    const size_t len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
    uint32_t u = len == 1 ? c : c & (0xff >> (len + 1));
    for (size_t n = 1; n < len; n++) u = u << 6 | (k + n < s.size() ? uint8_t(s[k + n]) & 63u : 0);
    o.push_back(u), k += len;
  }
  return o;
}
void add(std::string &o, uint32_t v) {
  if (v < 0x80) o += char(v);
  else if (v < 0x800) o += char(0xc0 | v >> 6), o += char(0x80 | (v & 63));
  else if (v < 0x10000) o += char(0xe0 | v >> 12), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
  else o += char(0xf0 | v >> 18), o += char(0x80 | (v >> 12 & 63)), o += char(0x80 | (v >> 6 & 63)), o += char(0x80 | (v & 63));
}
template <size_t N> bool in(const letters::Range (&l)[N], uint32_t c) {
  const auto x = std::upper_bound(l, l + N, c, [](uint32_t v, const letters::Range &r) { return v < r.from; });
  return x != l && c <= (x - 1)->to;
}
template <size_t N, size_t M> std::string changed(const std::string &s, const letters::Change (&l)[N], const letters::Whole (&whole)[M]) {
  std::string o;
  for (const uint32_t c : text(s)) {
    const auto w = std::find_if(whole, whole + M, [&](const letters::Whole &x) { return x.from == c; });
    if (w != whole + M) {
      o += w->to;
      continue;
    }
    const auto x = std::find_if(l, l + N, [&](const letters::Change &r) { return c >= r.from && c <= r.to && (c - r.from) % r.step == 0; });
    add(o, x == l + N ? c : uint32_t(int64_t(c) + x->by));
  }
  return o;
}
std::string upper(const std::string &s) { return changed(s, letters::kUpper, letters::kUpperWhole); }
std::string lower(const std::string &s) { return changed(s, letters::kLower, letters::kLowerWhole); }

constexpr size_t kMaxChars = 8;
bool letter(const std::string &c) { return c.size() == 1 && c[0] >= 'a' && c[0] <= 'z'; }
bool alphabet(const std::string &s) { // letters of another alphabet: ö and é aren't
  const Text t = text(s);
  return !t.empty() && t.size() <= kMaxChars && std::all_of(t.begin(), t.end(), [](uint32_t c) { return in(letters::kLetters, c); }) &&
         std::none_of(t.begin(), t.end(), [](uint32_t c) { return in(letters::kLatin, c); });
}
bool printable(const std::string &s) {
  const Text t = text(s);
  return !t.empty() && t.size() <= kMaxChars && std::none_of(t.begin(), t.end(), [](uint32_t c) { return c < 32 || (c >= 0x7f && c < 0xa0); });
}
bool language(const std::string &s) { // ja, ko, zh-Hans
  const size_t dash = std::min(s.find('-'), s.size());
  if (dash < 2 || dash > 3 || !std::all_of(s.begin(), s.begin() + ptrdiff_t(dash), [](char c) { return c >= 'a' && c <= 'z'; })) return false;
  if (dash == s.size()) return true;
  return s.size() - dash >= 3 && s.size() - dash <= 9 && std::all_of(s.begin() + ptrdiff_t(dash) + 1, s.end(), [](char c) { return uint8_t(c) < 128 && isalnum(uint8_t(c)); });
}
size_t units(const std::string &s) {
  size_t n = 0;
  for (const uint32_t c : text(s)) n += c > 0xffff ? 2 : 1;
  return n;
}
ById<std::string> clean(const Json &v, size_t longest) {
  ById<std::string> o;
  for (const auto &[code, ch] : v.map()) if (units(code) <= longest && ch.kind() == Json::String && printable(ch.s())) o[code] = ch.s();
  return o;
}
void mark(std::set<std::string> &l, const std::string &code, bool on) { on ? void(l.insert(code)) : void(l.erase(code)); }

} // namespace

// ---- crossing.js ----
namespace crossing {
std::string modifier(const Json &v) { return either(v.s(), {"Command", "Control", "Alt", "Shift"}) ? v.s() : ""; }
std::string emergency(const Json &v) {
  const std::string other = "Control+Alt+Command+Escape";
  if (v.kind() != Json::String || units(v.s()) > 60) return other;
  std::vector<std::string> parts = split(v.s());
  const std::string key = parts.back();
  parts.pop_back();
  if (!isLetterOrDigit(key) && !isF(key, 1, 20) && !either(key, {"Escape", "Space", "Tab", "Backspace", "Delete", "Enter", "Up", "Down", "Left", "Right"})) return other;
  if (!std::all_of(parts.begin(), parts.end(), [](const auto &p) { return either(p, {"Control", "Alt", "Shift", "Command"}); }) || !unique(parts)) return other;
  if (parts.empty() && isF(key, 13, 20)) return v.s();
  return std::any_of(parts.begin(), parts.end(), [](const auto &p) { return p != "Shift"; }) ? v.s() : other;
}
bool validBits(const Json &v) { return v.kind() == Json::Number && v.num() >= 0 && v.num() <= 15 && v.num() == std::floor(v.num()); }
int bits(const Json &v) { return validBits(v) ? v.i() : 0; }
} // namespace crossing

// ---- cursorlock.js ----
namespace lockkey {
std::string valid(const Json &v, const std::string &other) {
  if (v.is("")) return "";
  if (v.kind() != Json::String || units(v.s()) > 60) return other;
  std::vector<std::string> parts = split(v.s());
  const std::string key = parts.back();
  parts.pop_back();
  if (!isLetterOrDigit(key) && !isF(key, 1, 24) && !either(key, {"Space", "Tab", "Backspace", "Delete", "Enter", "Up", "Down", "Left", "Right", "Scrolllock"})) return other;
  if (!std::all_of(parts.begin(), parts.end(), [](const auto &p) { return either(p, {"Control", "Alt", "Shift", "Super", "Command"}); }) || !unique(parts)) return other;
  if (parts.empty()) return key == "Scrolllock" || isF(key, 13, 24) ? v.s() : other;
  return std::any_of(parts.begin(), parts.end(), [](const auto &p) { return p != "Shift"; }) ? v.s() : other;
}
std::string label(const std::string &keys, const std::string &os) {
  if (keys.empty()) return "None";
  const bool mac = os == "mac";
  std::string o;
  for (const std::string &p : split(keys)) {
    if (!mac && !o.empty()) o += "+";
    o += p == "Scrolllock" ? "Scroll Lock" : p == "Control" ? (mac ? "⌃" : "Ctrl") : p == "Alt" ? (mac ? "⌥" : "Alt") : p == "Shift" ? (mac ? "⇧" : "Shift")
       : p == "Command" ? "⌘" : p == "Super" ? (mac ? "⌘" : os == "win" ? "Win" : "Super") : p;
  }
  return o;
}
} // namespace lockkey

LockKey::Hit LockKey::intercept(const Json &e) {
  const bool down = e["t"].is("k.kd");
  if ((!down && !e["t"].is("k.ku")) || e["code"].kind() != Json::String) return No;
  const std::string &code = e["code"].s();
  if (sided(code, {"Control", "Alt", "Shift", "Meta"})) return mark(held_, code, down), No;
  if (!down) return eaten_.erase(code) ? Used : No;
  if (eaten_.count(code)) return Used; // held down
  const std::string keys = keys_();
  if (keys.empty()) return No;
  std::vector<std::string> parts = split(keys);
  const std::string key = parts.back();
  parts.pop_back();
  const std::string name = code.size() == 4 && code.compare(0, 3, "Key") == 0 && code[3] >= 'A' && code[3] <= 'Z' ? code.substr(3)
    : code.size() == 6 && code.compare(0, 5, "Digit") == 0 && isdigit(uint8_t(code[5])) ? code.substr(5)
    : code == "ScrollLock" ? "Scrolllock" : code == "ArrowUp" ? "Up" : code == "ArrowDown" ? "Down" : code == "ArrowLeft" ? "Left" : code == "ArrowRight" ? "Right" : code;
  const bool same = key == name || (key == "Scrolllock" && name == "F14") || (key == "F14" && name == "Scrolllock"); // one key: a PC's Scroll Lock on a Mac
  if (!same) return No;
  std::set<std::string> want, have;
  for (const std::string &p : parts) want.insert(either(p, {"Command", "Meta", "Cmd"}) ? "Super" : p == "Option" ? "Alt" : p == "Ctrl" ? "Control" : p);
  for (const std::string &h : held_) have.insert(h.compare(0, 4, "Meta") == 0 ? "Super" : h.substr(0, h.size() - (h.back() == 't' && h[h.size() - 2] == 'f' ? 4 : 5)));
  if (want != have) return No;
  eaten_.insert(code);
  return Press;
}

// ---- jumpkeys.js ----
namespace jumps {
Json clean(const Json &v) {
  Json o = kNone;
  std::set<std::string> seen;
  for (const auto &[id, keys] : v.map()) {
    if (o.map().size() >= 16) break;
    if (id.empty() || units(id) > 80 || keys.kind() != Json::String || units(keys.s()) > 60 || seen.count(keys.s())) continue;
    const std::vector<std::string> parts = split(keys.s());
    const auto mod = [](const std::string &p) { return either(p, {"Control", "Ctrl", "Alt", "Option", "Shift", "Command", "Cmd", "Super", "Meta", "CommandOrControl", "CmdOrCtrl"}); };
    if (parts.size() < 2 || parts.size() > 4 || std::any_of(parts.begin(), parts.end(), [](const auto &p) { return p.empty(); })) continue;
    if (mod(parts.back()) || !std::all_of(parts.begin(), parts.end() - 1, mod) || !unique(parts)) continue;
    seen.insert(keys.s()), o.set(id, keys);
  }
  return o;
}
} // namespace jumps

bool JumpKeys::intercept(const Json &e) {
  const Json now = jumps_();
  bool used = false;
  for (const auto &[id, keys] : now.map()) {
    auto &k = keys_[id];
    if (!k.second || k.first != keys.s()) k = {keys.s(), std::make_shared<LockKey>([s = keys.s()] { return s; })};
    const auto key = k.second; // a jump may change them
    const LockKey::Hit hit = key->intercept(e);
    if (hit == LockKey::Press) jump_(id);
    used = used || hit != LockKey::No;
  }
  for (auto x = keys_.begin(); x != keys_.end();) x = now.has(x->first) ? std::next(x) : keys_.erase(x);
  return used;
}

// ---- keylayout.js ----
KeyLayout::KeyLayout(Clock &clock, HelperCalls helper, std::function<bool()> always) : clock_(clock), helper_(std::move(helper)), always_(std::move(always)) {}
KeyLayout::~KeyLayout() { clock_.cancel(timer_); }

void KeyLayout::refresh() {
  const int generation = ++generation_;
  helper_.request("keyLayout", kNone, [this, generation, alive = std::weak_ptr<int>(alive_)](bool ok, const Json &r) {
    if (alive.expired() || !ok || generation != generation_) return; // an older helper: no letters, keys as they are
    set(r["layout"], r["shift"], r["dead"]);
    canType_ = r["type"].yes(), canSelect_ = r["selectInput"].yes();
    letters_.clear();
    for (const uint32_t c : text(js::cut(r["letters"].s(), 4000))) letters_.insert(c);
    im_ = language(r["im"].s()) ? r["im"].s() : "";
  });
}

void KeyLayout::set(const Json &layout, const Json &shift, const Json &dead) {
  dead_ = {}, pending_.reset(), byChar_.clear();
  for (const auto &[key, table] : dead.map()) if (units(key) <= 40 && (table.kind() == Json::Object || table.kind() == Json::Array)) dead_[key] = clean(table, 40);
  map_ = clean(layout, 32), shift_ = clean(shift, 32);
  foreign_ = std::any_of(map_.begin(), map_.end(), [](const auto &x) { return x.first.compare(0, 3, "Key") == 0 && alphabet(x.second); });
  for (const auto &[code, ch] : map_) {
    if (!letter(ch)) continue;
    if (!byChar_.count(ch) || code == "Key" + upper(ch)) byChar_[ch] = code; // two keys for one: the one in its own place
  }
}

Json KeyLayout::tag(Json ev) {
  const bool down = ev["t"].is("k.kd");
  if (ev["code"].kind() != Json::String || (!down && !ev["t"].is("k.ku"))) return ev;
  const std::string code = ev["code"].s();
  if (code.compare(0, 5, "Shift") == 0) mark(shifts_, code, down);
  if (sided(code, {"Control", "Meta", "Alt"})) mark(outMods_, code, down);
  const std::string *ch = map_.find(code);
  if (!ch) return ev;
  if (!im_.empty() && down) ev.set("im", im_);
  if (letter(*ch)) return ev.set("ch", *ch), ev;
  if (down && (alphabet(*ch) || foreign_) && outMods_.empty()) {
    const std::string tx = shifts_.empty() ? *ch : shifted(code);
    if (printable(tx)) ev.set("tx", tx);
  }
  return ev;
}

std::string KeyLayout::shifted(const std::string &code) const {
  if (const std::string *s = shift_.find(code)) return *s;
  const std::string *ch = map_.find(code);
  return ch ? upper(*ch) : "";
}
std::string KeyLayout::here(const std::string &code) const {
  const std::string *ch = map_.find(code);
  return !inShift_.empty() ? shifted(code) : ch ? *ch : "";
}
std::string KeyLayout::typed(const std::string &code) const {
  if (!outMods_.empty()) return "";
  const std::string *ch = map_.find(code);
  const std::string c = !shifts_.empty() ? shifted(code) : ch ? *ch : "";
  return printable(c) && text(c).size() == 1 ? c : "";
}

KeyLayout::Text KeyLayout::press(const std::string &code) {
  const std::string sig = (shifts_.empty() ? "" : "Shift+") + code;
  if (sided(code, {"Shift", "Control", "Meta", "Alt"}) || code == "CapsLock") return {};
  if (!outMods_.empty()) return pending_.reset(), Text{};
  if (pending_) {
    const auto [table, alone] = *pending_;
    pending_.reset();
    if (code == "Space") return {false, alone};
    if (const std::string *t = table.find(sig)) return {false, *t};
    const std::string t = typed(code);
    return {false, t.empty() ? "" : alone + t};
  }
  if (const auto *table = dead_.find(sig)) {
    const std::string *ch = map_.find(code);
    pending_ = {*table, !shifts_.empty() ? shifted(code) : ch ? *ch : ""};
    return {true, ""};
  }
  return {false, typed(code)};
}

std::optional<std::string> KeyLayout::code(bool down, const std::string &code, const Json &ch, const Json &tx, const Json &im) {
  const bool shortcut = sided(code, {"Control", "Meta"});
  if (shortcut) mark(mods_, code, down);
  if (code.compare(0, 5, "Shift") == 0) mark(inShift_, code, down);
  if (!down && (sided(code, {"Shift", "Control", "Meta", "Alt"}) || either(code, {"Fn", "Space", "CapsLock"}))) { // the layout may have changed
    clock_.cancel(timer_);
    timer_ = clock_.after(400, [this] { timer_ = 0, refresh(); });
  }
  if (shortcut) return code;
  const auto had = held_.find(code);
  if (!down) {
    if (had == held_.end()) return code;
    const auto was = std::move(had->second);
    held_.erase(had);
    return was;
  }
  if (mods_.empty() && map_.has(code)) input(im);
  if (had != held_.end()) { // the repeats go to the same key, or are typed again
    if (!had->second) type(tx);
    return had->second;
  }
  if (typeable(tx) && alphabet(tx.s())) {
    const td::Text l = text(lower(tx.s()));
    ours_ = std::all_of(l.begin(), l.end(), [&](uint32_t c) { return letters_.count(c); });
  }
  if (mods_.empty() && typeable(tx) && !(ours_ && !(always_ && always_())) && here(code) != tx.s()) { // our key types something else
    held_[code] = std::nullopt;
    type(tx);
    return {};
  }
  std::string to = code;
  if (!mods_.empty() && letter(ch.s())) if (const auto x = byChar_.find(ch.s()); x != byChar_.end()) to = x->second;
  if (to != code) held_[code] = to;
  return to;
}

void KeyLayout::input(const Json &im) {
  if (!canSelect_) return;
  const std::string lang = language(im.s()) ? im.s() : "";
  if (lang == imHere_) return;
  helper_.send("selectInput", lang.empty() ? Json{{"restore", true}} : Json{{"lang", lang}});
  imHere_ = lang;
}
bool KeyLayout::typeable(const Json &tx) const { return canType_ && tx.kind() == Json::String && printable(tx.s()); }
void KeyLayout::type(const Json &tx) {
  if (typeable(tx)) helper_.send("type", {{"text", tx}});
}

void KeyLayout::reset() {
  ++generation_;
  if (!imHere_.empty()) helper_.send("selectInput", {{"restore", true}});
  imHere_.clear(), mods_.clear(), held_.clear(), shifts_.clear(), inShift_.clear(), outMods_.clear();
  clock_.cancel(timer_), timer_ = 0;
}

// ---- capsync.js ----
CapsSync::CapsSync(Clock &clock, HelperCalls helper, Os os, std::function<void(std::function<void()>)> soon, std::string leds)
  : clock_(clock), helper_(std::move(helper)), os_(os), soon_(std::move(soon)), leds_(std::move(leds)) {}
CapsSync::~CapsSync() = default;

CapsSync::Lock CapsSync::led(const std::string &name) const { // on any keyboard; none: no such light
  std::error_code e;
  Lock on;
  const std::string end = "::" + name;
  for (std::filesystem::directory_iterator x(leds_, e), last; !e && x != last; x.increment(e)) {
    const std::string n = x->path().filename().string();
    if (n.size() < end.size() || n.compare(n.size() - end.size(), end.size(), end) != 0) continue;
    double v = 0;
    std::ifstream(x->path() / "brightness") >> v;
    on = on.value_or(false) || v > 0;
  }
  return on;
}

void CapsSync::driving() { until_ = 0, forwarded_.emplace(); }
void CapsSync::forwardedKey(const std::string &code) {
  if (forwarded_ && (code == "CapsLock" || code == "NumLock")) forwarded_->insert(code);
}
void CapsSync::expect(int ms) { until_ = clock_.now() + ms; }

void CapsSync::taken() {
  forwarded_.reset();
  expect();
  if (own_ || os_ == Mac) return;
  own_ = std::make_shared<Own>();
  get([own = own_](Lock, Lock num) {
    own->known = true, own->num = num;
    if (const auto then = std::move(own->then)) then();
  });
}
void CapsSync::release() {
  until_ = 0;
  const auto own = std::move(own_);
  own_.reset();
  if (!own) return;
  const std::weak_ptr<int> alive = alive_;
  if (own->known) return soon_([this, alive, num = own->num] { if (!alive.expired()) set({}, num); });
  own->then = [this, alive, o = own.get()] { // its own: it's there while this runs
    if (!alive.expired()) set({}, o->num);
  };
}

void CapsSync::get(std::function<void(Lock, Lock)> then) {
  const std::weak_ptr<int> alive = alive_;
  if (os_ == Linux) return soon_([alive, then = std::move(then), on = led("capslock"), num = led("numlock")] { if (!alive.expired()) then(on, num); });
  helper_.request("caps", kNone, [this, alive, then = std::move(then)](bool ok, const Json &r) {
    if (alive.expired()) return;
    ok = ok && js::truthy(r) && !(r["ok"].kind() == Json::Bool && !r["ok"].yes());
    const auto lock = [&](const Json &v) { return ok && v.kind() == Json::Bool ? Lock(v.yes()) : Lock(); };
    then(lock(r["on"]), os_ == Mac ? (ok ? Lock(true) : Lock()) : lock(r["num"]));
  });
}

void CapsSync::set(Lock on, Lock num) {
  if (os_ == Mac) num.reset();
  if (!on && !num) return;
  if (os_ != Linux) {
    Json a = kNone;
    if (on) a.set("set", *on);
    if (num) a.set("num", *num);
    return helper_.request("caps", std::move(a), [](bool, const Json &) {});
  }
  const auto follow = [&](Lock want, const char *light, const char *code) {
    const Lock now = want ? led(light) : Lock();
    if (now && *now != *want) for (const char *t : {"k.kd", "k.ku"}) helper_.send("inject", {{"ev", {{"t", t}, {"code", code}}}});
  };
  follow(on, "capslock", "CapsLock"), follow(num, "numlock", "NumLock");
}

void CapsSync::handOver(std::function<void(Json)> send, bool home) {
  get([send = std::move(send), quiet = home && os_ == Mac](Lock on, Lock num) {
    if (quiet) num.reset();
    if (!on && !num) return;
    Json m{{"t", "kvm.caps"}};
    if (on) m.set("on", *on);
    if (num) m.set("num", *num);
    send(std::move(m));
  });
}

void CapsSync::onPeer(const Json &m) {
  const bool on = m["on"].kind() == Json::Bool, num = m["num"].kind() == Json::Bool;
  if (clock_.now() > until_ || (!on && !num)) return;
  until_ = 0;
  const auto keys = std::move(forwarded_);
  forwarded_.reset();
  set(on && (!keys || keys->count("CapsLock")) ? Lock(m["on"].yes()) : Lock(), num && (!keys || keys->count("NumLock")) ? Lock(m["num"].yes()) : Lock());
}

} // namespace td
