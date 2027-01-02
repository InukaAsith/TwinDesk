// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What of the system goes with TwinDesk without Node.js itself, as {linux,windows}/main.js have it: its tray icon and the one for what plays on the
// phone (mediatray.js), starting at login, the firewall, Linux's rights to the mouse and keyboard, and which of these Setup asks for.
#pragma once
#include "apppart.h"
#include "firewall.h"
#include "tray.h"
#include "words.h"
#ifdef __linux__
#include "inputaccess_linux.h"
#endif
#ifndef _WIN32
#include "startlogin.h"
#endif

namespace td {

class AppSystem {
public:
  struct Hooks {
    std::string self, name; // what starts us, and what we're called
    Json args;              // what it's started with
    std::string bin;        // Linux: where our helpers are
    int tcp = 0, udp = 0;
    bool several = false;
    std::function<Json(const char *file)> read; // a file of ours
    std::function<void(const char *file, const Json &)> write;
    std::function<std::string(const std::string &name)> picture; // one of our assets, as a PNG
    std::function<Json(Json facts)> facts;  // tray.h model(): what's in it but the state, the settings and the words
    std::function<void(const Json &what)> act; // a click
    std::function<void(const std::string &a)> media;
    std::function<void()> helpers; // the helpers start again: their rights changed
  };
  AppSystem(AppPart part, Hooks h);
  ~AppSystem() { *alive_ = false; }

  void start();
  void looked(); // the window opens: Task Manager can turn the start at login off
  void show(const Json &state); // the icons, by the state the page gets
  bool event(const Json &m);    // e: tray, or the Mac's menu: its menu bar
  void title(const std::string &text) { if (tray_) p_.window.send("tray.title", Json{{"id", tray_}, {"text", text}, {"mono", true}}); } // the Mac: beside the icon
  void themed();                // light or dark changed
  void state(Json &o) const;    // its part of it; helper: why it can't run, or ""
  bool call(const std::string &name, const Json &a);
  const Words &words() const { return words_; }

  // Linux: for the helper's own start. Any thread, each with its own.
  static std::function<std::vector<std::string>()> command(const std::string &helper);
  static std::function<std::string()> canRun(const std::string &helper);

private:
  Json trayIcon();
  void icon();
  void bar(const Json &menu);
  void playing(const Json &view);
  void login(bool on);
#ifdef __APPLE__
  void oldLogin();
#endif
  void note(std::string text, bool again);
  std::string image(const std::string &file) { return h_.picture(file); }
  template <class F> auto mine(F f) { return [alive = alive_, f = std::move(f)](const auto &...a) { if (*alive) f(a...); }; }

  const AppPart p_;
  const Hooks h_;
  const Words words_;
  std::unique_ptr<Firewall> firewall_;
#ifdef __linux__
  startlogin::Linux login_;
  mutable std::unique_ptr<InputAccess> input_;
#elif defined(__APPLE__)
  startlogin::Mac login_;
#endif
  tray::Shown shown_, mediaShown_, barShown_;
  int tray_ = 0, media_ = 0;
  bool connected_ = false, light_ = false, startup_ = false;
  std::string menu_, bar_, tip_, icon_, mediaMenu_, inputNote_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
