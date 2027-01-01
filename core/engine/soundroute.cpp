// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "soundroute.h"
#include "js.h"
#include "letters.h"

namespace td {

namespace soundroute {

namespace {

constexpr size_t kMaxOuts = 8, kMaxList = 16, kMaxRoutes = 32;

double round(double v) { return std::floor(v + 0.5); } // Math.round
double orNone(double v) { return std::isnan(v) ? 0 : v; } // Number(v) || 0
double within(double v, double most) { return std::max(0.0, std::min(most, v)); }

double parsed(std::string s) { // Number(text), of decimal ones
  const auto space = [](char c) { return c == ' ' || (c >= '\t' && c <= '\r'); };
  while (!s.empty() && space(s.back())) s.pop_back();
  size_t k = 0;
  while (k < s.size() && space(s[k])) k++;
  s = s.substr(k);
  if (s.empty()) return 0;
  const bool minus = s[0] == '-';
  if (minus || s[0] == '+') s = s.substr(1);
  const double sign = minus ? -1 : 1;
  if (s == "Infinity") return sign * INFINITY;
  // As JSON writes it: no 05, .5 or 5.
  if (s.empty() || (s[0] != '.' && !isdigit(uint8_t(s[0]))) || s == ".") return NAN;
  if (s[0] == '.' && (s.size() < 2 || !isdigit(uint8_t(s[1])))) return NAN;
  while (s.size() > 1 && s[0] == '0' && isdigit(uint8_t(s[1]))) s = s.substr(1);
  if (s[0] == '.') s = "0" + s;
  if (const size_t dot = s.find('.'); dot != std::string::npos && (dot + 1 == s.size() || !isdigit(uint8_t(s[dot + 1])))) s.erase(dot, 1);
  Json v;
  return Json::parse(s, v) && v.kind() == Json::Number ? sign * v.num() : NAN;
}

std::string str(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
double vol(const Json &o, const char *k) { return round(within(orNone(number(o, k)), 1) * 100) / 100; }

// Each side names a headset its own way ("Headphones (WH-1000XM5) (Bluetooth)" here, "WH-1000XM5" on the phone): the same words
// but for the general ones.
std::string words(const std::string &name) {
  static const char *const general[] = {"headphones", "headphone", "headset", "speaker", "speakers", "default", "bluetooth", "stereo", "hands", "free", "handsfree", "ag", "audio", "a2dp", "le"};
  std::string out, word;
  const auto end = [&] {
    if (!word.empty() && std::none_of(std::begin(general), std::end(general), [&](const char *g) { return word == g; })) out += (out.empty() ? "" : " ") + word;
    word.clear();
  };
  for (size_t k = 0; k < name.size();) {
    const uint8_t c = uint8_t(name[k]);
    const size_t len = std::min<size_t>(c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4, name.size() - k);
    uint32_t u = len == 1 ? c : c & (0xffu >> (len + 1));
    for (size_t n = 1; n < len; n++) u = u << 6 | (uint8_t(name[k + n]) & 63u);
    k += len;
    bool letter = u >= '0' && u <= '9';
    for (const auto &r : letters::kLetters) letter = letter || (u >= r.from && u <= r.to);
    if (!letter) {
      end();
      continue;
    }
    for (const auto &r : letters::kLower) if (u >= r.from && u <= r.to && (u - r.from) % r.step == 0) {
      u = uint32_t(int32_t(u) + r.by);
      break;
    }
    if (u < 0x80) word += char(u);
    else if (u < 0x800) word += char(0xc0 | u >> 6), word += char(0x80 | (u & 63));
    else if (u < 0x10000) word += char(0xe0 | u >> 12), word += char(0x80 | (u >> 6 & 63)), word += char(0x80 | (u & 63));
    else word += char(0xf0 | u >> 18), word += char(0x80 | (u >> 12 & 63)), word += char(0x80 | (u >> 6 & 63)), word += char(0x80 | (u & 63));
  }
  end();
  return out;
}

enum Kind { Unknown, Bt, Wired };
Kind kind(const Json &o) { // a phone says it by its id, android:<type>:…; Chromium by the name, on Windows and the Mac
  const std::string &id = o["id"].s();
  if (id.compare(0, 8, "android:") == 0) {
    size_t k = 8;
    while (k < id.size() && isdigit(uint8_t(id[k]))) k++;
    if (k > 8 && k < id.size() && id[k] == ':') return id.substr(8, k - 8) == "8" ? Bt : Wired;
  }
  std::string n = o["name"].s();
  while (!n.empty() && isspace(uint8_t(n.back()))) n.pop_back();
  static const std::string end = "(bluetooth)";
  if (n.size() < end.size()) return Unknown;
  n = n.substr(n.size() - end.size());
  for (char &c : n) c = char(tolower(uint8_t(c)));
  return n == end ? Bt : Unknown;
}

} // namespace

double number(const Json &m, const char *k) {
  if (!m.has(k)) return NAN;
  const Json &v = m[k];
  if (v.kind() == Json::Number || v.kind() == Json::Bool) return v.num();
  return v.kind() == Json::Null ? 0 : parsed(js::str(v));
}

Json normOuts(const Json &v) {
  if (v.kind() != Json::Array) return Json();
  std::vector<std::string> seen;
  Json out = Json::List{};
  for (const Json &o : v.list()) {
    if (o.kind() != Json::Object && o.kind() != Json::Array) continue;
    const std::string id = str(o["id"], 200);
    if (std::find(seen.begin(), seen.end(), id) != seen.end()) continue;
    seen.push_back(id);
    const double delay = within(round(orNone(number(o, "delay"))), 1000);
    Json x{{"id", id}, {"vol", vol(o, "vol")}};
    if (delay > 0) x.set("delay", delay);
    out.push(x);
    if (out.list().size() >= kMaxOuts) break;
  }
  return out;
}

Json normList(const Json &v) {
  Json out = Json::List{};
  for (const Json &o : v.list()) {
    if (o["id"].kind() != Json::String) continue;
    const std::string name = str(o["name"], 120);
    Json x{{"id", str(o["id"], 200)}, {"name", name.empty() ? "Speaker" : name}};
    if (js::truthy(o["def"])) x.set("def", true);
    out.push(x);
    if (out.list().size() >= kMaxList) break;
  }
  return out;
}

Json normRoutes(const Json &v) {
  Json out(std::initializer_list<std::pair<std::string, Json>>{});
  size_t n = 0;
  for (const auto &x : v.map()) {
    if (n++ >= kMaxRoutes) break;
    Json outs = normOuts(x.second);
    if (!x.first.empty() && js::length(x.first) <= 200 && outs.kind() == Json::Array) out.set(x.first, outs);
  }
  return out;
}

double normSync(const Json &m, const char *k) {
  const double n = number(m, k);
  return std::isfinite(n) ? within(round(n), 1000) : 0;
}

int normBuffer(const Json &v) { return v.is(100) ? 100 : v.is(250) ? 250 : 0; }

// At least one side knows it is Bluetooth. Wired headphones and speakers have the same name on many computers
// ("Headphones (Realtek(R) Audio)"), so they never count.
bool sameHeadset(const Json &a, const Json &b) {
  const Kind ka = kind(a), kb = kind(b);
  const std::string w = words(a["name"].s());
  return ka != Wired && kb != Wired && (ka == Bt || kb == Bt) && js::length(w) >= 3 && w == words(b["name"].s());
}

} // namespace soundroute

using namespace soundroute;

namespace {
const Json &byDef(const Json &list) { // list.find((o) => o.def), or null
  static const Json none;
  for (const Json &o : list.list()) if (o["def"]) return o;
  return none;
}
} // namespace

Json SoundRoutes::route() {
  const std::string id = on_.peerId();
  const Json &r = on_.cfg()["routes"][id];
  return !id.empty() && r.kind() == Json::Array ? r : Json();
}

Json SoundRoutes::playing() {
  if (const Json r = route(); r.kind() == Json::Array) return r;
  const Json &list = speakers(), &def = byDef(list).kind() != Json::Null ? byDef(list) : list.at(0);
  if (def.kind() == Json::Null) return Json::List{};
  return Json::List{Json{{"id", def["id"]}, {"vol", soundroute::round(orNone(number(on_.cfg(), "volume")) * 100) / 100}}};
}

void SoundRoutes::push() {
  Json m{{"t", "route"}, {"outs", route()}, {"sync", sync_}, {"buffer", normBuffer(on_.cfg()["buffer"])}};
  if (on_.cfg().has("volume")) m.set("volume", on_.cfg()["volume"]);
  on_.toWin(m);
}

void SoundRoutes::onRoute(const Json &m) {
  if (m.has("sync")) sync_ = normSync(m, "sync");
  if (m["clear"].yes() && clear()) return; // System default again (an older receiver takes the outs below instead)
  if (const Json outs = normOuts(m["outs"]); outs.kind() == Json::Array && setLocal(outs)) return; // kept, played and said
  push();
  tell(true);
}

bool SoundRoutes::setLocal(const Json &outs) {
  const std::string id = on_.peerId();
  const Json n = normOuts(outs);
  if (id.empty() || n.kind() != Json::Array) return false;
  Json r = normRoutes(on_.cfg()["routes"]);
  r.set(id, n);
  on_.cfg().set("routes", r);
  on_.save();
  push();
  tell(true);
  on_.change();
  return true;
}

bool SoundRoutes::clear() {
  const std::string id = on_.peerId();
  if (id.empty()) return false;
  Json r = normRoutes(on_.cfg()["routes"]);
  r.erase(id);
  on_.cfg().set("routes", r);
  on_.save();
  push();
  tell(true);
  on_.change();
  return true;
}

void SoundRoutes::onOuts(const Json &m) {
  remote_ = Json{{"outs", normList(m["outs"])}, {"route", normOuts(m["route"])}, {"lat", within(soundroute::round(orNone(number(m, "lat"))), 5000)}, {"custom", m["custom"].yes()}, {"choose", m["custom"].kind() == Json::Bool}};
  on_.change();
  said();
}

void SoundRoutes::onWin(const Json &info) {
  if (info.kind() != Json::Object) return;
  const Json was = local_;
  local_ = Json{{"outs", normList(info["outs"])}, {"lat", std::max(0.0, soundroute::round(orNone(number(info, "lat"))))}};
  const bool changed = was["outs"].text() != local_["outs"].text();
  if (changed || std::fabs(was["lat"].num() - local_["lat"].num()) >= 3) {
    tell(changed);
    on_.change();
  }
  if (changed) said();
}

void SoundRoutes::setOwn(const Json &list) {
  const Json next = normList(list);
  if (next.text() == own_.text()) return;
  own_ = next;
  tell();
  on_.change();
}

// Each side decides for its own sound, by the speakers its sound program sees now. Not when it's muted here meanwhile, nor
// when someone picked the receiver's speakers: then the copy is what they want.
bool SoundRoutes::duplicateSend() {
  if (remote_.kind() == Json::Null || remote_["custom"] || js::truthy(on_.cfg()["muteLocal"])) return false;
  const Json &def = byDef(local_["outs"]), &outs = remote_["outs"], &route = remote_["route"];
  if (def.kind() == Json::Null) return false;
  if (route.kind() != Json::Array) return byDef(outs).kind() != Json::Null && sameHeadset(def, byDef(outs));
  return !route.list().empty() && std::all_of(route.list().begin(), route.list().end(), [&](const Json &x) {
    for (const Json &o : outs.list()) if (o["id"].s() == x["id"].s()) return sameHeadset(def, o);
    return false;
  });
}

void SoundRoutes::said() { // to the sound class only when that changed
  const bool now = duplicateSend();
  if (now == shared_) return;
  shared_ = now;
  on_.shared();
}

// Whenever connected, so its mixer lists them all before its sound plays here (said again when they change).
void SoundRoutes::tell(bool force) {
  const Json &list = speakers();
  if (list.list().empty()) return;
  const Json m{{"t", "audio.outs"}, {"outs", list}, {"route", playing()}, {"lat", on_.receiving() ? local_["lat"] : Json(0)}, {"custom", route().kind() == Json::Array}};
  const std::string key = m.text();
  if (!force && key == told_) return;
  told_ = key;
  on_.send(m);
}

bool SoundRoutes::setRemote(const Json &outs) {
  const Json n = normOuts(outs);
  if (n.kind() != Json::Array) return false;
  if (remote_.kind() == Json::Object) remote_.set("route", n); // shown at once; the receiver confirms
  on_.send(Json{{"t", "audio.route"}, {"outs", n}});
  on_.change();
  return true;
}

// An older receiver ignores clear and takes its default speaker as the route (the same sound, only pinned to that speaker).
bool SoundRoutes::clearRemote() {
  const Json &list = remote_["outs"], def = byDef(list).kind() != Json::Null ? byDef(list) : list.at(0);
  const Json outs = def.kind() == Json::Null ? Json(Json::List{}) : Json(Json::List{Json{{"id", def["id"]}, {"vol", 1}}});
  if (remote_.kind() == Json::Object) remote_.set("custom", false), remote_.set("route", outs);
  Json m{{"t", "audio.route"}, {"clear", true}};
  if (def.kind() != Json::Null) m.set("outs", outs);
  on_.send(m);
  on_.change();
  return true;
}

void SoundRoutes::sayingSync(bool on) { on_.send(Json{{"t", "audio.route"}, {"sync", on ? kSyncMs : 0}}); }

void SoundRoutes::reset() {
  remote_ = Json();
  sync_ = 0;
  shared_ = false;
  local_ = none();
  told_.clear();
}

void SoundRoutes::hello() {
  told_.clear();
  tell(true);
}

void SoundRoutes::view(Json &into) {
  into.set("remote", remote_);
  into.set("local", Json{{"outs", speakers()}, {"lat", local_["lat"]}, {"route", playing()}, {"custom", route().kind() == Json::Array}});
}

} // namespace td
