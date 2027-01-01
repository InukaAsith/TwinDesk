// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What Linux needs before an iPhone offers its messages and contacts over Bluetooth ("Show Message Notifications", "Sync Contacts"):
// linux/iphonebt.js. The steps are Tether's (MIT, THIRD_PARTY_NOTICES), its commands as they are. Only when asked (iPhone › Set up), with
// one password prompt; Remove takes it back. Nothing runs of it in between.
#pragma once
#include "json.h"
#include <functional>
#include <string>
#include <vector>

namespace td {

namespace iphonebt {
struct Needs {
  std::string adapter; // hci0; "": none
  std::vector<std::string> need; // experimental: BlueZ's bearer API; class: a hands-free's; ertm
};
Needs missing(const Json &objects, bool ertmOff);
std::string script(const std::vector<std::string> &need, const std::string &adapter, bool systemd); // "": no such adapter
} // namespace iphonebt

class IphoneBt {
public:
  using Answer = std::function<void(const Json &)>;
  struct Ran {
    int code = 0; // anything but 0: it failed
    std::string out, err;
  };
  struct Hooks { // all answer later or at once, never after this is gone
    std::function<void(const std::vector<std::string> &command, int ms, std::function<void(const Ran &)>)> run;
    std::function<void(int ms, std::function<void()>)> after;
    std::function<bool(const std::string &)> exists;
    std::function<std::string(const std::string &)> read;
  };
  explicit IphoneBt(Hooks h) : h_(std::move(h)) {}
  void act(const Json &op, Answer then); // check | install | remove -> {adapter, need, installed, error?}

private:
  void check(Answer then);
  void failed(const std::string &why, Answer then);
  void root(const std::string &text, Answer then, std::function<void()> ok);
  void settle(int left, Answer then);
  const Hooks h_;
};

} // namespace td
