// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Remote and Controller pages in TwinDesk without Node.js: phones that move this computer's pointer, type and play here, the presentation
// remote's laser, and controllers shared between computers (main.js loadRemote and padShare).
// All of it is on a thread of its own, the drivers too. A controller's states never go by the main thread: from the window straight to that
// thread, from there onto the lane to the other computer, and from its lane straight into the driver there. The main thread only carries what
// comes and goes on the session (their second copy, a phone's messages), the settings and the page.
#pragma once
#include "applaser.h"
#include "apppart.h"
#include "input.h"
#include "lane.h"
#include <mutex>

namespace td {

class AppRemote {
public:
  struct Hooks { // on the main thread, but input
    bool several = false;
    std::string pad;                     // twindesk-pad
    std::function<Json()> devices;       // the computers a controller can be shared with: [{id, name, os, connected}]
    std::function<std::string()> active; // the phone the pages show; "": none
    std::function<bool()> home;          // the mouse is our own
    std::function<void(const std::string &cmd, Json)> input; // the helper; called on this one's thread
    std::function<void(const char *cmd, Json, std::function<void(const Json &)>)> ask; // it, answered; null: no
  };
  AppRemote(AppPart part, Hooks h);
  ~AppRemote();

  void welcome(const AppPeer &c, uint32_t lane); // its lane's id; 0: none
  void closed(const std::string &id);
  bool message(const Json &m, const AppPeer &from); // remote.*, pad.*
  void home(); // the mouse went to another device, or came back
  void state(Json &o); // what the page shows; and what changed here is told there
  bool call(const std::string &name, const Json &a);
  void keyboard(); // its switch: voice typing goes by it
  void allowed();  // remote.allow was set by a pair's switch
  // The Remote page of a web device (webhub.h), one at a time; its switches are settings.web.control and pad.
  void web(std::function<void(const Json &)> tell); // to it, on the main thread
  void webMessage(const Json &m);
  void webClosed();
  void webSettings();
  void webPad(bool on);
  Json webView() const { return webView_; } // null: none yet
  void stop();

private:
  struct Core;
  struct Out;
  void know();
  void on(std::function<void(Core &)> fn);

  const AppPart p_;
  const Hooks h_;
  AppLaser laser_;
  const std::shared_ptr<Out> out_; // what's left for the main thread, in order
  std::unique_ptr<Core> core_;     // its thread's
  void phoneLane(const Json &m, const AppPeer &from);
  std::map<std::string, uint32_t> lanes_;
  std::map<std::string, LanePtr> phoneLanes_; // their gamepads'
  std::string known_;
  Json view_, webView_;
  std::function<void(const Json &)> webTell_;
  std::unique_ptr<Input> thread_;  // the first to go
};

} // namespace td
