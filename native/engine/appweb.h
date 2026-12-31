// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web in TwinDesk without Node.js (shared/web/webwire.js): starts and stops the hub (webhub.h) with settings.web.on, gives it this
// computer's pieces, and does what the TwinDesk Web pages ask (web*). Its connections are on Net's thread, its files on Disk's, the Remote
// page's touchpad on AppRemote's. Not yet: this computer's screen and sound there, a device's camera, microphone and screen here, apps, plugins'
// pages, media keys, the shared folder and AirPlay.
#pragma once
#include "appremote.h"
#include "deck.h"
#include "webhub.h"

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
  void notif(const Json &n) { hub_->notif(n); }
  WebHub &hub() { return *hub_; }
  bool noted(const Json &m); // the shell's {e: note, id, what}: one of these was clicked
  Json view();
  bool call(const std::string &name, const Json &a);
  bool waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer);
  void stop();

private:
  const Json &cfg() const { return p_.settings()["web"]; }
  void set(const Json &a);
  void apply() { cfg()["on"].yes() ? hub_->start() : hub_->stop(); }
  bool has(const std::string &id) const;
  void changed();
  void say(const std::string &title, const std::string &body, std::string show = {});
  void received(const std::string &path, const Json &dev);
  void send(const Json &a);
  void dialog(const char *kind, const std::string &at, const char *button, Json props, std::function<void(const Json &)> then);

  const AppPart p_;
  const Hooks h_;
  std::unique_ptr<WebHub> hub_;
  std::unique_ptr<Deck> deck_; // of the web device that's on the Deck page
  std::map<int, std::string> notes_; // a click shows this file
  int64_t pushed_ = 0;
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
