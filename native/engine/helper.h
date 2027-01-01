// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// {linux,windows}/helper.js: the program beside the engine that does what needs the system (the radio, …), one JSON object a
// line both ways. It's started again when it ends, less and less often while it can't run.
#pragma once
#include "child.h"
#include <map>

namespace td {

class Helper {
public:
  using Reply = std::function<void(const std::string &error, const Json &m)>; // error "": it worked
  struct Options {
    std::function<std::vector<std::string>()> command; // looked up at each start
    std::function<std::string()> canRun; // "" or why it can't work in this session
    std::function<void(const std::string &)> log;
  };
  Helper(Loop &loop, Options o) : loop_(loop), o_(std::move(o)) {}
  virtual ~Helper();
  Helper(const Helper &) = delete;
  Helper &operator=(const Helper &) = delete;

  virtual void start(); // machine.cpp has the service's in its place
  virtual void stop(); // it lets go of everything and ends
  virtual bool running() const { return bool(child_); }
  virtual bool send(const std::string &cmd, Json args = Json());
  virtual void request(const std::string &cmd, Json args, Reply done, int ms = kRequestMs); // done: never inside the call
  // The mouse's short way to it, from any thread (Child::quick); null: none.
  virtual Child::Quick quick() const { return child_ ? child_->quick() : nullptr; }
  const std::string &error() const { return error_; }

  bool composited() const { return composited_; } // X11: see-through windows can be drawn
  static constexpr int kRequestMs = 3000;
  std::vector<std::function<void(const std::string &name, const Json &m)>> onEvent;
  std::vector<std::function<void()>> onReady, onExit;

protected:
  virtual void ready(); // fullkvmhelper.h is in between
  virtual void event(const std::string &name, const Json &m);

private:
  struct Pending {
    Reply done;
    int timer;
  };
  void said(const Json &m);
  void gone();
  void failAll(const char *why);
  Loop &loop_;
  const Options o_;
  std::unique_ptr<Child> child_;
  std::map<int, Pending> pending_;
  std::string error_;
  int next_ = 1, fails_ = 0, again_ = 0;
  bool stopped_ = true, up_ = false, composited_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
