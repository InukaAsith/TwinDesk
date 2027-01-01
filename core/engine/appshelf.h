// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf in TwinDesk without Node.js: showFileShelf and applyShelfWatch of the three main.js, around fileshelf.h.
#pragma once
#include "apppart.h"
#include "fileshelf.h"

namespace td {

class AppShelf {
public:
  using Paths = FileShelves::Paths;
  struct Hooks {
    std::function<Paths()> recent;
    std::function<void(const Paths &, const std::string &id)> send, portal; // portal: the Mac's
    std::function<bool()> canPortal;
    std::function<void(const Paths &)> copy;
    std::function<void(std::function<void(Paths)>)> copied;
    std::function<std::string(const std::string &key, const Json &vars)> t;
    std::function<void(bool on)> watch; // the crossing's helper looks for a shaken drag
  };
  AppShelf(AppPart part, Disk &disk, Hooks h);
  void show(const std::string &view, std::optional<FileShelves::At> at = {}, const Paths &add = {}) { shelves_.show(view, at, add); }
  void push() { shelves_.refresh(), watch_.apply(); } // whatever changed
  void ready() { watch_.ready(); }                    // the helper started
  bool event(const Json &m) { return shelves_.event(m); }
  void shaken(const Json &m); // shelfShake

private:
  Json area(double x, double y) const; // of the display that's nearest
  const AppPart p_;
  const Hooks h_;
  FileShelves shelves_;
  ShelfWatch watch_;
};

} // namespace td
