// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "presets.h"
#include "js.h"
#include <algorithm>

namespace td {
namespace {

using Texts = std::vector<std::string>;
const Texts kModKeys{"ControlLeft", "ControlRight", "MetaLeft", "MetaRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight"};
const Texts kMods{"Control", "Alt", "Shift", "Meta"};
const Texts kCatalog{"ime", "shot", "apps", "desk", "copy", "paste", "undo", "search", "prev", "play", "next", "mute", "quieter", "louder", "lock", "none"};

bool in(const Texts &l, const std::string &s) { return std::find(l.begin(), l.end(), s) != l.end(); }
bool isMod(const std::string &code) { return in(kModKeys, code); }
bool isTap(const std::string &code) { return isMod(code) || code == "Fn"; }
bool starts(const std::string &s, const char *with) { return s.rfind(with, 0) == 0; }
bool big(char c) { return c >= 'A' && c <= 'Z'; }
bool digit(char c) { return c >= '0' && c <= '9'; }

const Texts &codes() {
  static const Texts all = [] {
    Texts o = kModKeys;
    for (const char *c : {"Fn", "CapsLock", "ContextMenu", "Escape", "Tab", "Space", "Backspace", "Delete", "Enter", "Home", "End", "Insert", "PageUp", "PageDown", "ArrowUp", "ArrowDown",
                          "ArrowLeft", "ArrowRight", "PrintScreen", "ScrollLock", "Pause", "Minus", "Equal", "BracketLeft", "BracketRight", "Backslash", "Semicolon", "Quote", "Backquote", "Comma", "Period", "Slash"}) o.push_back(c);
    for (int k = 1; k <= 20; k++) o.push_back("F" + std::to_string(k));
    for (char c = 'A'; c <= 'Z'; c++) o.push_back(std::string(1, c));
    for (char c = '0'; c <= '9'; c++) o.push_back(std::string(1, c));
    return o;
  }();
  return all;
}

Texts split(const std::string &s) { // by +
  Texts o{""};
  for (const char c : s) {
    if (c == '+') o.push_back("");
    else o.back() += c;
  }
  return o;
}
std::string join(const Texts &l) {
  std::string o;
  for (const std::string &x : l) o += (&x == &l.front() ? "" : "+") + x;
  return o;
}
std::string shortCode(const std::string &c) { // KeyA: A, Digit1: 1
  if (c.size() == 4 && starts(c, "Key") && big(c[3])) return c.substr(3);
  if (c.size() == 6 && starts(c, "Digit") && digit(c[5])) return c.substr(5);
  return c;
}
std::string domCode(const std::string &k) { return k.size() != 1 ? k : big(k[0]) ? "Key" + k : digit(k[0]) ? "Digit" + k : k; }
std::string kind(const std::string &k) { // without its side
  for (const char *side : {"Left", "Right"}) {
    const size_t n = strlen(side);
    if (k.size() >= n && k.compare(k.size() - n, n, side) == 0) return k.substr(0, k.size() - n);
  }
  return k;
}
bool sameKind(const Texts &l, const std::string &k) {
  return std::any_of(l.begin(), l.end(), [&](const std::string &c) { return kind(c) == kind(k); });
}

bool validKey(const std::string &v, bool output = false) {
  if (v.size() > 56) return false;
  Texts parts = split(v), order;
  const std::string key = parts.back();
  if (in(kMods, key)) {
    if (output || parts.size() < 2) return false;
  } else {
    if (!in(codes(), key) || (parts.size() > 1 && isMod(key))) return false;
    parts.pop_back();
  }
  for (const std::string &m : kMods) if (in(parts, m)) order.push_back(m);
  return parts == order;
}
bool validRule(const Json &pair) {
  if (pair.kind() != Json::Array || pair.list().size() != 2) return false;
  const Json &src = pair.at(0), &dst = pair.at(1);
  return src.kind() == Json::String && validKey(src.s()) && dst.kind() == Json::String && (in(kCatalog, dst.s()) || (starts(dst.s(), "key:") && validKey(dst.s().substr(4), true)));
}
bool legalName(const std::string &s) {
  if (s.empty() || js::length(s) > 20) return false;
  static const char *spaces[] = {" ", "\u00a0", "\u1680", "\u2000", "\u2001", "\u2002", "\u2003", "\u2004", "\u2005", "\u2006", "\u2007", "\u2008", "\u2009", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000", "\ufeff"};
  for (const char *x : spaces) { // name.trim()
    const size_t n = strlen(x);
    if (s.size() >= n && (s.compare(0, n, x) == 0 || s.compare(s.size() - n, n, x) == 0)) return false;
  }
  for (const char *x : {"\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2067", "\u2068", "\u2069"}) if (s.find(x) != std::string::npos) return false; // turn the text around
  return std::none_of(s.begin(), s.end(), [](char c) { return uint8_t(c) < 0x20 || c == 0x7f; });
}
bool legalId(const std::string &s) {
  return !s.empty() && s.size() <= 40 && s != "base" && std::all_of(s.begin(), s.end(), [](char c) { return (c >= 'a' && c <= 'z') || digit(c) || c == '-'; });
}

std::string lookup(const Json &profile, const std::string &k) { // empty: no rule
  for (const Json &r : profile["rules"].list()) if (r.at(0).is(k)) return r.at(1).s();
  return "";
}
bool supports(PresetInput::Os os, const std::string &dst) {
  return os != PresetInput::Linux || !(dst == "key:Fn" || (dst.size() > 3 && dst.compare(dst.size() - 3, 3, "+Fn") == 0));
}
std::string action(PresetInput::Os os, const std::string &a) {
  const bool mac = os == PresetInput::Mac, win = os == PresetInput::Win;
  const std::string cmd = mac ? "Meta" : "Control";
  if (a == "ime") return mac ? "" : win ? "Fn" : "Meta+Space";
  if (a == "shot") return mac ? "Shift+Meta+4" : win ? "Shift+Meta+S" : "PrintScreen";
  if (a == "apps") return mac ? "Meta+Tab" : "Alt+Tab";
  if (a == "desk") return mac ? "Meta+F3" : "Meta+D";
  if (a == "copy") return cmd + "+C";
  if (a == "paste") return cmd + "+V";
  if (a == "undo") return cmd + "+Z";
  if (a == "search") return mac ? "Meta+Space" : win ? "Meta+S" : "Meta";
  if (a == "prev") return "MediaTrackPrevious";
  if (a == "play") return "MediaPlayPause";
  if (a == "next") return "MediaTrackNext";
  if (a == "mute") return "AudioVolumeMute";
  if (a == "quieter") return "AudioVolumeDown";
  if (a == "louder") return "AudioVolumeUp";
  if (a == "lock") return mac ? "Control+Meta+Q" : "Meta+L";
  return "";
}

} // namespace

Json modmap::clean(const Json &v, bool keepIdentity) {
  Json keys{std::initializer_list<std::pair<std::string, Json>>{}};
  for (const std::string &from : kModKeys) {
    const Json &to = v["keys"][from];
    if (to.kind() == Json::String && isMod(to.s()) && (keepIdentity || to.s() != from)) keys.set(from, to);
  }
  return Json{{"on", v["on"].yes()}, {"keys", std::move(keys)}};
}

Json presets::clean(const Json &v) {
  if (v["profiles"].kind() != Json::Array) return Json();
  Json profiles = Json::List{};
  size_t n = 0;
  bool active = false;
  for (const Json &p : v["profiles"].list()) {
    if (n++ >= 64) break;
    const Json &id = p["id"], &name = p["name"], &icon = p["icon"], &rules = p["rules"];
    if (id.kind() != Json::String || !legalId(id.s()) || name.kind() != Json::String || !legalName(name.s())) continue;
    if (std::any_of(profiles.list().begin(), profiles.list().end(), [&](const Json &q) { return q["id"].is(id.s()) || q["name"].is(name.s()); })) continue;
    if (icon.kind() != Json::Number || icon.num() != std::floor(icon.num()) || icon.num() < 0 || icon.num() > 7) continue;
    const auto &l = rules.list();
    if (rules.kind() != Json::Array || l.size() > 256 || !std::all_of(l.begin(), l.end(), validRule)) continue;
    Texts from;
    for (const Json &r : l) from.push_back(r.at(0).s());
    std::sort(from.begin(), from.end());
    if (std::adjacent_find(from.begin(), from.end()) != from.end()) continue;
    active = active || v["active"].is(id.s());
    profiles.push(Json{{"id", id}, {"name", name}, {"icon", icon}, {"mods", p["mods"].yes()}, {"explicitIME", p["explicitIME"].yes()}, {"rules", rules}});
  }
  return Json{{"active", active ? v["active"] : Json("base")}, {"profiles", std::move(profiles)}};
}

std::string otherPlatformKey(const std::string &c) {
  return c == "ControlLeft" ? "MetaLeft" : c == "ControlRight" ? "MetaRight" : c == "MetaLeft" ? "ControlLeft" : c == "MetaRight" ? "ControlRight" : c;
}

void PresetInput::reset(bool keepRecorder) {
  held_.clear();
  tap_.reset();
  if (!keepRecorder) recorded(nullptr);
}
void PresetInput::record(Record done) { recorded(std::move(done)); }
void PresetInput::recorded(Record next, const std::string &key, const Texts &physical) {
  const Record old = std::exchange(recording_, std::move(next));
  recorder_++;
  tap_.reset();
  if (old) old(key, physical);
}

bool PresetInput::owns(const std::string &output) const {
  return std::any_of(held_.begin(), held_.end(), [&](const Held &h) { return h.output == output; });
}
std::string PresetInput::chord() const {
  Texts o;
  for (const std::string &m : kMods) if (std::any_of(held_.begin(), held_.end(), [&](const Held &h) { return h.code == m + "Left" || h.code == m + "Right"; })) o.push_back(m);
  return join(o);
}
Texts PresetInput::modifiers() const {
  Texts o;
  for (const Held &h : held_) if (isMod(h.code)) o.push_back(h.code);
  return o;
}

std::optional<PresetInput::Key> PresetInput::key(bool down, const std::string &code, const Json &settings, bool swap, bool phone) {
  if (code.empty() || code.size() > 32 || !big(code[0]) || !std::all_of(code.begin(), code.end(), [](char c) { return big(c) || digit(c) || (c >= 'a' && c <= 'z'); })) return {};
  const auto had = std::find_if(held_.begin(), held_.end(), [&](const Held &h) { return h.code == code; });
  if (had != held_.end()) {
    const Held was = *had;
    if (down) return was.output.empty() || was.alias ? std::nullopt : std::optional<Key>(was);
    held_.erase(had);
    if (tap_ && held_.empty()) {
      const Tap tap = *std::exchange(tap_, std::nullopt);
      if (tap.record) {
        if (recording_ && recorder_ == tap.record) recorded(nullptr, tap.key, tap.physical);
      } else if (!tap.dst.empty()) fire(tap.dst, was.output); // the last modifier is down in the helper until our caller lets it go
    }
    if (was.output.empty() || owns(was.output)) return {};
    return was;
  }

  const Json none, &set = phone ? none : settings["presets"];
  const Json *profile = nullptr;
  if (!set["active"].is("base")) for (const Json &p : set["profiles"].list()) if (!profile && p["id"].kind() == Json::String && set["active"].is(p["id"].s())) profile = &p;
  const auto normal = [&] {
    const Json &map = settings["modMap"];
    if (!profile && map["on"].yes() && map["keys"].has(code)) return map["keys"][code].s();
    return swap ? otherPlatformKey(code) : code;
  };
  if (!down) return Key{normal()}; // pressed before the handoff
  const std::string src = shortCode(code), with = chord(), all = with.empty() ? src : with + "+" + src;
  const bool first = held_.empty(), ime = profile && (*profile)["explicitIME"].yes();
  held_.push_back({});
  const size_t at = held_.size() - 1; // nothing below lets go of a key
  held_[at].code = code, held_[at].managed = ime;
  const bool recorder = !phone && recording_;
  const std::string tapKey = isMod(code) ? chord() : src;
  if (isTap(code) && (first || (tap_ && isMod(code) && tap_->key != "Fn"))) {
    Tap t;
    t.key = isMod(code) && tapKey.find('+') == std::string::npos ? code : tapKey;
    if (recorder) t.record = recorder_, t.physical = modifiers();
    tap_ = std::move(t);
  } else tap_.reset();

  if (recorder) {
    if (code == "Escape") recorded(nullptr);
    else if (!isTap(code) && validKey(all)) recorded(nullptr, all, modifiers());
    return {};
  }
  std::string dst;
  if (profile) {
    bool shortcut = false;
    if (isMod(code)) {
      if ((*profile)["mods"].yes()) dst = lookup(*profile, src);
      if (tap_ && tapKey.find('+') != std::string::npos) {
        const std::string binding = lookup(*profile, tapKey);
        if (!binding.empty() && supports(os_, binding)) {
          tap_->dst = binding;
          for (Held &h : held_) h.managed = true;
        }
      }
    } else {
      // Exact shortcuts win. A key that's another key, or off, is that with modifiers too; one that does something isn't.
      if (!with.empty()) dst = lookup(*profile, all), shortcut = !dst.empty();
      if (dst.empty()) {
        dst = lookup(*profile, src);
        const bool physical = dst == "none" || (starts(dst, "key:") && dst.find('+') == std::string::npos);
        if (!with.empty() && !physical) dst.clear();
      }
      if (dst.empty() && code == "Fn" && ime) return {};
    }
    if (!supports(os_, dst)) dst.clear();
    if (!dst.empty() && (!starts(dst, "key:") || dst.find('+') != std::string::npos || shortcut)) {
      if (isTap(code) && tap_) {
        if (tapKey.find('+') == std::string::npos) tap_->dst = dst;
      } else if (!isMod(code)) fire(dst);
      return {};
    }
  }
  Held &h = held_[at];
  if (dst == "key:Fn") h.managed = false;
  h.mapped = !dst.empty();
  const std::string output = dst.empty() ? normal() : domCode(dst.substr(4));
  h.alias = owns(output);
  h.output = output;
  return h.alias ? std::nullopt : std::optional<Key>(h);
}

// A shortcut is a tap, not a key that stays down: only the modifiers too many are let go of, and put back in order, so
// Ctrl+Shift+V -> Cmd+V never carries Shift.
void PresetInput::fire(const std::string &dst, const std::string &last) {
  if (dst == "none") return;
  if (os_ == Mac && (dst == "desk" || dst == "lock")) return send_(Json{{"t", dst == "desk" ? "showDesktop" : "lockScreen"}});
  if (os_ == Mac && (dst == "ime" || dst == "key:Fn")) return send_(Json{{"t", "nextInputSource"}}), refresh_();
  const std::string match = starts(dst, "key:") ? dst.substr(4) : action(os_, dst);
  if (match.empty()) return;
  Texts keys, held, extra, press;
  for (const std::string &k : split(match)) keys.push_back(in(kMods, k) ? k + "Left" : domCode(k));
  for (const Held &h : held_) if (isMod(h.output) && !in(held, h.output)) held.push_back(h.output);
  if (isMod(last) && !in(held, last)) held.push_back(last);
  for (const std::string &k : held) if (!sameKind(keys, k)) extra.push_back(k);
  for (const std::string &k : keys) if (!isMod(k) && owns(k)) return; // the driver holds it already
  for (const std::string &k : keys) if (!sameKind(held, k)) press.push_back(k);
  const auto emit = [&](const char *t, const std::string &code) {
    Json m{{"t", t}, {"code", code}};
    if (os_ == Mac) m.set("preset", true);
    send_(m);
  };
  for (const std::string &k : extra) emit("k.ku", k);
  for (const std::string &k : press) emit("k.kd", k);
  for (auto k = press.rbegin(); k != press.rend(); ++k) emit("k.ku", *k);
  for (const std::string &k : extra) emit("k.kd", k);
  if (dst == "ime") refresh_();
}

} // namespace td
