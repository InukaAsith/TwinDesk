// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web on this computer: shared/web/webwire.js. Makes the server (webhub.h) with this computer's screen and sound (webcap.h),
// a device's camera, microphone and screen (webrecv.h) and what plays here (pcmedia.h), is on while settings.web.on is, and does
// what the window asks for: the TwinDesk Web tab, AirPlay & SMB, and each web device's pages.
// engine/test/webhost.js holds it against today's.
#pragma once
#include "pcmedia.h"
#include "remoteinput.h"
#include "webrecv.h"

namespace td {

class WebHost {
public:
  using Paths = std::vector<std::string>;
  struct Extend { // a screen of its own for a device
    std::function<bool()> can;
    std::function<void(const Json &dev, std::function<void(WebCap::Display)>)> display;
    std::function<void()> release;
  };
  struct Share { // AirPlay & SMB's shared folder
    std::function<Json()> view; // {on, busy, error, folder, name, user}
    std::function<void(bool)> set;
    std::function<void(const std::string &folder)> choose;
  };
  struct Airplay { // Receive AirPlay
    std::function<Json()> view;
    std::function<void(bool)> set;
    std::function<void()> end, options, shutdown;
    std::function<bool(const std::string &)> ctl;
  };
  struct Hooks {
    // This computer's and the app's pieces, as the server has them: self, receivedDir, readClip, writeClip, image, wantNotifs, devCan,
    // devState, devDo, smb, flickOn, flick, ports, refreshPorts, log, touch. The others are set here.
    WebHub::Hooks hub;
    std::function<Json()> settings; // settings.web
    std::function<void(const Json &web)> save;
    std::function<void()> push; // the window's state
    std::function<std::string(const std::string &key, const Json &vars)> t; // Words; missing: English
    std::function<void(const std::string &title, const std::string &body, const std::string &reveal)> say; // a click shows that file, if any
    std::function<void(const std::string &)> reveal, open;
    std::function<void(const Json &ask, std::function<void(const Paths &)>)> dialog; // {kind: open|save, title, at, button, props}; nothing: cancelled
    std::function<std::vector<ScreenDisplay>()> displays;
    WebRun run; // webPrograms()
    PcMedia::Hooks media; // PcMedia::real(), its key set; without key: there's no Now playing. change is set here
    // These may be missing.
    std::function<void(std::function<void(std::string label, std::string error)>)> sound; // this computer's, counted
    std::function<void()> soundOff;
    std::function<Json()> audio; // {engines: [{id, label, hint, mute}], engine, mute, restart}
    std::function<void(const std::string &)> audioEngine;
    std::function<void(bool)> audioMute;
    std::function<void(const std::string &paths0, const std::string &from)> pasteLater; // fileClip.offerLocal
    std::function<bool()> multitouch; // RemoteInput's
    std::function<void(const std::string &cmd, const Json &args)> helper; // the viewer's mouse, keyboard, pen and fingers
    std::function<void(const Json &m, const ScreenDisplay &on, const std::string &os)> viewer; // the Mac: takes that input itself; m is null when the device went
    std::function<bool()> home; // this computer's pointer is here: it may be controlled
    std::function<Json()> remote; // the Remote page's view
    std::function<void(bool)> remotePad;
    std::function<void()> vcam; // the virtual camera is needed
    std::function<void(std::string)> camFrame; // VirtualCam::frame, on a thread of its own
    std::function<void(const std::string &)> camPreview;
    std::optional<Extend> extend;
    std::optional<Share> share;
    std::optional<Airplay> airplay;
    bool wayland = false;
  };
  WebHost(Loop &loop, Disk &disk, Net *net, WebHub::Places places, Hooks h);
  ~WebHost();
  WebHost(const WebHost &) = delete;

  void begin(); // once all is joined to hub(): starts it if it's on
  using Answer = std::function<void(const Json &)>;
  bool act(const std::string &name, const Json &arg, Answer done = nullptr); // the window's web* calls; false: not one of them
  Json view();
  void shutdown();

  WebHub &hub() { return *hub_; }
  WebRecv &receiver() { return *recv_; }
  PcMedia *media() { return media_.get(); }

private:
  Json cfg() const { return on_.settings(); }
  std::string t(const std::string &key, const Json &vars = Json()) const;
  Json displays() const;
  void display(const std::string &mode, const Json &dev, std::function<void(WebCap::Display)> done);
  void received(const std::string &path, const Json &dev);
  void changed();
  void apply();
  Json device(const Json &id) const;
  void set(const Json &partial);
  void files(const std::string &id, const Paths &paths, bool drop);
  void folder(const char *button, std::function<void(const std::string &)> chosen);
  void item(const Json &a, std::function<void(const Json &item, const std::string &path)> there, std::function<void()> none);
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }

  Loop &loop_;
  Disk &disk_;
  const Hooks on_;
  std::unique_ptr<WebCap> cap_;
  std::unique_ptr<WebRecv> recv_;
  std::unique_ptr<PcMedia> media_;
  std::unique_ptr<RemoteInput> input_;
  std::unique_ptr<WebHub> hub_;
  WebCap::Display target_; // the display the web device watches: its input lands there
  int64_t pushed_ = 0;
  int later_ = 0;
  bool over_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
