// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A program run for what it says (adb), as Node's execFile and spawn do it. A thread waits for each, so the engine never does.
#pragma once
#include "loop.h"
#include <optional>
#include <string>

namespace td {

class Program {
public:
  struct Result {
    int code = -1; // -1 too when it couldn't be started, was ended, or said too much
    std::string out, err; // err: when it said nothing there but failed, why in words
    int signal = 0; // what ended it, where there are signals
    bool started = false;
  };
  struct Options {
    int ms = 0; // ended after this long; 0: never
    std::optional<std::string> input; // else its stdin is empty
    bool hold = false; // its stdin stays open after that, until it ends
    size_t most = 8 * 1024 * 1024; // of each of the two
    std::function<void(const std::string &)> out, err; // each piece as it comes, instead of in the result
    bool flow = false; // out: not read on while much of it hasn't got there yet, nor while it's paused
    std::function<void()> drain; // most of what write() was given has gone
    std::string cwd; // "": ours
    std::optional<std::vector<std::string>> env; // "NAME=value", instead of ours
    std::function<void(int64_t)> up; // it runs: its pid
    bool ours[3] = {false, false, false}; // its stdin, stdout, stderr are our own: a terminal stays one
  };
  using Done = std::function<void(const Result &)>;

  // done: once, on the loop, never inside the call; not after the Program is deleted, which ends it if it still runs.
  Program(Loop &loop, const std::vector<std::string> &command, Options o, Done done);
  ~Program();
  Program(const Program &) = delete;
  Program &operator=(const Program &) = delete;
  void end(); // done still comes
  void letGo(); // hold: its stdin closes, once all it was given is written, and it may end by itself
  void write(std::string b); // hold: more for its stdin
  size_t waiting() const; // of that, what hasn't gone yet
  void pause(bool on); // flow
  void kill(); // end(), and no waiting for one that won't

  static std::string self(); // this program's file
  static bool alone(const std::vector<std::string> &command); // started and forgotten: it outlives us
  static bool aloneIn(const std::vector<std::string> &command, const std::string &cwd, const std::optional<std::vector<std::string>> &env);

  struct State;

private:
  std::shared_ptr<State> s_;
};

} // namespace td
