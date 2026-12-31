// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin's script can do with the computer: its files, programs, the network, hashes, compression. The names scripts know
// these by (fs, http, child_process, …) are in plugnode.h, over what give() adds here. Nothing here waits on the script's own
// thread but what has "Sync" in its name there.
#pragma once
#include "loop.h"
#include "plugjs.h"
#include <memory>
#include <string>

namespace td::plug {

class Sys {
public:
  using Call = std::function<void(JSValue fn, int n, JSValue *a)>; // calls it, with what comes after
  Sys(Loop &loop, JSContext *c, Call call);
  ~Sys(); // before the context goes; everything it opened is over
  Sys(const Sys &) = delete;
  Sys &operator=(const Sys &) = delete;
  void give(JSValueConst to);
  std::string pack(JSValueConst v) const; // a copy another script can have, of a program's own; "": it can't be
  JSValue unpack(const std::string &b) const;
  int busy() const; // what's going on that a script waits for

  struct State;

private:
  std::unique_ptr<State> s_;
};

} // namespace td::plug
