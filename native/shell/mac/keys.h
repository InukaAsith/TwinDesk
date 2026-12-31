// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's key numbers by the names pages have for them (KeyboardEvent.code), and those that stand for no letter by
// KeyboardEvent.key. As Chromium's tables.
#pragma once
#include <string>
#include <unordered_map>

namespace td {

struct Key {
  const char *code, *key; // key: null when it writes something
};
inline const std::unordered_map<int, Key> &macKeys() {
  static const std::unordered_map<int, Key> all{
      {0, {"KeyA", nullptr}}, {1, {"KeyS", nullptr}}, {2, {"KeyD", nullptr}}, {3, {"KeyF", nullptr}}, {4, {"KeyH", nullptr}}, {5, {"KeyG", nullptr}}, {6, {"KeyZ", nullptr}},
      {7, {"KeyX", nullptr}}, {8, {"KeyC", nullptr}}, {9, {"KeyV", nullptr}}, {10, {"IntlBackslash", nullptr}}, {11, {"KeyB", nullptr}}, {12, {"KeyQ", nullptr}}, {13, {"KeyW", nullptr}},
      {14, {"KeyE", nullptr}}, {15, {"KeyR", nullptr}}, {16, {"KeyY", nullptr}}, {17, {"KeyT", nullptr}}, {18, {"Digit1", nullptr}}, {19, {"Digit2", nullptr}}, {20, {"Digit3", nullptr}},
      {21, {"Digit4", nullptr}}, {22, {"Digit6", nullptr}}, {23, {"Digit5", nullptr}}, {24, {"Equal", nullptr}}, {25, {"Digit9", nullptr}}, {26, {"Digit7", nullptr}}, {27, {"Minus", nullptr}},
      {28, {"Digit8", nullptr}}, {29, {"Digit0", nullptr}}, {30, {"BracketRight", nullptr}}, {31, {"KeyO", nullptr}}, {32, {"KeyU", nullptr}}, {33, {"BracketLeft", nullptr}}, {34, {"KeyI", nullptr}},
      {35, {"KeyP", nullptr}}, {36, {"Enter", "Enter"}}, {37, {"KeyL", nullptr}}, {38, {"KeyJ", nullptr}}, {39, {"Quote", nullptr}}, {40, {"KeyK", nullptr}}, {41, {"Semicolon", nullptr}},
      {42, {"Backslash", nullptr}}, {43, {"Comma", nullptr}}, {44, {"Slash", nullptr}}, {45, {"KeyN", nullptr}}, {46, {"KeyM", nullptr}}, {47, {"Period", nullptr}}, {48, {"Tab", "Tab"}},
      {49, {"Space", " "}}, {50, {"Backquote", nullptr}}, {51, {"Backspace", "Backspace"}}, {53, {"Escape", "Escape"}}, {54, {"MetaRight", "Meta"}}, {55, {"MetaLeft", "Meta"}},
      {56, {"ShiftLeft", "Shift"}}, {57, {"CapsLock", "CapsLock"}}, {58, {"AltLeft", "Alt"}}, {59, {"ControlLeft", "Control"}}, {60, {"ShiftRight", "Shift"}}, {61, {"AltRight", "Alt"}},
      {62, {"ControlRight", "Control"}}, {63, {"Fn", "Fn"}}, {64, {"F17", "F17"}}, {65, {"NumpadDecimal", nullptr}}, {67, {"NumpadMultiply", nullptr}}, {69, {"NumpadAdd", nullptr}},
      {71, {"NumLock", "NumLock"}}, {72, {"AudioVolumeUp", "AudioVolumeUp"}}, {73, {"AudioVolumeDown", "AudioVolumeDown"}}, {74, {"AudioVolumeMute", "AudioVolumeMute"}},
      {75, {"NumpadDivide", nullptr}}, {76, {"NumpadEnter", "Enter"}}, {78, {"NumpadSubtract", nullptr}}, {79, {"F18", "F18"}}, {80, {"F19", "F19"}}, {81, {"NumpadEqual", nullptr}},
      {82, {"Numpad0", nullptr}}, {83, {"Numpad1", nullptr}}, {84, {"Numpad2", nullptr}}, {85, {"Numpad3", nullptr}}, {86, {"Numpad4", nullptr}}, {87, {"Numpad5", nullptr}},
      {88, {"Numpad6", nullptr}}, {89, {"Numpad7", nullptr}}, {90, {"F20", "F20"}}, {91, {"Numpad8", nullptr}}, {92, {"Numpad9", nullptr}}, {93, {"IntlYen", nullptr}}, {94, {"IntlRo", nullptr}},
      {95, {"NumpadComma", nullptr}}, {96, {"F5", "F5"}}, {97, {"F6", "F6"}}, {98, {"F7", "F7"}}, {99, {"F3", "F3"}}, {100, {"F8", "F8"}}, {101, {"F9", "F9"}}, {102, {"Lang2", "Eisu"}},
      {103, {"F11", "F11"}}, {104, {"Lang1", "KanjiMode"}}, {105, {"F13", "F13"}}, {106, {"F16", "F16"}}, {107, {"F14", "F14"}}, {109, {"F10", "F10"}}, {110, {"ContextMenu", "ContextMenu"}},
      {111, {"F12", "F12"}}, {113, {"F15", "F15"}}, {114, {"Insert", "Insert"}}, {115, {"Home", "Home"}}, {116, {"PageUp", "PageUp"}}, {117, {"Delete", "Delete"}}, {118, {"F4", "F4"}},
      {119, {"End", "End"}}, {120, {"F2", "F2"}}, {121, {"PageDown", "PageDown"}}, {122, {"F1", "F1"}}, {123, {"ArrowLeft", "ArrowLeft"}}, {124, {"ArrowRight", "ArrowRight"}},
      {125, {"ArrowDown", "ArrowDown"}}, {126, {"ArrowUp", "ArrowUp"}}};
  return all;
}

} // namespace td
