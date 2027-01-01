// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The engine's one thread: sockets, timers, and what other threads hand it. Everything in the engine runs here,
// so nothing needs a lock, as in the JavaScript one.
#pragma once
#include <atomic>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

namespace td {

struct Clock {
  virtual ~Clock() = default;
  virtual int64_t now() = 0; // Date.now()
  virtual int after(int ms, std::function<void()> fn) = 0; // setTimeout; the id is never 0
  virtual void cancel(int id) = 0;
};

class Loop final : public Clock {
public:
  Loop();
  ~Loop() override;
  Loop(const Loop &) = delete;
  Loop &operator=(const Loop &) = delete;

  int64_t now() override;
  int after(int ms, std::function<void()> fn) override;
  void cancel(int id) override;

  // fn(readable, writable) while fd is ready; an error or a hang-up counts as readable.
  void watch(int fd, bool write, std::function<void(bool, bool)> fn);
  void want(int fd, bool read, bool write);
  void unwatch(int fd);

  void post(std::function<void()> fn); // from any thread: runs soon, in order, never inside the caller
  void run();
  void stop(); // from any thread

private:
  struct Watch {
    bool read = true, write = false;
    std::function<void(bool, bool)> fn;
  };
  struct Timer {
    int id;
    std::function<void()> fn;
  };
  static int64_t steady();
  void wake(); // from any thread
  void slept();
  void timers();
  void posted();

  std::map<int, std::shared_ptr<Watch>> watches_;
  std::multimap<int64_t, Timer> timers_; // by when, then by who asked first
  int next_ = 0;
  std::mutex lock_;
  std::vector<std::function<void()>> posts_;
  std::atomic<std::thread::id> running_{}; // the thread that's in run()
  bool stop_ = false; // under lock_
  int wake_[2] = {-1, -1};
};

} // namespace td
