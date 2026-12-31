// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Work for the disk, one piece after another on a thread of its own, made with the first. What a piece returns runs on the loop.
#pragma once
#include "loop.h"
#include <condition_variable>
#include <deque>
#include <thread>

namespace td {

class InOrder {
public:
  using Job = std::function<std::function<void()>()>;
  explicit InOrder(Loop *loop) : loop_(loop) {} // null: at once, where it's asked (tests with a clock of their own)
  ~InOrder() { // what was asked for is done first
    if (!thread_.joinable()) return;
    {
      std::lock_guard<std::mutex> g(lock_);
      over_ = true;
    }
    wake_.notify_one();
    thread_.join();
  }
  InOrder(const InOrder &) = delete;
  InOrder &operator=(const InOrder &) = delete;

  void run(Job job) {
    if (!loop_) {
      if (const auto then = job()) then();
      return;
    }
    {
      std::lock_guard<std::mutex> g(lock_);
      jobs_.push_back(std::move(job));
    }
    if (!thread_.joinable()) thread_ = std::thread([this] { work(); });
    wake_.notify_one();
  }

private:
  void work() {
    for (std::unique_lock<std::mutex> g(lock_);;) {
      wake_.wait(g, [&] { return over_ || !jobs_.empty(); });
      if (jobs_.empty()) return;
      Job job = std::move(jobs_.front());
      jobs_.pop_front();
      g.unlock();
      if (auto then = job()) loop_->post(std::move(then));
      job = nullptr;
      g.lock();
    }
  }
  Loop *const loop_;
  std::mutex lock_;
  std::condition_variable wake_;
  std::deque<Job> jobs_;
  bool over_ = false;
  std::thread thread_;
};

} // namespace td
