// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone through a USB cable, on any computer of the mesh: shared/{ios-mesh,ios-links,ios-cable,ios-ddi}.js. IosLinks knows which iPhone on a
// cable is which device of the mesh, and on whose cable each is; IosCable has the sessions of those on ours that other computers watch; IosDdi
// gets Apple's developer disk image, which the input needs, once; IosMesh joins the three with the windows and the ScreenHost.
#pragma once
#include "iosusb.h"
#include "phonerelay.h"

namespace td {

class IosLinks {
public:
  using Linked = std::function<void(const std::string &id, const std::string &name)>; // id "": no
  struct Dev { // on our cable
    std::string udid, name;
    bool control = false, app = false; // app: TwinDesk answers on it
  };
  struct Where {
    std::string at, udid; // at: whose cable
    bool control = false;
  };
  // links: settings.iosLinks; save: they changed. ask: the app on it, through the cable, once (IosNet::askLink).
  IosLinks(Clock &clock, const RelayMesh &mesh, const Json &links, std::function<void(const Json &)> save, std::function<void(const std::string &udid, Linked)> ask, std::function<void()> change);

  static std::string plain(const std::string &udid); // as links have it
  std::string phoneOf(const std::string &udid) const, udidOf(const std::string &phone) const; // "": none
  std::optional<Where> where(const std::string &phone) const; // ours first
  void local(std::vector<Dev> devs); // those on our cable now
  void link(const std::string &udid, const std::string &phone, const std::string &name);
  void unlink(const std::string &phone);
  const Json &links() const { return links_; }
  const std::vector<std::pair<std::string, Json>> &cables() const { return cables_; } // device: [{phone, udid, control}]

  void welcome(const std::string &id);
  void closed(const std::string &id);
  bool message(const Json &m, const std::string &from);

private:
  const Json &cable(const std::string &id) const;
  double newer(const std::string &udid) const;
  void cableChanged();
  void linksChanged();
  Clock &clock_;
  const RelayMesh &mesh_;
  const std::function<void(const Json &)> save_;
  const std::function<void(const std::string &, Linked)> ask_;
  const std::function<void()> change_;
  Json links_{std::initializer_list<std::pair<std::string, Json>>{}};
  std::vector<std::pair<std::string, Json>> cables_;
  std::vector<Dev> devs_;
  std::set<std::string> asked_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class IosCable { // one session for each device: its window's here while that's open, else ours
public:
  IosCable(IosUsb &usb, std::function<std::shared_ptr<SharedShow>(const std::string &udid)> borrow) : usb_(usb), borrow_(std::move(borrow)) {}
  ~IosCable();
  std::shared_ptr<SharedShow> use(const std::string &udid);
  std::shared_ptr<SharedShow> current(const std::string &udid) { return session(udid); }
  void unuse(const std::string &udid);
  void release(const std::string &udid); // its window opens here, or it left: ours gives way
  void set(const std::vector<std::string> &udids); // on the cable now

private:
  std::shared_ptr<SharedShow> session(const std::string &udid);
  IosUsb &usb_;
  const std::function<std::shared_ptr<SharedShow>(const std::string &)> borrow_;
  std::vector<std::pair<std::string, std::shared_ptr<IosUsbScreen>>> own_;
  std::map<std::string, int> idle_, watched_;
};

class IosDdi {
public:
  struct Hooks {
    std::function<std::vector<std::string>()> macs; // of the mesh, not through Bluetooth
    std::function<void(const std::string &url, const std::string &file, std::function<void(const std::string &error)>)> fetch;
    std::function<void(std::function<std::function<void()>()>)> disk; // one after another, away from the loop: what each returns runs on it
    std::function<std::string(int)> randomHex;
    std::string xcode = kXcode; // where Xcode puts it; "": not on this computer
  };
#ifdef __APPLE__
  static constexpr const char *kXcode = "/Library/Developer/DeveloperDiskImages/iOS_DDI/Restore";
#else
  static constexpr const char *kXcode = "";
#endif
  IosDdi(Clock &clock, const RelayMesh &mesh, std::string dir, Hooks h) : clock_(clock), mesh_(mesh), dir_(std::move(dir)), h_(std::move(h)) {}
  ~IosDdi();
  void ensure(std::function<void(const std::string &dir)> done); // "": there's none to be had
  bool message(const Json &m, const std::string &from);

private:
  struct Coming { // from a Mac
    std::string id, tmp, from;
    double got = 0;
    int timer = 0;
    std::function<void(bool)> done;
  };
  struct Going;
  void job(std::function<std::function<void()>()> fn);
  void answer(const std::string &dir);
  void fromMac(std::vector<std::string> macs);
  void fromMirror(size_t n);
  void finish(const std::string &id, bool ok);
  Coming *coming(const Json &m, const std::string &from);
  void part(const Json &m, const std::string &from);
  void done(const Json &m, const std::string &from);
  void serve(const Json &m, const std::string &from);
  void go(const std::shared_ptr<Going> &g);

  Clock &clock_;
  const RelayMesh &mesh_;
  const std::string dir_;
  const Hooks h_;
  std::vector<std::function<void(const std::string &)>> waiting_;
  std::vector<std::unique_ptr<Coming>> coming_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class IosMesh {
public:
  struct Hooks {
    std::function<std::vector<std::string>()> apps; // the serials on our cable TwinDesk answers on (IosNet)
    std::function<void(const std::string &udid, IosLinks::Linked)> ask;
    Json links;
    std::function<void(const Json &)> save;
    std::function<std::shared_ptr<SharedShow>(const std::string &udid)> borrow; // its open window's session here, or null
    std::function<void()> change;
    std::string ddi; // where Apple's image is kept
    IosDdi::Hooks image;
  };
  IosMesh(IosUsb &usb, const RelayMesh &mesh, ScreenHost &host, Hooks h);

  IosLinks links;
  IosCable cable;
  IosDdi ddi;
  void apps() { local(); } // which of them it answers on changed
  void welcome(const std::string &id) { links.welcome(id); }
  void closed(const std::string &id) { links.closed(id); }
  bool message(const Json &m, const std::string &from) { return links.message(m, from) || ddi.message(m, from); }
  Json cableFor(const std::string &phone) const; // {udid, control} on ours, {relay: {host, id}} on another's, or null
  Json screens() const; // the ids of those whose screen comes through a cable now
  void usbScreen(const std::string &udid) { cable.release(udid); } // its window opens here: one stream for each

private:
  void local();
  const IosDevice *ours(const std::string &phone) const;
  IosUsb &usb_;
  const RelayMesh &mesh_;
  const std::function<std::vector<std::string>()> apps_;
  std::vector<IosDevice> cabled_;
};

} // namespace td
