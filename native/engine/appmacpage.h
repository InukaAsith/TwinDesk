// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's window shows today's Mac pages, and those have words of their own: the state as mac/main.js pushState makes it, and the
// actions of mac/ipc.js. The app behind them is the one of every system (app.cpp), so here the one goes into the other. Also what
// only the Mac does for Share screen: its virtual display, through the helper (displays.js), and a viewer's input (input.js).
// Nothing here needs a Mac: engine/test/appmacpage.cpp tries it anywhere.
#pragma once
#include "json.h"
#include "pcscreen.h"
#include <functional>
#include <memory>
#include <optional>

namespace td::mac {

// What the page gets. s: the app's state; file: the Mac's settings.json; permissions as the helper says them, or null.
Json pageState(const Json &s, const Json &file, const Json &permissions, const Json &displays, const std::string &virtualId, const std::string &virtualError);

struct Call {
  Call(std::string n, Json a = Json(), Json b = Json()) : name(std::move(n)), arg(std::move(a)), second(std::move(b)) {}
  std::string name;
  Json arg, second;
};
// An action of the Mac's page as the app has it. none: it goes on under its own name.
//   Names with "mac:" are for the Mac alone: mac:url, mac:access (what), mac:file ({part, key: value}), mac:virtual.
std::optional<std::vector<Call>> asked(const std::string &name, const Json &a, const Json &s, const Json &file);

// Extend's display, made by the helper.
class VirtualDisplay {
public:
  struct Hooks {
    std::function<void(const char *cmd, Json args, std::function<void(const std::string &error, const Json &)>)> request;
    std::function<void(std::function<void()> then)> look;     // the displays as they are now …
    std::function<const std::vector<ScreenDisplay> &()> list; // … are these
    std::function<Json()> wanted;                             // settings.virtual
    std::function<void(int ms, std::function<void()>)> later;
    std::function<void()> change;
    std::function<void(const std::string &)> log;
  };
  explicit VirtualDisplay(Hooks h) : on_(std::move(h)) {}
  ~VirtualDisplay() { *alive_ = false; }
  using Found = std::function<void(std::optional<PcScreen::Monitor>)>;
  void join(PcScreen::Hooks &h);
  std::string size() const; // settings.virtual as PcScreen asks for it
  void set(bool on, Found fn);
  void gone(); // the helper ended, or macOS took it away
  const std::string &id() const { return id_; }
  const std::string &error() const { return error_; }

private:
  std::optional<PcScreen::Monitor> here() const;
  void make(int w, int h, bool hiDPI, Found fn);
  void wait(int left, int turn, Found fn);
  const Hooks on_;
  std::string id_, error_, key_;
  int turn_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// in.* of a viewer into the helper's `input`, over that part of the screen, in points.
class ViewerInput {
public:
  explicit ViewerInput(std::function<void(const std::string &cmd, const Json &)> helper) : helper_(std::move(helper)) {}
  void handle(const Json &m, const ScreenRect &r, const std::string &from, bool swap);
  void release();

private:
  const std::function<void(const std::string &, const Json &)> helper_;
  std::string from_;
  bool dirty_ = false;
};

} // namespace td::mac
