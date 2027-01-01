// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What lies over the picture of a shown screen, in words: windows/monitor.js, monitor-bar.js and monitor-drop.js. The window's program
// draws it (native/screen/overlay.h).
#pragma once
#include "json.h"
#include "words.h"
#include <functional>

namespace td {

class ScreenLook {
public:
  // What happened to the stream.
  void info(const std::string &name); // it's named: a picture will come
  void offer();
  void line(const std::string &state); // connected, disconnected, failed
  void picture();                      // the first one is there
  void failed(const std::string &error);
  void stop();
  void remote(const Json &r); // the sharer's screen.state (Screen::view's remote); null: not told
  void fresh() { *this = ScreenLook(); } // another window
  void numbers(bool on) { numbers_ = on; }
  bool numbers() const { return numbers_; }
  void files(const Json &view, const std::string &peer) { files_ = view, peer_ = peer; } // FileDrop's view; null: nothing to say any more

  // settings: {bar, framegen}; stats: the viewer's last, null: none yet.
  Json over(const std::function<std::string(const std::string &, const Json &)> &t, const Json &settings, const Json &stats) const;

private:
  void wait(const std::string &key, const Json &vars = Json()) { wait_ = key, vars_ = vars; }
  std::string named(const char *with, const char *without) { return name_.empty() ? without : with; }
  std::string name_, wait_ = "Waiting for the other computer…", peer_;
  Json vars_, remote_, files_;
  bool session_ = false, seen_ = false, numbers_ = false;
};

} // namespace td
