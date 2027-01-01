// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// hands.h: where a click lands, what is let go of, and the keys' names.
#include "../hands.h"
#include <cmath>
#include <cstdio>
#include <vector>
using namespace td;

static int bad = 0;
static void is(const char *what, bool ok) { if (!ok) bad++, printf("FAIL %s\n", what); }

static bool about(double a, double b) { return std::fabs(a - b) < 1e-9; }

int main() {
  std::vector<Hand> got;
  Hands h;
  h.say = [&](const Hand &x) { got.push_back(x); };
  const Hands::Box b{1000, 1000, 1920, 960}; // the picture is 1000x500, 250 down
  h.button(0, true, 500, 500, b), h.key("KeyA", true);
  is("off: nothing is said", got.empty() && !h.key("KeyA", true));
  h.on(true);
  h.move(500, 100, b), h.flush(), h.button(0, true, 500, 100, b);
  is("the black bar isn't the picture", got.empty() && !h.over(500, 100, b) && h.over(500, 400, b));
  h.move(1, 300, b), h.move(250, 375, b), h.button(1, true, 500, 500, b);
  is("the newest place, before the button", got.size() == 2 && got[0].what == Hand::Move && about(got[0].x, 0.25) && about(got[0].y, 0.25) && got[1].what == Hand::Down && got[1].button == 1 && about(got[1].x, 0.5));
  h.move(-50, 2000, b), h.flush();
  is("a drag goes on outside, at the edge", got.size() == 3 && got[2].x == 0 && got[2].y == 1);
  h.button(0, false, 1, 1, b);
  is("no release without a press", got.size() == 3);
  h.key("ShiftLeft", true), h.key("KeyQ", false), h.wheel(0, 100, 500, 500, b);
  is("keys and the wheel", got.size() == 5 && got[3].code == "ShiftLeft" && got[4].what == Hand::Wheel && got[4].y == 100);
  h.focus(false);
  is("all is let go of with the focus", got.size() == 8 && got[5].what == Hand::KeyUp && got[6].what == Hand::Up && got[6].button == 1 && got[6].y == 1 && got[7].what == Hand::Blur && !h.holds());
  h.key("KeyA", true), h.on(false), h.on(true), got.clear(), h.focus(false);
  is("switched off: forgotten", got.size() == 1);
  const auto k = [](int s, bool e, const char *c) { if (keyOfScan(s, e) != c) bad++, printf("FAIL scan %02x%s: %s, not %s\n", s, e ? " E0" : "", keyOfScan(s, e).c_str(), c); };
  k(0x01, false, "Escape"), k(0x02, false, "Digit1"), k(0x0b, false, "Digit0"), k(0x0e, false, "Backspace"), k(0x0f, false, "Tab"), k(0x10, false, "KeyQ"), k(0x19, false, "KeyP"), k(0x1c, false, "Enter"), k(0x1d, false, "ControlLeft");
  k(0x1e, false, "KeyA"), k(0x26, false, "KeyL"), k(0x29, false, "Backquote"), k(0x2a, false, "ShiftLeft"), k(0x2b, false, "Backslash"), k(0x2c, false, "KeyZ"), k(0x32, false, "KeyM"), k(0x35, false, "Slash"), k(0x36, false, "ShiftRight");
  k(0x37, false, "NumpadMultiply"), k(0x38, false, "AltLeft"), k(0x39, false, "Space"), k(0x3a, false, "CapsLock"), k(0x3b, false, "F1"), k(0x44, false, "F10"), k(0x45, false, "Pause"), k(0x46, false, "ScrollLock"), k(0x47, false, "Numpad7");
  k(0x4a, false, "NumpadSubtract"), k(0x4c, false, "Numpad5"), k(0x4e, false, "NumpadAdd"), k(0x4f, false, "Numpad1"), k(0x52, false, "Numpad0"), k(0x53, false, "NumpadDecimal"), k(0x56, false, "IntlBackslash"), k(0x57, false, "F11");
  k(0x58, false, "F12"), k(0x64, false, "F13"), k(0x6e, false, "F23"), k(0x70, false, "KanaMode"), k(0x73, false, "IntlRo"), k(0x76, false, "F24"), k(0x79, false, "Convert"), k(0x7b, false, "NonConvert"), k(0x7d, false, "IntlYen"), k(0x7e, false, "NumpadComma");
  k(0x45, true, "NumLock"), k(0x1c, true, "NumpadEnter"), k(0x38, true, "AltRight"), k(0x48, true, "ArrowUp"), k(0x4b, true, "ArrowLeft"), k(0x4d, true, "ArrowRight"), k(0x50, true, "ArrowDown"), k(0x53, true, "Delete"), k(0x5b, true, "MetaLeft"), k(0x5d, true, "ContextMenu");
  if (!bad) printf("ok   the mouse and keys over a shown screen\n");
  return bad != 0;
}
