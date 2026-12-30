// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mouse's and the keyboard's own thread (docs/native-progress.md, The mouse never waits). Every lane lives here and whatever
// decides where a move, click or key goes; nothing else does: no disk, no picture, no big message. The main thread may wait
// for this one (ask); this one only leaves things for the main one (tell), so there is no way for it to wait.
#pragma once
#include "lane.h"
#include <thread>

namespace td {

class Input {
public:
  explicit Input(Loop &main);
  ~Input(); // on the main thread; what's in ask's and post's functions goes before it
  Input(const Input &) = delete;
  Input &operator=(const Input &) = delete;

  Loop &loop() { return *loop_; } // for timers and sockets of input's; only from its own thread
  bool here() const { return std::this_thread::get_id() == thread_.get_id(); }

  void ask(const std::function<void()> &fn); // done when it returns
  void post(std::function<void()> fn) { loop_->post(std::move(fn)); } // to input's thread, from any, in order
  void tell(std::function<void()> fn) { main_.post(std::move(fn)); } // to the main thread, in order: the session, the settings, the window

  // A lane that ends on this thread, whoever lets go of it last. Everything else of it is for this thread too.
  LanePtr lane();

private:
  Loop &main_;
  const std::shared_ptr<Loop> loop_ = std::make_shared<Loop>(); // a lane let go late still has it
  std::thread thread_;
};

} // namespace td
