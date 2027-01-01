// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Who sends the files: Send files, pastes the other side asked for, and what's dragged there. FileDrop is Windows' and Linux'
// (*/filedrop.js), FileSend the Mac's (mac/filesend.js): one for each device, one Outbox and one Transfers for all. FileSenders is
// all of them as one (shared/filedrop-mesh.js, mac/mesh/sendset.js). The bytes go as fast files (files.h), or as file.chunk
// messages. Files and folders are looked at, read and hashed on Disk's threads.
// engine/test/sending.js holds them against today's.
#pragma once
#include "files.h"
#include "outbox.h"
#include <unordered_map>
#include <unordered_set>

namespace td {

class FileSender {
public:
  // What paths come to, folders walked. Links are passed over.
  struct Plan {
    struct Item {
      std::string name;
      bool dir = false;
      double size = 0;
    };
    std::vector<Item> items; // as they were chosen
    std::vector<std::string> dirs;
    std::vector<Outbox::File> list; // every file, in the order they go
    double bytes = 0;
    bool there = false; // any of the paths is
    std::string name() const { return items.size() == 1 ? items[0].name : std::to_string(items.size()) + " items"; }
  };
  struct Sent {
    std::string batch, name; // batch "": nothing went
    double files = 0, bytes = 0;
    std::vector<Plan::Item> items;
  };
  // Fast files, as far as a sender goes: fast(a Files).
  struct Fast {
    std::function<bool()> usable, resumable;
    std::function<int(int64_t size)> parallelFor;
    std::function<void(const std::string &id, const std::string &path, int64_t size, Files::Bytes, Files::Done, const Json &rs)> send;
    std::function<void(const std::string &id)> cancel;
    std::function<Json(const std::string &id)> endFields;
  };
  static Fast fast(Files &f);

  struct Progress { // of a batch; done: over
    std::string batch, name, kind, error;
    int items = 0;
    double files = 0, bytes = 0, sent = 0;
    bool flick = false, done = false, ok = false;
  };
  // Any may be missing but send, connected and peer.
  struct Hooks {
    std::function<bool(const Json &)> send; // to the device; false: it couldn't
    std::function<bool()> connected;
    std::function<Outbox::Peer()> peer; // {}: none now
    std::function<const Fast *()> fast; // this session's, or null
    std::function<bool()> behind; // more than 1 MB waits on the session's socket
    std::function<bool()> slow; // through Bluetooth: an answer takes longer
    std::function<bool()> allowed; // Windows, Linux: Dropping files is on. The Mac: Drag files across the screen edge
    std::function<void()> changed; // what view() says
    std::function<void(const Progress &)> batch; // Windows, Linux: as it goes, and when it's over; the Mac: when it's over
    std::function<void()> awake; // bytes go: the computer stays awake
    std::function<void(const std::string &drag)> dragEnded; // the Mac
    std::function<void()> policy; // the Mac: drag.policy came
  };

  // device: what outbox knows it by, "" with a single one. disk, tx and outbox outlive this.
  FileSender(Loop &loop, Disk &disk, Transfers &tx, Outbox &outbox, std::string device, Hooks hooks) : loop_(loop), disk_(disk), tx_(tx), outbox_(outbox), device_(std::move(device)), on_(std::move(hooks)) {}
  virtual ~FileSender() = default;
  FileSender(const FileSender &) = delete;
  FileSender &operator=(const FileSender &) = delete;

  // ---- from the device
  virtual void message(const Json &m) = 0; // file.accept, .refuse, .done, .cancel, files.done, files.ctl, drag.end, drag.policy
  void connected() { outbox_.connected(device_); } // after the session is set up
  virtual void closed() = 0; // the session ended

