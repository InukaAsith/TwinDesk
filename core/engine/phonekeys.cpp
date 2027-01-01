// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonekeys.h"

namespace td::phonekeys {

const std::string &chatOf(const std::string &pkg) {
  static const std::string none;
  static const std::map<std::string, std::string> chats{{"com.whatsapp", "whatsapp"}, {"com.whatsapp.w4b", "whatsapp"}, {"com.instagram.android", "instagram"}, {"com.instagram.lite", "instagram"},
      {"org.telegram.messenger", "telegram"}, {"org.telegram.messenger.web", "telegram"}, {"org.telegram.plus", "telegram"}, {"com.facebook.orca", "messenger"}, {"com.facebook.mlite", "messenger"}};
  std::string app = pkg;
  for (char &c : app) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  const auto at = chats.find(app);
  return at == chats.end() ? none : at->second;
}

std::string swipeOf(const std::string &code, bool on, const android::KeyState &held) {
  static const std::map<std::string, std::string> arrows{{"ArrowUp", "up"}, {"ArrowDown", "down"}, {"ArrowLeft", "left"}, {"ArrowRight", "right"}};
  const auto at = arrows.find(code);
  if (!on || at == arrows.end()) return "";
  for (const auto &k : held.held()) if (android::meta(k)) return "";
  return at->second;
}

// What a place types on US QWERTY, alone and with Shift.
static char us(const std::string &code, bool shift) {
  static const std::map<std::string, const char *> l{{"Backquote", "`~"}, {"Digit1", "1!"}, {"Digit2", "2@"}, {"Digit3", "3#"}, {"Digit4", "4$"}, {"Digit5", "5%"}, {"Digit6", "6^"}, {"Digit7", "7&"},
      {"Digit8", "8*"}, {"Digit9", "9("}, {"Digit0", "0)"}, {"Minus", "-_"}, {"Equal", "=+"}, {"BracketLeft", "[{"}, {"BracketRight", "]}"}, {"Backslash", "\\|"}, {"Semicolon", ";:"}, {"Quote", "'\""},
      {"Comma", ",<"}, {"Period", ".>"}, {"Slash", "/?"}, {"Space", "  "}};
  const auto at = l.find(code);
  return at == l.end() ? 0 : at->second[shift];
}

Typed Type::up(const std::string &code) {
  const auto at = down_.find(code);
  if (at == down_.end()) return {code, ""};
  Typed t{at->second, ""};
  return down_.erase(at), t;
}

Typed Type::press(const std::string &code, const std::string &as) {
  return {down_.emplace(code, as).first->second, ""}; // a repeat: the key it pressed
}

Typed Type::window(const Json &m, const std::string &code) {
  if (!m["down"]) return up(code);
  if (!m["repeat"]) down_.erase(code); // a new press: its release was lost (the window lost focus)
  const std::string &key = m["key"].s();
  if (key == "Dead") return down_[code] = "", Typed(); // the accent of é, ê…: the letter it makes comes next as text
  const size_t letters = size_t(std::count_if(key.begin(), key.end(), [](char c) { return (uint8_t(c) & 0xc0) != 0x80; }));
  if (letters != 1 || !code.compare(0, 6, "Numpad")) return press(code, code); // Enter, F1, the arrows, the numpad
  const char c = key[0], up = char(c & ~32);
  if (key.size() == 1 && up >= 'A' && up <= 'Z') return press(code, std::string("Key") + up);
  if ((m["ctrl"] || m["meta"]) && !m["altGr"]) return press(code, code); // a shortcut on what isn't a letter: by place
  if (key.size() == 1 && us(code, bool(m["shift"])) == c) return press(code, code); // types the same there
  return down_[code] = "", Typed{"", key};
}

std::string HidKeyboard::report() const {
  std::string r(8, 0);
  r[0] = char(mods_);
  const size_t n = keys_.size(), from = n > 6 ? n - 6 : 0;
  for (size_t k = from; k < n; k++) r[2 + k - from] = char(keys_[k]);
  return r;
}

int usage(const std::string &code) {
  static const std::map<std::string, int> usages = [] {
    std::map<std::string, int> m{
        {"Enter", 0x28}, {"Escape", 0x29}, {"Backspace", 0x2a}, {"Tab", 0x2b}, {"Space", 0x2c}, {"Minus", 0x2d}, {"Equal", 0x2e},
        {"BracketLeft", 0x2f}, {"BracketRight", 0x30}, {"Backslash", 0x31}, {"Semicolon", 0x33}, {"Quote", 0x34}, {"Backquote", 0x35},
        {"Comma", 0x36}, {"Period", 0x37}, {"Slash", 0x38}, {"CapsLock", 0x39}, {"PrintScreen", 0x46}, {"ScrollLock", 0x47}, {"Pause", 0x48},
        {"Insert", 0x49}, {"Home", 0x4a}, {"PageUp", 0x4b}, {"Delete", 0x4c}, {"End", 0x4d}, {"PageDown", 0x4e},
        {"ArrowRight", 0x4f}, {"ArrowLeft", 0x50}, {"ArrowDown", 0x51}, {"ArrowUp", 0x52}, {"NumLock", 0x53},
        {"NumpadDivide", 0x54}, {"NumpadMultiply", 0x55}, {"NumpadSubtract", 0x56}, {"NumpadAdd", 0x57}, {"NumpadEnter", 0x58},
        {"NumpadDecimal", 0x63}, {"IntlBackslash", 0x64}, {"ContextMenu", 0x65}, {"NumpadEqual", 0x67},
        {"AudioVolumeMute", 0x7f}, {"AudioVolumeUp", 0x80}, {"AudioVolumeDown", 0x81}, {"NumpadComma", 0x85},
        {"IntlRo", 0x87}, {"KanaMode", 0x88}, {"IntlYen", 0x89}, {"Convert", 0x8a}, {"NonConvert", 0x8b}, {"Lang1", 0x90}, {"Lang2", 0x91},
        {"Digit0", 0x27}, {"Numpad0", 0x62}};
    for (int i = 0; i < 26; i++) m[std::string("Key") + char('A' + i)] = 0x04 + i;
    for (int i = 1; i <= 9; i++) m["Digit" + std::to_string(i)] = 0x1e + i - 1, m["Numpad" + std::to_string(i)] = 0x59 + i - 1;
    for (int i = 1; i <= 24; i++) m["F" + std::to_string(i)] = i <= 12 ? 0x3a + i - 1 : 0x68 + i - 13;
    return m;
  }();
  const auto at = usages.find(code);
  return at == usages.end() ? 0 : at->second;
}

bool HidKeyboard::key(PhoneControl &to, bool on, const std::string &code, bool down) {
  static const std::map<std::string, int> mods{{"ControlLeft", 1}, {"ShiftLeft", 2}, {"AltLeft", 4}, {"MetaLeft", 8}, {"ControlRight", 16}, {"ShiftRight", 32}, {"AltRight", 64}, {"MetaRight", 128}};
  static const std::string descriptor("\x05\x01\x09\x06\xa1\x01"                                                                         // Generic Desktop, Keyboard, Application
                                      "\x05\x07\x19\xe0\x29\xe7\x15\x00\x25\x01\x75\x01\x95\x08\x81\x02"                                  // 8 modifier bits
                                      "\x75\x08\x95\x01\x81\x01"                                                                          // a byte that means nothing
                                      "\x05\x08\x19\x01\x29\x05\x75\x01\x95\x05\x91\x02\x75\x03\x95\x01\x91\x01"                          // 5 lights
                                      "\x05\x07\x15\x00\x26\xff\x00\x19\x00\x2a\xff\x00\x75\x08\x95\x06\x81\x00\xc0", 65); // 6 keys
  if (!on) {
    if (made_ && (mods_ || !keys_.empty())) mods_ = 0, keys_.clear(), to.uhidInput(1, report()); // the setting went off
    return false;
  }
  const auto mod = mods.find(code);
  const int its = usage(code);
  if (mod == mods.end() && !its) return false; // a key such a keyboard doesn't have
  if (!std::exchange(made_, true)) to.uhidCreate(1, 0, 0, "TwinDesk keyboard", descriptor);
  const std::string before = report();
  if (mod != mods.end()) mods_ = down ? mods_ | mod->second : mods_ & ~mod->second;
  else {
    const auto at = std::find(keys_.begin(), keys_.end(), its);
    if (down && at == keys_.end()) keys_.push_back(its);
    if (!down && at != keys_.end()) keys_.erase(at);
  }
  if (report() != before) to.uhidInput(1, report()); // a repeat: Android repeats it itself
  return true;
}

} // namespace td::phonekeys
