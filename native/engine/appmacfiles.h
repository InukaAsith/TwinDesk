// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "fclip.h"
#include "pcscreen.h"
#include "receive.h"

namespace td::mac {
// mac/displays.js target and mac/drop.js _destination and _destAt.
class DropTarget {
public:
  using Done = std::function<void(std::string)>;
  struct Hooks {
    std::function<ScreenDisplay()> target;
    std::function<std::string()> folder;
    std::string desktop;
    std::function<void(std::function<void(const Json &)>)> cursor;
    std::function<void(const Json &, std::function<void(const Json &)>)> window;
    std::function<void(std::function<void(const std::string &)>)> finder;
    std::function<void(std::string, std::function<void(bool)>)> exists;
  };
  static ScreenDisplay display(const std::vector<ScreenDisplay> &, const Json &file, const std::string &virtualId, bool apps);
  static std::string match(const Json &bounds, const std::string &windows);
  static void point(const Hooks &, const Json &offer, Done);
  static void at(const Hooks &, const Json &point, Done);
};
// What is in front, for copied, pasted and flicked files: mac/fclip.js finderSelection and finderFolder,
// mac/drop.js FlickLand and shared/pastefiles.js pasteInto. Finder is asked only when it is in front; when
// it refuses (Automation) or has no window, its answer is empty and the callers fall back as today's do.
class FrontApp {
public:
  using Paths = std::vector<std::string>;
  struct Hooks { // none may answer once the app is quitting
    std::function<void(std::function<void(bool, const Json &)>)> ask; // the helper's fileSource
    std::function<void(const char *script, std::function<void(const std::string &)>)> script; // osascript, "" when it failed
    std::function<void(const Paths &, std::function<void(Paths)>)> there;
    std::function<void(const Paths &, std::function<void(bool)>)> put; // on the clipboard, as files
    std::function<void(int, std::function<void()>)> after;
    std::function<void(const std::string &code, bool down)> press;
  };
  static void front(const Hooks &, std::function<void(FileClip::Front)>);
  static void source(const Hooks &, std::function<void(FileClip::Source)>);
  static void flicked(const Hooks &, std::function<void(Receive::Front)>);
  static void into(const Hooks &, const Paths &, const Json &app);
};
} // namespace td::mac
