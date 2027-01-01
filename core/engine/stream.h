// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An open socket or pipe on the loop (Linux and Mac): what comes, as it comes, and what's to go, as fast as it's taken.
#pragma once
#include "loop.h"
#include <string>

namespace td {

class Stream {
public:
  struct Options {
    bool read = true;  // else it's only written to
    size_t most = 16 * 1024 * 1024; // waiting to go: more ends it, as the other side doesn't read
  };
  // data and ended: never inside a call of ours; ended once; the Stream may be deleted in either. fd is the Stream's.
  Stream(Loop &loop, int fd, Options o, std::function<void(const std::string &)> data, std::function<void(int error)> ended);
  ~Stream();
  Stream(const Stream &) = delete;
  Stream &operator=(const Stream &) = delete;
  void write(const std::string &bytes);
  void finish(); // what waits still goes, then it's closed: ended comes

  static int connect(const std::string &path, int &error); // a Unix socket; -1: it couldn't

private:
  void ready(bool readable);
  void flush();
  void over(int error);
  Loop &loop_;
  const Options o_;
  std::function<void(const std::string &)> data_;
  std::function<void(int)> ended_;
  int fd_;
  std::string rest_;
  bool last_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
