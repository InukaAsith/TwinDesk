// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Phones on a USB cable in TwinDesk without Node.js: an Android phone's whole session through it (wired.h) and an iPhone's (iosnet.h), the relay
// their pictures and sound take (turn.h, a thread of its own), and with several devices each phone's screen on any of the computers, through the
// one that has it (iosmesh.h, androidrelay.h, phonerelay.h). What startPhone in {linux,windows}/main.js and mesh/main.js puts together.
#pragma once
#include "androidrelay.h"
#include "appandroid.h"
#include "iosmesh.h"
#include "iosnet.h"
#include "turn.h"
#include "usbadb.h"
#include "wired.h"

namespace td {

class Fetch;

class AppCable {
public:
  struct Hooks {
    std::string id;
    std::function<std::string()> name;
    std::function<IosNet::Ports()> ports; // the session's server and the files engine
    std::function<std::vector<Wired::Phone>()> phones;
    std::function<bool()> paired; // is there a phone at all. Missing: the cable is always looked at
    std::function<void(const void *session, const Json &ice)> give;
    std::function<void()> change;
    std::function<void(const std::string &)> log;
    std::function<std::shared_ptr<void>(UsbAdb &)> watch; // the Mac: a helper that says when one is plugged in or out (appmachelper.h)
    std::string folder; // our own data
    // Several devices. No `send`: one at a time.
    std::function<bool(const std::string &to, const Json &)> send;
    std::function<std::vector<AppPeer>()> peers;
    std::function<std::optional<AppPeer>(const std::string &id)> peer;
    std::function<std::string(const std::string &id)> nameOf; // a paired one's, "": unknown
    std::function<std::vector<AndroidRelay::Phone>()> androids;
    std::function<std::shared_ptr<SharedShow>(const std::string &udid)> borrow;
    Json links; // settings.iosLinks
    std::function<void(const Json &)> save;
  };
  AppCable(Loop &loop, Net *net, std::shared_ptr<AppAndroid::Shared> shared, Hooks h);
  ~AppCable();
  AppCable(const AppCable &) = delete;
  AppCable &operator=(const AppCable &) = delete;

  void look(); // our name, our ports or the phones may be others now
  Json iceFor(const Wired::Phone &p) { return wired_->iceFor(p); }
  bool knows(const Json &nonce) const { return wired_->knows(nonce); }
  void present(UsbAdb::Done done) { usb_.present(std::move(done)); } // a phone with USB debugging is on the cable
  std::string serialOf(const std::string &id) const { return wired_->serialOf(id); }
  std::string cableSerial(const std::string &id) const { return wired_->cableSerial(id); }
  bool toCable(const std::string &id) { return wired_->toCable(id); }
  bool connect(const std::string &id) { return wired_->connect(id); }
  std::vector<std::string> known() const { return wired_->known(); } // the phones that are on one here, connected or not
  std::vector<std::string> iphones() const; // the serials our app answers on

  void welcome(const std::string &id);
  void closed(const std::string &id);
  void removed(const std::string &id); // paired no more
  bool message(const Json &m, const AppPeer &from); // true: it was for this
  bool request(const HttpServer::AskedPtr &a); // a screen on its way. false: not one of ours
  Json cableFor(const std::string &phone) const; // whose cable or computer a phone is on
  void usbScreen(const std::string &udid);
  std::shared_ptr<PhoneShow> relay(const Json &r, PhoneViews::ShowHooks h, ShowTo to); // {host, id, os}
  Json screens() const; // the page's iosScreens

private:
  Loop &loop_;
  const std::shared_ptr<AppAndroid::Shared> shared_;
  const Hooks h_;
  std::unique_ptr<TurnThread> turn_; // from the first phone on a cable on
  UsbAdb usb_;
  std::shared_ptr<void> watched_;
  PhoneHop hop_;
  std::unique_ptr<Wired> wired_;
  std::unique_ptr<IosNetThread> net_;
  std::string name_;
  IosNet::Ports ports_;
  // Several devices.
  RelayMesh mesh_;
  RelayNet ways_;
  NativeScreens screens_; // those that come from the others
  std::map<int, std::unique_ptr<Fetch>> fetches_;
  int fetched_ = 0;
  std::unique_ptr<InOrder> disk_; // Apple's image: hundreds of kilobytes hashed, kept apart
  std::unique_ptr<IosMesh> ios_;
  std::unique_ptr<AndroidRelay> android_;
  std::unique_ptr<ScreenHost> host_; // it goes before those two
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