  // ---- from the app
  // For fclip: what would go. On a Disk thread it can be called as it is: plan(paths).
  virtual Plan plan(const std::vector<std::string> &paths) const = 0;
  void plan(std::vector<std::string> paths, std::function<void(const Plan &)> then); // no items: nothing can go
  // kind "send", or "paste": the other side asked for it, batch is the fclip id; "backup". batch "": a new one.
  void sendBatch(std::vector<std::string> paths, const std::string &kind, std::string batch, std::function<void(const Sent &)> then);
  void send(std::vector<std::string> paths, std::function<void(const std::string &)> then = {}) { outbox_.add(std::move(paths), device_, std::move(then)); } // now, or once it's connected
  void hand(const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done); // for Outbox::Hooks::send
  bool pause(const std::string &batch, const std::string &why = "paused"); // or "stopped"
  virtual bool cancelBatch(const std::string &batch) = 0;
  virtual void cancel() = 0; // all of it
  virtual void reorder() = 0; // the outbox's order changed
  void abandon(const std::string &root); // what's there of a batch that waited here goes
  bool has(const std::string &batch) const { return find(batch) != nullptr; }
  virtual Json view() const = 0;

protected:
  struct Batch {
    std::string id, kind, name, cont, error;
    int items = 0;
    double files = 0, bytes = 0, sent = 0;
    bool flick = false;
    int64_t at = 0;
    Outbox::Files list;
    std::unordered_set<std::string> arrived; // by rel
    const std::string &root() const { return cont.empty() ? id : cont; }
  };
  using BatchPtr = std::shared_ptr<Batch>;
  struct Error {
    std::string message, key, refused; // key: the app says it in the person's language
    bool final = false;
  };
  static Error local(const std::string &s) { return {s, s}; }

  BatchPtr find(const std::string &batch) const;
  BatchPtr take(const std::string &batch); // out of the list
  Sent queue(Outbox::Files list, const std::string &kind, const std::string &batch, const std::string &name, int items, const std::string &cont, const std::string &from);
  virtual void queued(const BatchPtr &b) = 0; // its files go
  virtual void endBatch(const BatchPtr &b, const Json &how) = 0; // out of here, and the other side is told: file.cancel with how
  bool keepRest(const Batch &b, const std::string &why, const std::string &error = {});
  void ctl(const Json &m);
  void over(const std::string &batch, const std::string &state, const std::string &error = {});
  void fileCancel(const std::string &id, const Batch *b, const Json &how);
  const Fast *fast() const { return on_.fast ? on_.fast() : nullptr; }
  Outbox::Peer peer() const { return on_.peer(); }
  virtual double most() const = 0; // bytes, of one file
  Progress progress(const Batch &b, bool done = false, bool ok = false) const;

  // A file as file.chunk messages. go(): asked before each; false ends it there, without done. strict: one that can't be sent is an error.
  struct Chunks;
  void chunks(const std::string &id, const std::string &path, int waitMs, bool strict, std::function<bool()> go, std::function<void(double)> sent, std::function<void(const std::string *error, const std::string &sha)> done);
  void chunks(const std::shared_ptr<Chunks> &c);
  void feed(const std::shared_ptr<Chunks> &c);
  void look(const std::string &path, std::function<void(const Outbox::File &)> then); // size -1: it can't be read

  Loop &loop_;
  Disk &disk_;
  Transfers &tx_;
  Outbox &outbox_;
  const std::string device_;
  const Hooks on_;
  std::vector<BatchPtr> batches_; // the first first
  uint64_t session_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);

private:
  std::set<std::string> planning_;
};

// Windows and Linux. A file is offered once there's room for it, and counts until the other side has it.
class FileDrop final : public FileSender {
public:
  struct Drag {
    std::string id; // "": nothing can go
    Plan plan;
  };
  using FileSender::FileSender;
  ~FileDrop() override;

  void message(const Json &m) override;
  void closed() override;
  using FileSender::plan;
  Plan plan(const std::vector<std::string> &paths) const override { return planOf(paths); }
  static Plan planOf(const std::vector<std::string> &paths);
  bool cancelBatch(const std::string &batch) override;
  void cancel() override;
  void reorder() override;
  Json view() const override;

  // Dropped on Monitor 2 (at: where, 0…1, null: not known), or dragged over the edge the old way (release: they go where
  // the pointer is when the button comes up).
  void drop(std::vector<std::string> paths, const Json &at, bool release);
  // A drag over the edge: planned first; begin() once the other side has the pointer.
  void prepareDrag(std::vector<std::string> paths, std::function<void(Drag)> then);
  void begin(const Drag &d);
  void cancelRelease(); // the pointer went home before the button came up

