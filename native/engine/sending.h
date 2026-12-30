// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The files we send: {windows,linux}/filedrop.js, as batches: Send files ("send") and what the other side asked for ("paste",
// "rezume", "backup"). An offer for each file, then its bytes through Files (files.h), or as file.chunk on the session; its
// SHA-256 in file.end, and file.done says it's there. What's dragged across the edge comes with the crossing itself.
// Folders are walked and files are looked at and read on Disk threads: the loop, and so the pointer, never waits for a disk.
#pragma once
#include "files.h"
#include "outbox.h"
#include "transfers.h"
#include <deque>

namespace td {

class Sending {
public:
  struct Hooks {
    std::function<bool(const Json &)> send; // to the device
    std::function<std::optional<Outbox::Who>()> peer; // the one connected
    std::function<bool()> ble;
    std::function<int64_t()> backlog; // bytes waiting on the session's socket
    std::function<void()> changed;
    std::function<void(const std::string &)> log;
  };
  struct Plan { // what a set of paths would send
    struct Top {
      std::string name;
      bool dir = false;
      double size = 0;
    };
    std::vector<Top> items;
    std::vector<std::string> dirs;
    std::vector<Outbox::Item> list;
    double bytes = 0;
  };
  static Plan plan(const std::vector<std::string> &paths); // reads the disk: on a thread

  Sending(Loop &loop, Disk &disk, Files &files, Transfers &tx, Outbox &outbox, Hooks hooks);
  ~Sending();
  Sending(const Sending &) = delete;
  Sending &operator=(const Sending &) = delete;

  void connected();
  void closed();
  void message(const Json &m); // file.accept, .refuse, .done, .cancel, files.done, files.ctl

  void send(const std::vector<std::string> &paths); // Send files: now, or kept for the device last connected
  void batch(const std::vector<std::string> &paths, const std::string &kind, const std::string &id, std::function<void(bool went)> then = {});
  void go(const Outbox::Entry &e); // one that waited
  bool pause(const std::string &batch, const std::string &why = "paused"); // "stopped"
  bool cancelBatch(const std::string &batch);
  bool going(const std::string &batch) const { return find(batch) != nullptr; }
  void cancel(); // everything
  void abandon(const std::string &peer, const std::string &root); // what waited was removed: what's there of it goes too
  void reorder(); // the outbox's order changed
  Json view();
  void clear() { sent_.clear(), last_ = Json(); }

private:
  struct Cur;
  struct Job;
  struct Batch;
  struct Reader;
  using CurPtr = std::shared_ptr<Cur>;
  using JobPtr = std::shared_ptr<Job>;
  using BatchPtr = std::shared_ptr<Batch>;
  struct Fail {
    std::string message, refused;
    bool final = false;
    Json vars{};
  };
  template <class F> void work(std::function<F()> job, std::function<void(F)> then) { // on a Disk thread, then here
    disk_.run([job = std::move(job), then = std::move(then), alive = alive_]() -> std::function<void()> {
      auto r = std::make_shared<F>(job());
      return [r, then, alive] { if (*alive) then(std::move(*r)); };
    });
  }
  BatchPtr find(const std::string &batch) const;
  bool active(const CurPtr &c) const { return std::find(active_.begin(), active_.end(), c) != active_.end(); }
  void queue(const std::vector<Outbox::Item> &list, const std::string &kind, const std::string &batch, const std::string &name, int items, const std::string &cont, const std::string &from);
  void sortQueue();
  void next();
  void run(const JobPtr &job);
  void offer(const CurPtr &c);
  void wait(const CurPtr &c, std::vector<std::string> types, int ms, std::function<void(const Json &)> go);
  void accepted(const CurPtr &c, const Json &a);
  void chunks(const CurPtr &c);
  void pump(const CurPtr &c, const std::shared_ptr<Reader> &r);
  void ending(const CurPtr &c, const std::string &sha);
  void moved(const CurPtr &c, int64_t n, bool held = false);
  void arrived(const CurPtr &c);
  void settle(const CurPtr &c, const Fail *f);
  void fail(const CurPtr &c, std::string message) { const Fail f{std::move(message), {}}; settle(c, &f); }
  bool again(const JobPtr &job, const CurPtr &c, const Fail &f);
  void stop(const CurPtr &c);
  void drop(const std::string &batch); // out of our lists
  void endBatch(const std::string &batch, Json how);
  void over(const std::string &batch, const std::string &state, const std::string &error = {});
  bool keepRest(const std::string &batch, const Batch &b, const std::string &why, const std::string &error = {});
  void settleBatch(const std::string &batch, const Batch &b, bool ok, const std::string &error);
  void batchDone(const Json &m);
  void ctl(const Json &m);
  void report(const std::string &name, bool ok, const std::string &text, const std::string &key, Json vars = {}, int items = 0);

  Loop &loop_;
  Disk &disk_;
  Files &files_;
  Transfers &tx_;
  Outbox &outbox_;
  const Hooks on_;
  bool up_ = false;
  std::deque<JobPtr> queue_;
  int sending_ = 0;
  std::vector<CurPtr> active_; // the first to start first
  std::vector<std::pair<std::string, BatchPtr>> batches_;
  Json last_;
  std::deque<Json> sent_;
  int64_t shown_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
