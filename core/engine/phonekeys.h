// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's keys on a phone that mean more than the key: shared/{phonechat,phonetype,uhidkbd}.js. For the pointer's half
// (phonekvm.h) and the phone's windows (phoneview.h).
#pragma once
#include "phoneinput.h"
#include <map>

namespace td::phonekeys {

const std::string &chatOf(const std::string &pkg); // whatsapp, instagram, telegram, messenger; "": Enter there is Enter
std::string swipeOf(const std::string &code, bool on, const android::KeyState &held); // up, down, left, right, or ""

struct Typed {
  std::string code, text; // a key to press, or text; both empty: nothing
};
// Keys from a window, by what they type here: the phone's own keyboard is a US one (an AZERTY Ctrl+A arrived as Ctrl+Q).
class Type {
public:
  Typed window(const Json &m, const std::string &code); // {down, repeat, key, shift, ctrl, meta, altGr}

private:
  Typed press(const std::string &code, const std::string &as);
  Typed up(const std::string &code);
  std::map<std::string, std::string> down_; // the code pressed for it, "": it was typed as text
};

int usage(const std::string &code); // of a KeyboardEvent.code on HID's keyboard page; 0: none, or a modifier

// A hardware keyboard of ours on the phone, whose own layout then types.
class HidKeyboard {
public:
  bool key(PhoneControl &to, bool on, const std::string &code, bool down); // true: it went that way

private:
  std::string report() const;
  bool made_ = false;
  int mods_ = 0;
  std::vector<int> keys_; // held, oldest first
};

} // namespace td::phonekeys