  Json last; // the newest result, for the page
  const std::deque<Json> &sent() const { return sent_; } // the finished ones, newest first
  void clear() { sent_.clear(), last = Json(); }

private:
  struct File;
  struct Job {
    std::string path, rel, batch, kind, drag;
    double size = 0;
    Json at;
    bool release = false;
    int index = 0, count = 0, tries = 0;
    double best = -1;
    std::shared_ptr<File> file;
  };
  using JobPtr = std::shared_ptr<Job>;
  struct File { // on its way
    std::string id, name, batch, drag, error;
    double size = 0, sent = 0;
    int index = 0, count = 0;
    bool release = false, sending = false, yielded = false, cancelled = false, looked = false;
    int64_t mtime = -1;
    Json rs; // it can go on: {key, have}
    int64_t shown = 0;
  };
  using FilePtr = std::shared_ptr<File>;
  struct Waiter {
    std::vector<std::string> types;
    int timer = 0;
    uint64_t n = 0; // which came first
    std::function<void(const Json &)> answer;
    std::function<void(const Error &)> fail;
  };

  void queued(const BatchPtr &b) override;
  void endBatch(const BatchPtr &b, const Json &how) override;
  double most() const override;
  void sortQueue();
  void drain(const std::function<bool(const Job &)> &out); // of the queue
  void next();
  void run(const JobPtr &j);
  void offer();
  void offer(const JobPtr &j);
  void accepted(const JobPtr &j, const Json &offered, const Json &a);
  void old(const JobPtr &j);
  void ended(const JobPtr &j, const std::string &sha);
  void end(const JobPtr &j, const std::string &sha);
  void went(const JobPtr &j);
  void failed(const JobPtr &j, const Error &e);
  bool again(const JobPtr &j, const Error &e);
  void slot(); // one less is on its way
  bool active(const FilePtr &f) const { return std::find(active_.begin(), active_.end(), f) != active_.end(); }
  std::optional<Error> check(const File &f) const;
  void leave(const FilePtr &f);
  void arrived(const JobPtr &j);
  void moved(const JobPtr &j, double n, bool show, bool held = false);
  void request(const JobPtr &j, const Json &m, std::vector<std::string> types, int ms, std::function<void(const Json &)> then);
  void reject(const std::string &id, const Error &e);
  void answer(const Json &m);
  void stop(const FilePtr &f); // it ends here
  void cancelWhere(const std::function<bool(const File &)> &which);
  void settle(const BatchPtr &b, bool ok, const std::string &error);
  void batchDone(const std::string &batch, bool ok, const Json &where);
  void dragEnd(const Json &m);
  void stopDrag(const std::string &drag, bool tell);
  void report(const std::string &name, bool ok, const std::string &text, const std::string &key, const Json &vars = {}, int items = 0);
  void changed() { if (on_.changed) on_.changed(); }

  std::deque<JobPtr> queue_, looking_; // looking_: they're looked at, and offered in this order
  std::vector<FilePtr> active_;
  FilePtr current_; // the newest of them, for the view
  std::map<std::string, Waiter> waiters_;
  std::string drag_, dragName_; // whose files are being sent
  int dragItems_ = 0, sending_ = 0;
  uint64_t drops_ = 0, asked_ = 0;
  int64_t shownAt_ = INT64_MIN / 2;
  std::deque<Json> sent_;
  bool nextLater_ = false;
};

// The Mac. Every file of a batch is offered at once; a few go at a time.
class FileSend final : public FileSender {
public:
  using Recent = std::shared_ptr<std::deque<Json>>; // {name, size, at, ok, where or error}, newest first
  FileSend(Loop &loop, Disk &disk, Transfers &tx, Outbox &outbox, std::string device, Hooks hooks, Recent recent = {});
  ~FileSend() override;

  void message(const Json &m) override;
  void opened(); // a session starts: before connected()
  void closed() override; // and there's no other
  using FileSender::plan;
  Plan plan(const std::vector<std::string> &paths) const override { return planOf(paths); }
  static Plan planOf(const std::vector<std::string> &paths);
  bool cancelBatch(const std::string &batch) override;
  void cancel() override; // but not a drag
  void reorder() override;
  Json view() const override;

