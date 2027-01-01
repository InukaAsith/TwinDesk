// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone with no app on it, over Bluetooth, in TwinDesk without Node.js: its notifications, calls, texts, contacts, what it plays and
// its battery (ancs.h, ancspeople.h, ancscall.h), and the TwinDesk app on it when that's there too.
#pragma once
#include "ancscall.h"
#include "ancspeople.h"
#include "appcallwin.h"
#include "iphonebt.h"
#include <thread>

namespace td {

class AppIphone {
public:
  struct Hooks {
    std::string name;                                 // this computer's
    std::function<void(const Json &, const std::string &from)> notif;
    std::function<std::string()> address;             // of one linked to our own Bluetooth, "": none
    std::function<Json()> nigh;                       // [{id, name, linked}]
    std::function<std::vector<AncsApp::Paired>()> paired;
    std::function<void(const std::string &)> openUrl;
  };
  AppIphone(AppPart part, AppCallWin &window, std::string &no, Hooks h); // no: appcallaudio.h's
  ~AppIphone();
  AppIphone(const AppIphone &) = delete;
  AppIphone &operator=(const AppIphone &) = delete;

  void welcome(const AppPeer &c); // a session
  void closed(const std::string &id);
  bool message(const Json &m, const std::string &id); // true: it was its app's

  void nigh(); // one came or went
  void settings();
  bool call(const std::string &name, const Json &a); // false: not one of these
  bool waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer);
  bool media(const Json &app, const std::string &a) { return ancs_->mediaButton(app, a); } // the media card's button, when it's its
  Json view() const { return ancs_->view(h_.nigh()); }
  Json plays(const Json &app) const { return ancs_->phoneMedia(app); } // app: what the TwinDesk app there says
  bool ringing() const { return js(calls_->call()) || js(calls_->ended()); } // it has the call window
  std::string linked() const { return ancs_->linked() ? ancs_->addr() : ""; }

private:
  static bool js(const Json &v) { return v.kind() == Json::Object; }
  const Json &own() const { return p_.settings()["ancs"]; }
  void keep(const char *key, const Json &v);
  std::string address() const;
  const AppPart p_;
  AppCallWin &window_;
  std::string &no_;
  const Hooks h_;
  Json s_; // settings.ancs: the pieces hold on to it
  std::unique_ptr<Ancs> ancs_;
  std::unique_ptr<AncsBook> book_;
  std::unique_ptr<AncsText> text_;
  std::unique_ptr<AncsCalls> calls_;
  std::unique_ptr<AncsApp> app_;
  std::thread reads_; // a book of contacts: thousands of cards take a moment
  void tell(const std::string &id, const Json &m) { p_.to ? void(p_.to(id, m)) : p_.tell(m); }
  std::unique_ptr<IphoneBt> bluetooth_; // Linux: made when first asked for
  std::map<std::string, AncsApp::Peer> peers_; // the iPhones in a session
  int session_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
