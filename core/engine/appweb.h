// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web in TwinDesk without Node.js (linux/web.js, windows/web.js, main.js's part on the Mac): WebHost (webhost.h) with this computer's
// pieces: its screen, sound and players, the virtual camera, the Remote page, the Deck, notifications and AirPlay's receiver. Its connections are on
// Net's thread, its files on Disk's, pictures and sound in programs of their own. Not yet: this computer's apps there,
// and a screen of its own on Windows and the Mac.
#pragma once
#include "appairplay.h"
#include "appcam.h"
#include "appremote.h"
#include "deck.h"
#include "flick.h"
#include "webhost.h"

namespace td {

class DevLocal;

class AppWeb {
public:
  struct Hooks {
    std::function<Json()> self;           // {id, name, os, version}
    std::function<std::string()> folder;  // for received files
    std::function<void(std::function<void(const std::string *)>)> readClip;
    std::function<void(const std::string &)> writeClip;
    std::function<void(const std::string &file)> picture; // its bytes, onto the clipboard
    std::function<void(const std::vector<std::string> &)> paste; // files that came: for the Paste Files shortcut
    std::function<void(bool)> wantNotifs;
    std::function<int()> window;          // ours, for a dialog
    std::function<Decks *()> decks;       // null: the Deck is off
    AppAirplay::T t;                      // in the person's language
    std::function<std::vector<ScreenDisplay>()> displays;
    std::function<void(std::function<void(std::string label, std::string error)>)> sound; // this computer's, counted
    std::function<void()> soundOff;
    std::function<void(bool)> mute;       // while its sound plays elsewhere
    std::function<void(const std::string &cmd, const Json &args)> input; // as the crossing presses it
    std::function<void(const Json &m, const ScreenDisplay &on, const std::string &os)> viewer; // the Mac: takes that input itself; m is null when the device went
    std::function<bool()> home;
    std::function<AppCam *()> cam;
    std::optional<WebHost::Extend> extend;
    std::optional<WebHost::Share> share;  // the shared folder
    std::function<Flick *()> flick;       // null: it's off
    std::function<Json(const std::string &ip, const std::string &name)> tailIce;
    std::function<Json(const std::string &host)> smb; // for a phone's Files app
    std::string tdscreen, tdsound;
    DevLocal *local = nullptr;
    AppRemote *remote = nullptr;
    Disk *disk = nullptr;
    Net *net = nullptr;
  };
  AppWeb(AppPart part, Hooks h);
  ~AppWeb();
  AppWeb(const AppWeb &) = delete;
  AppWeb &operator=(const AppWeb &) = delete;

  void start(); // when it's on
  void notif(const Json &n) { hub().notif(n); }
  WebHub &hub() { return host_->hub(); }
  void camera(const Json &m) { host_->receiver().camera(m); } // {vcam, rotate, mirror}
  bool noted(const Json &m); // the shell's {e: note, id, what}: one of these was clicked
  Json view() { return host_->view(); }
  bool call(const std::string &name, const Json &a) { return host_->act(name, a); }
  bool waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer);
  void stop();

private:
  const Json &cfg() const { return p_.settings()["web"]; }
  Json audio() const;
  void remote(); // the Remote page's way there
  void say(const std::string &title, const std::string &body, const std::string &show);
  void dialog(Json ask, std::function<void(const WebHost::Paths &)> then);

  const AppPart p_;
  const Hooks h_;
  std::unique_ptr<AppAirplay> air_;
  std::unique_ptr<WebHost> host_;
  std::unique_ptr<Deck> deck_; // of the web device that's on the Deck page
  std::map<int, std::string> notes_; // a click shows this file
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
