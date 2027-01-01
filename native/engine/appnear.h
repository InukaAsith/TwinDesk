// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A device that isn't on this network, in TwinDesk without Node.js: its session goes through Bluetooth (ble.h), and onto a Wi-Fi
// network one of the two hosts when files or a screen need it (netlink.h). When Bluetooth runs, as main.js setupNet, applyBle and
// applyNet have it on Linux and on Windows.
#pragma once
#include "apppart.h"
#include "ble.h"
#include "discovery.h"
#include "fastlink.h"
#include "link.h"
#include "meshserver.h"
#include "netlink.h"
#include "program.h"
#include "server.h"
#ifdef __APPLE__
#include "appmac.h"
#include "appmacble.h"
#elif defined _WIN32
#include "wifiwin.h"
#else
#include "wifi.h"
#endif
#include <atomic>

namespace td {

class AppNear {
public:
  struct Hooks {
    std::string id, name, fp;
    bool several = false;
    std::function<bool()> shown;                              // our window is
    std::function<void(const Json &)> send;                   // to the session, at once
    std::function<void(const Json &text)> popup;
    std::function<void()> bluetoothOff, wifiDown; // before either ends: a phone that goes with it wasn't carried away
    std::function<bool()> watching, sharing;                  // a screen of the other device's, ours
    std::function<bool()> apps;           // a window of another computer's app is open; may be missing
    std::function<bool()> folders;        // a network folder is, or is on its way
    std::function<void()> policy, stopSharing;
    std::function<void(bool)> inputOver;                      // the mouse and keys go through Bluetooth beside the network
    std::function<bool()> cable;                              // the phone is asked onto its USB cable here instead. false: it's on none
    std::function<std::string(const std::string &)> seal, unseal; // the hotspot's password, as Electron wrote it
  };
  // The connections it goes with, one device's (server.h, link.h) or several (meshserver.h, links.h).
  struct Ends {
    std::function<int()> port;
    std::map<int, int64_t> *blePorts = nullptr;
    std::function<bool()> hosting; // a device that came to us is in session
    std::function<void(std::shared_ptr<Link::Ble>)> useBle;
    std::function<void(decltype(Link::Options::route))> useRoute;
    std::function<void()> bleAgain;
  };
  AppNear(AppPart part, Ends ends, Hooks h);
  ~AppNear();
  AppNear(const AppNear &) = delete;
  AppNear &operator=(const AppNear &) = delete;

  void found(Discovery &d); // those near are in its list
  void refresh();           // phones answer again too
  // The session.
  void welcome();
  bool resting() const { return off_; } // no Bluetooth: the session is on the same Wi-Fi
  const NetLink &net() const { return *net_; }
  void closed();
  void transport();
  void message(const Json &m) {
    if (m["t"].is("file.offer")) offered(m);
    if (!fast_->message(m)) net_->onMessage(m);
  }
  void offered(const Json &m) { fast_->offered(m["size"].num()); } // either way: many bytes get a direct link (fastlink.h)
  bool hold(const Json &m); // true: it waits for Wi-Fi, and goes later
  void active() { net_->touch("files"), fast_->bytes(); }
  SockPtr route(const SockPtr &a, const SockPtr &b, const Json &m);
  MeshSockPtr route(const MeshSockPtr &a, const MeshSockPtr &b, const Json &m);
  void screens(); // one may have been opened, or shared: Bluetooth can't carry it
  // then: once it's on Wi-Fi, now if it isn't on Bluetooth. A popup, and `failed`, if it can't be.
  void wifi(const std::string &why, std::function<void()> then, std::function<void()> failed = {});

  void settings(); // net's changed
  bool call(const std::string &name, const Json &a); // false: not one of these
  Json view() const; // over the settings
  // An iPhone linked over Bluetooth: its address for Apple's own link (ancs.h), "": none.
  std::string iphone() const;
  Json linkedPhones() const { return host_->list(); } // over Bluetooth
  void need(const std::string &why, std::function<void(bool)> done) { net_->need(why, 0, std::move(done)); } // no popup
  void letGo(const std::string &why) { net_->release(why); }
  void invite(const std::string &id); // one of those: its app is woken
  Json iphones() const; // those near: [{id, name, linked}]
  std::function<std::string()> apple; // the one on that link: the app there is kept linked too (Windows). "": none
  std::function<void()> phones; // one came or went
#ifdef __APPLE__
  mac::Tablets &tablets() { return *tablets_; } // that let computers connect
#endif

private:
  bool on(const char *key) const { return p_.settings()["net"][key].yes(); }
  bool ble() const { const auto c = p_.peer(); return c && c->ble; }
  bool iosNow() const { const auto c = p_.peer(); return (c && c->os == "ios") || !iosAt().empty(); }
  std::vector<std::string> iosAt() const; // the Mac: every iPhone and iPad in a session
  bool iosNear() const;
  bool hosting() const;
  std::string roleFor(const std::string &device) const;
  void apply();
  void quiet(bool off);
  void quieter();
  void tellIos();
  void inviteIos();
  void look();
  void recheck();
  void tick();
  void hotspot(const Json &a);
  void bluetoothSettings();
  const NetLink::Session *session();
  ble::Policy policy() const;
  template <class S, class Open> S over(const S &a, const S &b, const Json &m, Open open);

  const AppPart p_;
  const Ends ends_;
  const Hooks h_;
  std::unique_ptr<BleHost> host_;
  std::shared_ptr<BleGuest> guest_;
  std::unique_ptr<BlePhones> phones_;
#ifdef __APPLE__
  // The Mac is seen and looks for computers, never links to a phone by itself and never dials over Bluetooth (no guest_, no phones_);
  // the helper joins the Wi-Fi others make.
  std::unique_ptr<BleLook> looking_;
  std::unique_ptr<mac::Tablets> tablets_;
  std::function<lantype::Ports()> ports_;
  bool bleOn_ = false;
#elif defined _WIN32
  std::unique_ptr<WifiWin> wifi_;
  std::map<int, std::unique_ptr<Program>> netsh_;
  int runs_ = 0;
  bool locationShown_ = false;
#else
  std::unique_ptr<Wifi> wifi_;
  std::atomic<bool> keepWifi_{true}; // asked on its threads
#endif
  std::unique_ptr<NetLink> net_;
  std::unique_ptr<FastLink> fast_;
  NetLink::Session session_;
  ble::WifiQuiet wifiQuiet_;
  bool off_ = false; // quiet: the session is on the same Wi-Fi
  bool routed_ = false, input_ = false, watching_ = false, sharing_ = false, waits_ = false;
  int64_t ended_ = 0, invited_ = 0, looked_ = 0;
  std::vector<int> timers_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
