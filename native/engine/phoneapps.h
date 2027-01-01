// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's apps in windows here: which user an app is of ("com.pkg@10": a work profile's, a clone's), the size of its display, how
// its window turns with it, and starting it there. shared/{phoneusers,appsize,appturn,appstart}.js.
#pragma once
#include "adb.h"
#include <functional>
#include <optional>
#include <set>

namespace td::phoneapps {

struct Key {
  std::string pkg;
  int user = 0;
};
std::optional<Key> parseKey(const std::string &key);
// `pm list users` with `dumpsys user`: [{id, name, kind, state}]
Json parseUsers(const std::string &list, const std::string &dump);
// `cmd package query-activities --brief`: each package's first, "pkg/.Main"
std::vector<std::string> parseActivities(const std::string &out);
Json cleanProfiles(const Json &list); // phone.apps' profiles
// An app by its key among the phone's: {id, name, base, icon, user, kind}, or as `apps` has it; null: not there. t: a kind's name in the page's language.
Json find(const Json &apps, const Json &users, const Json &profiles, const std::string &key, const std::function<std::string(const std::string &)> &t);

// An app's display for a window's picture of w × h: a phone-like shape.
std::pair<int, int> size(double w, double h);

// Its window turns when the app turns its display round.
class Shape {
public:
  struct Box {
    int x = 0, y = 0, w = 0, h = 0;
  };
  explicit Shape(std::pair<double, double> stage) : stage_(stage) {} // the picture's area in the window
  // The picture has another size. The window's new inside, when it turns. window: none when it's closed, full screen or maximised.
  std::optional<Box> sized(double w, double h, bool rotates, const std::optional<Box> &window);
  std::pair<int, int> resized(const Json &m); // the window's: {w, h, cw, ch}; the display's new size

private:
  std::pair<double, double> stage_;
  std::optional<bool> land_; // as the display was made
  bool turned_ = false;
};

// scrcpy's own line about the display it made.
std::optional<int> displayId(const std::string &line);

struct Start {
  std::string app, maker;
  std::optional<int> display;
  std::function<void(const std::string &app)> scrcpy; // Scrcpy::startApp
  std::function<void(const std::string &line, int ms, Adb::Done)> shell; // none: no adb
  std::function<void(int ms, std::function<void()>)> wait; // none: its lock screen isn't looked at
  std::function<bool()> live;
  std::function<void(const std::string &key)> fail;
  std::function<void()> done; // over, however it went; not when it's still asked on
};
void start(Start s);

} // namespace td::phoneapps
