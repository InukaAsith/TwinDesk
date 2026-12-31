// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A system's clipboard on a thread of its own: another program that's slow to hand over what it copied, or a big
// picture, holds up neither the mouse nor anything else of the engine. Questions go there and answers come back in order.
#pragma once
#include "board.h"
#include <future>
#include <thread>

namespace td {

class Apart final : public Board {
public:
  using Copied = std::function<void(const Clip::Copy &)>;
  using Log = std::function<void(std::string)>;
  using Make = std::function<std::unique_ptr<Board>(Loop &, Copied, Log)>; // the board: made, asked and ended on that thread

  Apart(Loop &loop, Copied copied, Log log, const Make &make) : away_(std::make_shared<Away>()) {
    away_->loop = &loop;
    const Copied told = back(std::move(copied));
    const Log said = back(log ? std::move(log) : [](const std::string &) {});
    std::promise<Loop *> ready;
    auto its = ready.get_future();
    thread_ = std::thread([&ready, make, told, said] {
      Loop l;
      const auto b = make(l, told, said);
      board() = b.get();
      ready.set_value(&l);
      l.run();
      board() = nullptr;
    });
    its_ = its.get();
  }
  ~Apart() override {
    {
      std::lock_guard<std::mutex> g(away_->lock);
      away_->loop = nullptr;
    }
    its_->stop();
    thread_.join();
  }

  void text(std::function<void(std::optional<std::string>)> fn) override { ask(&Board::text, back(std::move(fn))); }
  void remoteText(std::function<void(std::optional<std::string>)> fn) override { ask(&Board::remoteText, back(std::move(fn))); }
  void formats(std::function<void(std::vector<std::string>)> fn) override { ask(&Board::formats, back(std::move(fn))); }
  void files(std::function<void(bool)> fn) override { ask(&Board::files, back(std::move(fn))); }
  void info(std::function<void(Info)> fn) override { ask(&Board::info, back(std::move(fn))); }
  void picture(std::function<void(Look)> fn) override { ask(&Board::picture, back(std::move(fn))); }
  void putText(const std::string &s, std::function<void(bool)> fn) override { ask(&Board::putText, s, back(std::move(fn))); }
  void putPicture(Look p, std::function<void(bool)> fn) override { ask(&Board::putPicture, std::move(p), back(std::move(fn))); }
  void putFiles(const std::string &s, std::function<void(bool)> fn) override { ask(&Board::putFiles, s, back(std::move(fn))); }
  void decode(Bytes png, std::function<void(Look)> fn) override { ask(&Board::decode, std::move(png), back(std::move(fn))); }
  void watch(bool on) override { ask(&Board::watch, on); }

private:
  struct Away { // the way back, until we're gone
    std::mutex lock;
    Loop *loop = nullptr;
  };
  static Board *&board() {
    thread_local Board *b = nullptr;
    return b;
  }
  template <class M, class... A> void ask(M what, A... a) {
    its_->post([what, l = std::make_tuple(std::move(a)...)] {
      if (board()) std::apply([&](const auto &...x) { (board()->*what)(x...); }, l);
    });
  }
  template <class... A> std::function<void(A...)> back(std::function<void(A...)> fn) {
    return [away = away_, fn = std::move(fn)](A... a) {
      std::lock_guard<std::mutex> g(away->lock);
      if (away->loop) away->loop->post([away, fn, l = std::make_tuple(std::decay_t<A>(a)...)] {
        if (away->loop) std::apply(fn, l); // only this thread takes it away
      });
    };
  }

  std::shared_ptr<Away> away_;
  std::thread thread_;
  Loop *its_ = nullptr;
};

} // namespace td
