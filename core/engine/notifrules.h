// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How another device's notifications show here (Notifications › Showing here), a one-time code in one, its buttons, picture and
// progress, and what stops one going round between devices. shared/{notifrules,otp,notif-guard,notificon}.js and the checks of
// shared/{notifacts,notifpop}.js. settings.notifs: what each means is told in notifrules.js.
#pragma once
#include "js.h"
#include "loop.h"
#include <set>

namespace td::notif {

inline std::string cut(const Json &v, size_t n = 500) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; } // text only
std::string code(const std::string &text); // the one-time code in it: "482913"; "": none

Json clean(const Json &part, const Json &cur); // a change from the page, checked; cur: settings.notifs now
bool inQuiet(const Json &q, int64_t now);      // the quiet hours, in this computer's time
enum class Mode { Show, Quiet, Hide };          // a pop-up and the list; the list only; nothing
Mode mode(const Json &cfg, const Json &m, int64_t now, const std::string &origin = "");
inline bool popup(const Json &cfg) { return cfg["style"].is("twindesk"); }

Json actions(const Json &m);        // up to 3 short titles
void rich(Json &item, const Json &m); // pic, avatar, live {v, max, ind, done}

// A code put on the clipboard by itself: kept out of the clipboard's sync and history, off it again after 2 minutes.
class Codes {
public:
  struct Hooks {
    std::function<void(const std::string &)> write;
    std::function<void(std::function<void(const std::string &)>)> read;
  };
  Codes(Clock &c, Hooks h) : clock_(c), h_(std::move(h)) {}
  ~Codes();
  Codes(const Codes &) = delete;
  Codes &operator=(const Codes &) = delete;
  void copy(const std::string &code);
  bool quiet(const std::string &text); // it's one of those: Clip's hook `quiet`

private:
  Clock &clock_;
  const Hooks h_;
  std::map<std::string, int64_t> until_;
  std::set<int> timers_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// The same text of the same app within 15 seconds: once.
class Guard {
public:
  explicit Guard(Clock &c) : clock_(c) {}
  bool repeat(const char *way, const std::string &app, const Json &title, const Json &body);

private:
  Clock &clock_;
  std::vector<std::pair<std::string, int64_t>> last_; // as they first came
};
bool own(const std::string &app, const Json &name); // TwinDesk's: never sent

// App icons: a small PNG as a data: URL, with an app's first notification of a session only.
class IconsOut {
public:
  Json take(const std::string &session, const std::string &app, const Json &icon); // null: it has it, or there's none

private:
  std::string session_;
  std::set<std::string> sent_;
};
class IconsIn {
public:
  std::string of(const Json &m); // keeps the one that came with it; "": the app has none here

private:
  std::vector<std::pair<std::string, std::string>> by_; // the oldest first
};

} // namespace td::notif
