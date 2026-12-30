// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pictures opened, made smaller and written on a thread of their own, for the clipboards of Linux: a big one takes a
// second, and a program that pastes ours meanwhile has to get it at once. Asked, and answering, on the loop's thread.
#pragma once
#include "board.h"
#include "png.h"
#include <cmath>
#include <deque>
#include <thread>

namespace td {

class Opener {
public:
  using Look = Board::Look;
  explicit Opener(Loop &l) : away_(new Away{{}, &l}) {}
  ~Opener() {
    if (thread_.joinable()) thread_.join();
    std::lock_guard<std::mutex> g(away_->lock);
    away_->loop = nullptr;
  }

  // The same file read again: the same answer. small: as much as may be sent (pngOf); if not, all of it.
  void open(Board::Bytes file, bool small, std::function<void(Look)> fn) {
    if (file->empty()) return fn(nullptr);
    if (small && look_ && *file == *file_) return fn(look_);
    waiting_.push_back({std::move(file), small, std::move(fn)});
    if (waiting_.size() == 1) next();
  }

private:
  struct Away { // what the thread may hold on to
    std::mutex lock;
    Loop *loop;
  };
  struct Open {
    Board::Bytes file;
    bool small;
    std::function<void(Look)> fn;
  };
  void next() {
    if (thread_.joinable()) thread_.join(); // it has told us already: at its end
    thread_ = std::thread([away = away_, file = waiting_.front().file, small = waiting_.front().small, this] {
      Look p;
      if (auto b = png::open(*file)) {
        const std::string how = png::look(*b), little = png::thumb(*b);
        std::string s = png::write(*b, !small);
        for (int n = 0; small && s.size() > clip::kMaxPicture && n < 5; n++) {
          const double nw = std::max(1.0, std::round(b->w * std::sqrt(double(clip::kMaxPicture) / double(s.size())) * 0.9));
          b = png::sized(*b, unsigned(nw), unsigned(std::max(1.0, std::floor(nw * b->h / b->w))));
          s = png::write(*b);
        }
        p = std::make_shared<const Board::Picture>(Board::Picture{small && s.size() > clip::kMaxPicture ? "" : std::move(s), double(b->w), double(b->h), how, little});
      }
      std::lock_guard<std::mutex> g(away->lock);
      if (away->loop) away->loop->post([away, p, this] {
        if (!away->loop) return; // we're gone: both on this thread
        const Open o = std::move(waiting_.front());
        waiting_.pop_front();
        if (o.small) file_ = o.file, look_ = p;
        if (!waiting_.empty()) next();
        o.fn(p);
      });
    });
  }

  std::shared_ptr<Away> away_;
  std::thread thread_;
  std::deque<Open> waiting_; // the first one is being opened
  Board::Bytes file_; // the last one opened
  Look look_;
};

} // namespace td
