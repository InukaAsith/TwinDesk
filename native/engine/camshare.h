// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's camera on another (shared/camshare.js, the Camera tab). The other one opens it (cam.open); this one, with "Let {name} see this
// camera" on, opens its camera in a hidden window (camera-send.html), which sends it over WebRTC; the messages for that go through the
// session. Theirs here opens in a hidden window too (camera-view.html), whose picture goes to the tab and the virtual camera (vcam.h).
// Not through Bluetooth.
#pragma once
#include "json.h"
#include <functional>
#include <optional>
#include <memory>

namespace td {

class CamShare {
public:
  struct Hooks {
    std::function<bool()> connected, ble;     // the link: to a computer, or a television that takes our picture
    std::function<void(const Json &)> send;
    std::function<Json()> ice;                // everything through one port (Link::oneIce), or null
    std::function<std::string()> peer;        // its name
    std::function<bool()> may;                // several devices: it's one that may see our camera, whatever's picked; missing: one device
    std::string id;                           // … and which it is
    std::function<void()> save, change;
    std::function<void(const char *kind, const std::string &text, const Json &vars)> popup;
    std::function<void(std::function<void(bool)>)> ask; // the Mac's question whether the camera may be used; missing: nobody asks
    // A window with today's page. Its number comes back in out(), closing(), closed().
    std::function<int(bool sends, bool show, const std::string &name)> window; // show: as soon as it can be; name: whose camera
    std::function<void(int window, const Json &)> in; // cam:in
    std::function<void(int window)> show, hide, close;
    std::function<bool(int window)> visible;
  };
  CamShare(Json &cfg, Hooks h) : cfg_(cfg), h_(std::move(h)) {} // cfg: settings.camera, changed in place
  ~CamShare();
  CamShare(const CamShare &) = delete;
  CamShare &operator=(const CamShare &) = delete;

  void welcome();
  void closed();
  static bool ours(const Json &t); // cam.*, but cam.capture
  void message(const Json &m);

  bool share() const { return cfg_["share"].yes() && !cfg_["on"].is(false); } // the Camera tab's switch off: nothing is shared
  bool allows() const; // the one on the link
  void setShare(bool on, std::function<void()> then = {});
  void setShareTo(const Json &to); // several devices: "all", or their ids
  void setDevice(const Json &id);
  void listDevices();
  void stopSending(bool tell = true);
  void sendPolicy();
  void view(bool show = false);
  void closeView();

  // Its windows.
  bool has(int window) const { return window && (window == sender_.id || window == viewer_.id); }
  void out(int window, const Json &m); // cam:out
  bool closing(int window);            // somebody closes it: true, and it's only hidden
  void gone(int window);               // it's closed
  void seen() { change(); }            // shown

  bool peerShares() const { return peerShares_; }
  bool viewing() const { return viewer_.id; }
  const std::string &sending() const { return sender_.status; } // "", starting, live
  Json state() const; // state.camera

private:
  struct Window {
    int id = 0;
    bool ready = false, ending = false;
    std::vector<Json> queue;
    std::string status, error;
  };
  void open();
  void ask();
  void viewStatus(const std::string &status, const std::string &error = "");
  void to(Window &w, Json m);
  void toSender(Json m, bool make = false);
  void change() { h_.change(); }

  Json &cfg_;
  const Hooks h_;
  Window sender_, viewer_;
  bool peerShares_ = false;
  Json devices_ = Json::List{};
  std::string shareError_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Several devices (shared/cam-multi.js): one for each, so this camera goes to several computers at once, and the one picked at the top of
// the Camera page shows here, whatever the sidebar selects.
class CamMulti {
public:
  struct Peer {
    std::string id, name, os;
    bool connected = false, ble = false;
  };
  struct Hooks {
    std::function<std::optional<Peer>(const std::string &id)> peer; // one we know, connected or not
    std::function<std::vector<std::string>()> connected;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<Json(const std::string &id)> ice;
    CamShare::Hooks rest; // save, change, popup, ask and the windows'
  };
  CamMulti(Json &cfg, Hooks h);

  void welcome(const std::string &id);
  void closed(const std::string &id);
  bool message(const std::string &from, const Json &m); // false: not one of these. phone.info too, which others need as well

  Json sources() const; // whose camera can show here now
  void setFrom(const Json &id);
  void view(bool show = false);
  void closeView();
  void setShare(bool on);
  void setShareTo(const Json &to);
  void setDevice(const Json &id) { local_->setDevice(id); }
  void listDevices() { local_->listDevices(); }
  void stopSending(const std::string &id = ""); // to every computer, or one
  void sendPolicy();

  CamShare *of(int window) const; // whose window that is
  Json state() const;

private:
  std::optional<Peer> up(const std::string &id) const;
  bool takes(const std::string &id) const; // a camera can go or come: computers, iPhones, televisions
  bool computer(const std::string &id) const;
  std::string name(const std::string &id) const;
  CamShare &get(const std::string &id);
  CamShare *find(const std::string &id) const;
  CamShare *from() const { return find(cfg_["from"].s()); }
  std::unique_ptr<CamShare> make(const std::string &id);

  Json &cfg_;
  const Hooks h_;
  std::unique_ptr<CamShare> local_; // no device's: it lists this computer's cameras and has the switch
  std::vector<std::pair<std::string, std::unique_ptr<CamShare>>> all_;
  std::vector<std::string> tvs_;
};

} // namespace td
