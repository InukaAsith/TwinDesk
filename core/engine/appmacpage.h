// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's window shows today's Mac pages, and those have words of their own: the state as mac/main.js pushState makes it, and the
// actions of mac/ipc.js. The app behind them is the one of every system (app.cpp), so here the one goes into the other. Also what
// only the Mac does for Share screen: its virtual display, through the helper (displays.js), and a viewer's input (input.js).
// Nothing here needs a Mac: engine/test/appmacpage.cpp tries it anywhere.
#pragma once
#include "json.h"
#include "pcscreen.h"
#include <functional>
#include <map>
#include <set>
#include <memory>
#include <optional>

namespace td::mac {

// General › Advanced › Engines in use: shared/engines.js. `lane`: Lane::pulse's, none: no lane; why: TCP chosen. net: NetLink's view.
struct Session { bool ble = false; std::string address; std::optional<int> lane; bool tcp = false; };
Json engines(const Session &s, const Json &net, const std::string &lan, const Json &files, const std::string &engine, const Json &screen);

// What the page gets. s: the app's state; file: the Mac's settings.json; permissions as the helper says them, or null.
Json pageState(const Json &s, const Json &file, const Json &permissions, const Json &displays, const std::string &virtualId, const std::string &virtualError, const Json &extras = Json());

struct Call {
  Call(std::string n, Json a = Json(), Json b = Json(), Json c = Json(), Json d = Json()) : name(std::move(n)), arg(a) {
    args.push(std::move(a));
    Json *const more[] = {&b, &c, &d};
    size_t last = 3;
    while (last && more[last - 1]->kind() == Json::Null) last--; // false and 0 are values too
    for (size_t k = 0; k < last; k++) args.push(std::move(*more[k]));
  }
  std::string name;
  Json arg, args = Json::List{}; // the first one, and all
};
// An action of the Mac's page as the app has it. none: it goes on under its own name.
//   Names with "mac:" are for the Mac alone: mac:url, mac:access (what), mac:file ({part, key: value}), mac:virtual, mac:connect and mac:forgetHost (id), mac:address.
std::optional<std::vector<Call>> asked(const std::string &name, const Json &a, const Json &s, const Json &file);

// What Connect and Pair do with a device that was found, or with an address nobody answered at (connect-plan.js): {action: phone, invite, dial or pair, …}.
Json plan(const Json &dev, const std::string &address, const Json &paired, const Json &hosts);
// Its words on the page, {busy, message, error, pending, …}; after a session with `id` began: as it is then.
Json report(const std::string &message, bool error = false, const Json &plan = Json());
bool settles(const Json &connect, const std::string &id);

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
  static Json exactOf(const Json &full);     // shared/viewer-size.js: screen.policy's `full` → {width, height, exact}, or null
  bool full(const Json &exact);              // a computer's viewer in full screen: Extend takes its monitor's size. true: another one than before
  void set(bool on, Found fn);
  void hold(const std::string &reason, bool on, std::function<void()> then); // it's needed without Extend
  void web(double w, double h, Found fn); // a web device's, in its shape (its own pixels; 0: as the settings have it), until hold("web", false)
  bool held(const std::string &reason) const { return holds_.count(reason) > 0; }
  void gone(); // the helper ended, or macOS took it away
  const std::string &id() const { return id_; }
  const std::string &error() const { return error_; }

private:
  std::optional<PcScreen::Monitor> here() const;
  void make(int w, int h, bool hiDPI, Found fn);
  void drop(Found fn);
  std::set<std::string> holds_;
  bool extend_ = false;
  void wait(int left, int turn, Found fn);
  const Hooks on_;
  Json asked() const; // {width, height, hiDPI}
  Json full_;
  std::string id_, error_, key_;
  int turn_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Multi-device's added virtual displays (settings.virtuals, slots 1 to 10): there while a screen is shared.
constexpr int kMaxExtra = 10;
Json addVirtual(const Json &list, const Json &size);    // the list after it …
Json resizeVirtual(const Json &list, const Json &size); // … {slot, width, height, hiDPI}
Json wantedExtras(const Json &list);
class ExtraDisplays {
public:
  struct Hooks {
    std::function<void(const char *cmd, Json args, std::function<void(const std::string &error, const Json &)>)> request;
    std::function<std::pair<bool, Json>()> wanted; // shared now, and settings.virtuals
    std::function<int()> hz;
    std::function<void()> change; // look at the displays again
    std::function<void(const std::string &was, const std::string &now)> moved; // macOS gave it a new id
    std::function<void(const std::string &)> log;
  };
  explicit ExtraDisplays(Hooks h) : on_(std::move(h)) {}
  ~ExtraDisplays() { *alive_ = false; }
  void apply(); // cheap when nothing changed
  void gone(int slot = 0); // macOS took it away; 0: the helper ended, all of them
  std::string id(int slot) const;
  int slot(const std::string &id) const;
  Json view() const;

private:
  struct One { std::string id, key; };
  const Hooks on_;
  std::map<int, One> here_;
  std::map<int, std::string> last_, failed_; // the id it had; the size that couldn't be made
  bool busy_ = false;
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
