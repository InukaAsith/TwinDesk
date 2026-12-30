// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen with one device, both ways, through TdStream (docs/tdstream.md): sharing.cpp and watching.cpp say what is
// wanted, the program native/screen/tdscreen.cpp does it, and the session carries four messages between the two:
//   tds.offer  sharer -> viewer  {session, port, key, width, height}  the sharer's UDP port; the key is new each time
//   tds.answer viewer -> sharer  {session, port}
//   tds.stop   sharer -> viewer  {session}
//   tds.leave  viewer -> sharer  {session, why?}   the line didn't come up, or broke
// Only with a device whose hello or welcome said tds: 1.
#pragma once
#include "child.h"
#include "sharing.h"
#include "watching.h"

namespace td {

class Screens {
public:
  struct Hooks {
    std::function<bool()> connected, tds; // tds: it has TdStream too
    std::function<std::string()> address, transport, peerOs, peerName;
    std::function<void(const Json &)> send;
    std::function<Sharing::Config()> config;
    std::function<void()> change;
    // These may be missing.
    std::function<bool()> inputAllowed;
    std::function<void(const Json &, const ScreenRect &)> input;
    std::function<void()> inputRelease;
    std::function<void(const std::string &)> log;
  };

  Screens(Loop &loop, std::string program, Hooks hooks); // program: where tdscreen is
  ~Screens();

  // From the session (Server's or Link's hooks).
  void welcome();
  void closed();
  void transport() { sharing_.apply(); }
  void message(const Json &m);
  static bool ours(const Json &m); // is it one for message()?

  Sharing &sharing() { return sharing_; }
  Watching &watching() { return watching_; }
  void findMonitors(); // and again when they may have changed
  Json view() const;

private:
  Sharing::Hooks sharingHooks();
  Watching::Hooks watchingHooks();
  // sharer
  int start(const Sharing::Start &o);
  void stop(int session, bool tell);
  void sharerSaid(int session, const Json &m);
  void ended(int session, const std::string &status, const std::string &error);
  // viewer
  void openWindow();
  void viewerSaid(const Json &m);
  void offer(const Json &m);
  void viewerGone();
  void sayTitle();

  Loop &loop_;
  const std::string program_;
  const Hooks on_;
  std::vector<ScreenDisplay> displays_;
  std::unique_ptr<Child> finder_, sharer_, viewer_;
  int counter_ = 0, sending_ = 0, watched_ = 0; // the sessions, ours out and theirs in
  bool live_ = false;
  Json out_, in_; // the last stats
  Watching::Window window_;
  std::string title_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  Sharing sharing_;
  Watching watching_;
};

} // namespace td
