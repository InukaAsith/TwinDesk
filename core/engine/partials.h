// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Half-received files that can go on: shared/partials.js (what's kept, where, and for how long is written there). The list
// is the same partials.json, the parts and their logs are the same files, so either app goes on with the other's.
// engine/test/partials.js holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <memory>
#include <set>
#include <unordered_map>

namespace td {

class Partials {
public:
  using Tops = std::vector<std::pair<std::string, std::string>>; // what a folder or file of the batch is called there -> here
  // A Send files batch that isn't finished: its folders, for the rest of it. tops and placed are the batch's own.
  struct Batch {
    std::string from, root, dir;
    std::shared_ptr<Tops> tops = std::make_shared<Tops>();
    std::shared_ptr<std::vector<std::string>> placed = std::make_shared<std::vector<std::string>>();
    std::string name, peerName, state, error;
    double files = 0, bytes = 0, filesDone = 0, moved = 0;
    bool ctl = false, live = false;
    int64_t at = 0;
  };
  class Part;
  struct Hooks {
    std::function<int64_t()> now; // ms, the clock's
    std::function<int64_t(const std::string &dir)> room; // bytes free, -1: can't say
  };

  // file: the list; "": in memory only.
  Partials(Loop &loop, std::string file, Hooks hooks, int64_t keepMs = 7 * 86400000LL);
  ~Partials() { save(), loop_.cancel(timer_), loop_.cancel(again_); }
  Partials(const Partials &) = delete;
  Partials &operator=(const Partials &) = delete;
  void save();

  static bool big(int64_t size); // a smaller file is sent again
  static Json pack(const std::set<int64_t> &segments); // [[first, last], …]
  static std::vector<int64_t> unpack(const Json &ranges, int64_t size); // anything odd in it: none
  static std::string fileId(const std::string &root, const std::string &rel); // the sender's id for a file
  // Why one failed: "full" (what there is goes), "here" (this disk), "" (the connection: the sender tries again).
  static std::string whyFailed(const std::string &message);

  // A file offered with rs {id, m}. null: not one that can go on, or it's coming already.
  std::unique_ptr<Part> offer(const std::string &from, const Json &rs, int64_t size, const std::string &final, const std::string &name, const std::string &root);
  std::string whole(const std::string &from, const Json &rs, int64_t size); // it came before, and the sender didn't hear: where it is
  void arrived(const std::string &from, const Json &rs, int64_t size, const std::string &final); // a small one came whole
  // A file goes to its place, until the answer is called. true from moving(): it is, and `then` is called later.
  std::function<void()> move(const std::string &from, const Json &rs);
  bool moving(const std::string &from, const Json &rs, std::function<void()> then);
  void forget(const std::string &from, const std::string &root); // cancelled
  std::set<std::string> paths() const; // ours, for places::sweep to leave
  void prune();
  bool fits(const std::string &dir, int64_t need, const std::string &but = {}); // but: a part's key

  Batch *batch(const std::string &from, const std::string &root);
  // What `set` doesn't touch stays as it was.
  Batch &keepBatch(const std::string &from, const std::string &root, const std::function<void(Batch &)> &set);
  void dropBatch(const std::string &from, const std::string &root);
  const std::vector<std::unique_ptr<Batch>> &batches() const { return batches_; } // the oldest first

private:
  struct Entry {
    std::string key, from, id, root, name, part, log, final, done, ino; // done: where it is
    int64_t size = 0, mtime = 0, at = 0;
  };
  using EntryPtr = std::shared_ptr<Entry>;
  struct Small {
    int64_t size, mtime;
    std::string path;
  };
  void load();
  void later();
  EntryPtr find(const std::string &key) const;
  bool read(const Entry &e, std::map<int64_t, std::string> &have) const;
  std::string landed(const EntryPtr &e);
  void done(const EntryPtr &e, const std::string &final);
  void drop(const std::string &key);

  Loop &loop_;
  const std::string file_;
  const Hooks on_;
  const int64_t keepMs_;
  std::vector<EntryPtr> parts_; // the oldest first
  std::vector<std::unique_ptr<Batch>> batches_;
  std::set<std::string> busy_, ours_; // being received; received in this run: their hashes needn't be read again
  std::vector<std::pair<std::string, Small>> small_;
  std::map<std::string, std::vector<std::function<void()>>> moves_;
  std::string saved_;
  int timer_ = 0, again_ = 0;
  void away(const std::string &path);
  std::vector<std::pair<std::string, int>> held_; // couldn't be removed, how often
};

// One file that comes in. Its receiver ends it with keep(), discard() or done().
class Partials::Part {
public:
  const std::string &key() const { return e_->key; }
  const std::string &tmp() const { return e_->part; }
  int64_t held() const; // bytes of it that are here
  Json accept() const { return Json{{"have", pack(segments())}}; } // for file.accept
  int64_t need() const; // bytes the disk must still have room for
  bool open(std::string &path, Json &rs); // makes it the first time, and says where the ranges are written
  void bad(const std::vector<int> &segments); // not what the sender has: they come again
  void keep() { if (!placing) let(); } // it stopped
  void discard();
  void done(const std::string &final); // it's in its place
  bool placing = false; // it's on its way there: it ends with done(), or with this off and keep()

private:
  friend class Partials;
  Part(Partials &all, EntryPtr e, std::map<int64_t, std::string> have, bool ours);
  std::set<int64_t> segments() const;
  void let();
  Partials &all_;
  const EntryPtr e_;
  std::map<int64_t, std::string> have_;
  const bool ours_;
};

} // namespace td
