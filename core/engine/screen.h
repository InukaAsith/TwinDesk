// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen, the viewer's side: linux/screen.js. Whether its window is open, what the sharer is told and asked, what
// it shares. The window is behind the hooks. engine/test/pcscreen.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include <functional>
#include <optional>

namespace td {

class Screen {
public:
  struct Window { bool there = false, shown = false, minimized = false; };
  struct Hooks {
    std::function<bool()> connected;
    std::function<void(const Json &)> send;
    std::function<void()> change;
    std::function<Window()> window;
    std::function<void()> open; // made, or shown, restored, and in front
    std::function<void()> hide; // closed; whatever was shown there ends
    std::function<void(const std::string &)> title;
    std::function<std::pair<int, int>()> size; // of the monitor the window is on, in points
    // These may be missing.
    std::function<void(int, int)> shape; // the window takes the picture's shape
    std::function<bool()> apps; // the other computer's app windows are open: they show the same stream
    std::function<void(const std::string &)> place; // multi-device: which of our monitors it fills
    struct Full { int width = 0, height = 0; double scale = 1; };
    std::function<std::optional<Full>()> full; // in full screen (Windows): that monitor in real pixels (docs/capabilities.md)
    std::function<bool()> follows; // multi-device: may its window open by itself?
    std::function<void(bool)> input; // the sharer takes our pointer and keys, or not
    std::function<bool()> webrtc; // the picture is wanted through WebRTC (Receive screen's own)
  };
  struct Remote { // its screen.state
    bool on = false, remote = true;
    std::string mode, place;
    std::vector<std::string> modes;
  };

  Screen(Hooks hooks, std::string selfId = "", bool multi = false) : on_(std::move(hooks)), selfId_(std::move(selfId)), multi_(multi) {}

  void welcome();
  void closed(const std::string &peer);
  void message(const Json &m, const std::string &peer); // screen.state, stream.info, stream.stop, stream.input
  void stats(const Json &st);
  void windowChanged() { policy(); } // shown, hidden, minimized, restored, moved, gone
  void wayChanged() { if (!sentSize_.empty()) policy(); } // `webrtc` may have
  void monitorsChanged() { if (!sentSize_.empty()) policy(); } // ours: the size it was told
  void windowClosed(); // its close button
  void hide() { on_.hide(); }
  void retitle(const std::string &peer) { title(peer); }

  void open();
  void close();
  void control(std::optional<bool> share, const std::string &mode = "");
  void policy();
  bool watching() const;
  void onInfo(const std::string &name, int width, int height, const std::string &peer); // a picture is coming
  void stop(const std::string &peer);

  const std::optional<Remote> &remote() const { return remote_; }
  Json view() const;

private:
  void shape(int width, int height);
  void onState(const Json &m);
  void title(const std::string &peer);
  void setMacInput(bool on);

  const Hooks on_;
  const std::string selfId_;
  const bool multi_;
  struct {
    bool on = false, audio = false;
    std::string name;
    double width = 0, height = 0;
    Json stats;
  } state_;
  std::optional<Remote> remote_; // none: not told (an older app)
  std::optional<bool> sentAccept_;
  std::string sentSize_;
  bool startedByUs_ = false, wantStart_ = false, macInput_ = true;
};

} // namespace td
