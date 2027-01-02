// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A shell of the person's own in a terminal without a window: what it draws comes as it is, for a phone's Terminal (phoneterm.h).
// A pseudo terminal on Linux and the Mac, Windows' ConPTY (Windows 10 1809 and later) there.
#pragma once
#include "loop.h"
#include <memory>
#include <string>

namespace td {

class Pty {
public:
  struct Hooks { // on the loop, never inside a call; none after the Pty is deleted
    std::function<void(const std::string &)> out;
    std::function<void()> end; // it ended by itself
  };
  // null and why: it couldn't be started.
  static std::unique_ptr<Pty> open(Loop &loop, int cols, int rows, Hooks h, std::string &why);
  virtual ~Pty() = default; // ends the shell, and what runs in it
  virtual void write(const std::string &b) = 0;
  virtual void size(int cols, int rows) = 0;
  virtual void pause(bool on) = 0; // what it draws waits
};

} // namespace td
