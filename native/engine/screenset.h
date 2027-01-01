// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen to several devices at once (docs/screen-mesh.md), one to one with shared/pcscreen-set.js: which screen each
// device gets, and the one device the tray and the page's Mode act on. A device whose viewer takes them gets more of our
// screens, each a stream of its own (shared/screen-ch.js): its messages carry `ch`, 1 to 3. engine/test/screenset.js holds
// it against the JavaScript.
#pragma once
#include "json.h"
#include <functional>
#include <map>
#include <string>
#include <vector>

namespace td {

class ScreenUnit { // a stream of ours to one device: PcScreen
public:
  virtual ~ScreenUnit() = default;
  virtual const std::string &mode() const = 0;
  virtual bool busy() const = 0;
  virtual std::string monitor() const = 0, placed() const = 0;
  virtual bool takesMore() const = 0, watched() const = 0; // what its viewer said
  virtual std::pair<std::string, std::string> how() const = 0; // its status, and its error
  virtual void place(const std::string &monitor, const std::string &there) = 0; // the sharing map
  virtual void place(const std::string &there) = 0;
  virtual void setMode(std::string mode) = 0;
  virtual void sendState() = 0;
  virtual void fail(const std::string &error) = 0;
};

class ScreenSet {
public:
  static constexpr int kMore = 3; // up to 4 screens of one computer on one device
  struct Hooks {
    std::function<std::vector<std::string>()> connected;
    std::function<std::string()> selected;
    std::function<Json(const std::string &id)> device; // {name, os}
    std::function<Json()> displays;                    // normalizeDisplays
    std::function<ScreenUnit &(const std::string &id, int ch)> unit; // made when it's first needed
    std::function<void()> change;
  };
  explicit ScreenSet(Hooks h) : h_(std::move(h)) {}

  void came(const std::string &id);
  void gone(const std::string &id);
  std::string active() const; // "": none was ever here
  Json setTarget(const std::string &id, const Json &choice); // {mode, displayId?, place?, add?, ch?} -> {ok, error?, ch?}
  Json view() const; // {deviceId, displays, targets}, over the active one's own

private:
  bool here(const std::string &id) const;
  Json more(const std::string &id, ScreenUnit &base, const Json &choice);
  std::string wrong(const std::string &id, const Json &want, const Json &displays); // "", or why that choice can't be; else it's kept

  const Hooks h_;
  std::vector<std::string> ids_; // in the order they came
  Json table_{std::initializer_list<std::pair<std::string, Json>>{}}; // what each of them was given
  std::map<std::string, std::vector<int>> more_; // the streams beside the first, as they were made
};

} // namespace td
