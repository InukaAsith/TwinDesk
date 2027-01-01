// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What comes to TwinDesk from outside its window: the file managers' menus (filemenu.h) and the copy of TwinDesk they start, links,
// Share by QR code's window (shared/qrshare-host.js), and what a phone sends on to another computer (shared/files-relay.js).
#pragma once
#include "apppart.h"
#include "disk.h"
#include "drop.h"
#include "filemenu.h"
#include "http.h"
#include "qrshare.h"
#include "program.h"
#include "receive.h"
#include <mutex>

namespace td {

class AppHand {
public:
  struct Hooks {
    std::function<std::string(const std::string &, const Json &vars)> t;
    std::function<void(const char *kind, const Json &text, const Json &sub)> popup;
    std::function<std::string()> me;       // this computer's name
    std::function<std::string()> received; // where files that come go
    std::function<void(const std::string &dir, int64_t until)> redirect; // … or there for a while; "": not any more
    std::function<FileSender &(const std::string &id)> sending;
    std::function<std::string(const std::string &id)> name; // a device's; "": it isn't known, or there's none
    std::function<bool(const std::string &id)> connected;   // "": the one that's selected
    std::function<Json()> addresses;                        // our own
    std::function<void(const std::string &tab)> open;       // TwinDesk's window, there
    std::function<void(const char *channel, const Json &)> page; // to it, once it's there
    std::function<int()> window;                            // its id; 0: closed
    std::function<void(const std::string &)> share;         // the Share <folder> with… sheet
    std::function<bool(const Json &argv)> link, command;    // twindesk:…; a plugin's command
    std::function<void(const std::string &id)> macApp;      // --mac-app=
    std::function<bool(const std::string &pkg)> phoneApp;   // --phone-app=; false: the phone isn't ready
    std::function<void()> nearPhone;                        // one that's near may come
    std::function<void(const Json &)> phone;                // to the active one
    std::function<bool()> phoneOn;                          // an Android phone is
    std::vector<std::string> launcher;                      // what starts us
    bool several = false;
    int build = 0; // Windows'
  };
  AppHand(AppPart part, Hooks h);
  ~AppHand();
  AppHand(const AppHand &) = delete;
  AppHand &operator=(const AppHand &) = delete;

  bool started(const Json &argv); // what we were started with; false: nothing of ours
  void second(const Json &argv);  // … and what a copy was, that's gone already
  void welcome(const std::string &id);
  void phoneSaid(const Json &m); // cam.capture
  void state(const filemenu::Peers &computers, const filemenu::Peers &all); // with every push; written only when they're others
  void qr(const std::vector<std::string> &paths) { queue(paths); } // Finder's Share by QR code
  void menu();     // settings.app.menu changed
  void language();

  bool call(const std::string &name); // importCancel
  bool waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer); // qrShare
  Json importTo() const;

  // Several devices: a phone's batch for another one of them. "": it's taken here.
  std::string relayDir(const std::string &from, const std::string &to, const std::string &batch, bool phone);
  bool relayed(const Receive::Ended &e); // true: it was one

private:
  struct Late {
    std::vector<std::string> paths;
    std::string to;
    int64_t until;
  };
  struct Qr;
  bool take(const Json &argv, bool first);
  void send(const std::vector<std::string> &paths, const std::string &to);
  void phoneLink(const Json &l);
  void import(const std::string &dir);
  void capture(const std::string &dir);
  void openApp(const std::string &pkg);
  void queue(const std::vector<std::string> &paths);
  void qrOpen(std::vector<std::string> paths, std::function<void(const Json &)> then);
  void qrWindow();
  void ask(const Json &r, const std::function<void(const Json &)> &answer);
  void share(Json o, std::function<void(const Json &)> then);
  void onQr(std::function<Json(QrShare &)> what, std::function<void(const Json &)> then); // there, and back here
  Json name(const std::string &to) const;

  const AppPart p_;
  const Hooks h_;
  Disk disk_;
#ifdef __linux__
  std::unique_ptr<filemenu::Linux> files_;
#else
  std::unique_ptr<filemenu::Windows> files_;
  std::vector<std::unique_ptr<Program>> programs_;
#endif
  std::vector<Late> late_;
  std::string into_, why_; // what comes from the phone goes there
  int64_t until_ = 0;
  std::string app_;
  int64_t appUntil_ = 0;
  int appTimer_ = 0, queueTimer_ = 0;
  std::vector<std::string> queued_;
  std::vector<int> timers_;
  std::unique_ptr<Net> net_; // Share by QR code's, from the first use
  std::unique_ptr<Qr> qr_;
  std::unique_ptr<Pages::Page> window_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