  bool peerDrag() const { return peerDrag_; } // it takes drags over the edge; true until it says
  void sendPolicy();
  std::string startDrag(const Plan &p, std::string drag = {}); // right after kvm.take. The drag's id
  void cancelDrag(const std::string &drag, bool tell); // tell: it went home before the drop
  void forgetDrag(const std::string &drag); // it came back here with the button down: not listed
  bool hasDrag(const std::string &drag) const;
  const Recent &recent() const { return recent_; }
  void clearRecent();

private:
  enum class State { New, Offered, Accepted, Sending };
  struct File {
    std::string id, name, path, rel, batch, drag, tid;
    double size = 0, sent = 0, shown = 0, best = -1;
    State state = State::New;
    int index = 0, count = 0, tries = 0;
    bool sending = false;
    int64_t mtime = -1;
    Json rs;
    uint64_t n = 0;
  };
  using FilePtr = std::shared_ptr<File>;
  struct Drag {
    std::string id, name;
    double bytes = 0;
  };

  void queued(const BatchPtr &b) override;
  void endBatch(const BatchPtr &b, const Json &how) override;
  double most() const override { return INFINITY; }
  FilePtr find(const std::string &id) const;
  bool here(const FilePtr &f, const std::string &id) const { return find(id) == f; } // and it wasn't offered anew
  std::vector<FilePtr> all() const;
  void add(const FilePtr &f); // under a new id, to be offered
  void drop(const FilePtr &f);
  void offers();
  void offer(const FilePtr &f);
  void accepted(const FilePtr &f, const Json &m);
  void arrived(const FilePtr &f, const BatchPtr &b);
  double rank(const FilePtr &f) const { return f && !f->batch.empty() ? outbox_.rank(f->batch) : 0; }
  void sortReady();
  void next();
  void pump(const FilePtr &f);
  void quick(const FilePtr &f);
  void old(const FilePtr &f);
  void sentAll(const FilePtr &f, const std::string &sha, bool fields);
  void slot();
  void again(const FilePtr &f, const std::string &why, bool tell);
  void finish(const FilePtr &f, bool ok, const std::string &info);
  void forget(const std::string &batch);
  void batchDone(const std::string &batch, bool ok, bool cancelled, const Json &where);
  void dragEnd(const std::string &drag, const std::string &result, const Json &where);
  void remember(Json r);
  std::string other() const;
  void changed(); // at most 4 times a second

  bool peerDrag_ = true;
  std::map<uint64_t, FilePtr> files_; // the first offered first
  std::unordered_map<std::string, uint64_t> byId_;
  std::deque<FilePtr> toOffer_, ready_; // ready_: accepted, in that order
  std::vector<Drag> drags_;
  Recent recent_;
  int pumping_ = 0, changeTimer_ = 0;
  bool changeLater_ = false, offering_ = false, nextLater_ = false;
  uint64_t n_ = 0;
};

// Several devices.
class FileSenders {
public:
  struct Hooks {
    std::function<std::string()> selected; // "": none
    std::function<std::string()> partner; // the device the pointer is with, while we drive it
  };
  explicit FileSenders(Hooks hooks) : on_(std::move(hooks)) {}
  FileSender &add(const std::string &device, std::unique_ptr<FileSender> s); // kept when the device goes
  FileSender *find(const std::string &device) const;
  FileSender *selected() const { return find(on_.selected ? on_.selected() : ""); }
  FileSender *partner() const;
  std::vector<FileSender *> all() const;
  template <class T> std::vector<T *> each() const {
    std::vector<T *> l;
    for (auto *s : all()) if (auto *t = dynamic_cast<T *>(s)) l.push_back(t);
    return l;
  }

  void hand(const std::string &device, const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done); // Outbox::Hooks::send
  bool pause(const std::string &batch, const std::string &why = "paused");
  bool cancelBatch(const std::string &batch);
  void reorder() { for (auto *s : all()) s->reorder(); }
  void cancel() { for (auto *s : all()) s->cancel(); }
  void abandon(const std::string &peer, const std::string &root) { if (auto *s = find(peer)) s->abandon(root); }
  Json view(Outbox &outbox) const;
  static Json macView(Outbox &outbox, const std::vector<FileSend *> &units, const FileSend *selected);

private:
  const Hooks on_;
  std::vector<std::pair<std::string, std::unique_ptr<FileSender>>> all_;
};

} // namespace td
