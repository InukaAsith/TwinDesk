// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files waiting to go, and the queue of what's sent: shared/outbox.js (what's kept, and for how long, is written there), with
// MeshOutbox of shared/filedrop-mesh.js: one list, each entry for its own device. Below it the Files page's list of everything
// on its way: TransferQueue of shared/transfers.js. The files are today's, so either app goes on with the other's.
// Files are looked at and the list is written on Disk's threads. engine/test/outbox.js holds it against today's.
#pragma once
#include "disk.h"
#include "partials.h"
#include "transfers.h"
#include <list>
#include <optional>

namespace td {

class Outbox {
public:
  struct File {
    std::string path, rel;
    double size = 0;
    int64_t mtime = -1; // ms, when it was looked at; -1: not known. Not kept
  };
  using Files = std::shared_ptr<const std::vector<File>>;
  using Paths = std::shared_ptr<const std::vector<std::string>>;
  struct Peer {
    std::string id, name;
  };
  struct Entry {
    std::string id, state, name, cont, peer, peerName, error; // state: "waiting", "paused", "stopped", "failed", "active"
    std::string batch; // active: what it goes as
    Files list; // planned already, or
    Paths paths; // as they were chosen
    double doneFiles = 0, doneBytes = 0, files = 0, bytes = 0, order = 0; // files, bytes: of the whole Send, 0: not known
    double at = 0;
    size_t count() const { return list ? list->size() : paths ? paths->size() : 0; }
  };
  enum class Went {
    Yes, // began() was called
    No, // the sender can't now
    Gone, // none of its files is there any more
    Changed, // it was paused or removed meanwhile
  };
  // device: "" for the one connected (the selected one, with several).
  struct Hooks {
    std::function<double()> hours; // Files › Keep files to send
    std::function<Peer(const std::string &device)> peer; // {}: not connected
    std::function<Peer(const std::string &device)> away; // several devices: a paired one that isn't connected now
    std::function<Peer()> paired; // for before any has connected since; may be missing
    std::function<std::vector<std::string>()> devices; // the connected ones, the selected one first; missing: the only one
    // Hands an entry to that device's sender. e without an id: Send files just now. wanted(): it's still to go.
    std::function<void(const std::string &device, const Entry &e, std::function<bool()> wanted, std::function<void(Went)> done)> send;
    std::function<void()> changed;
    std::function<int64_t()> now; // missing: the clock's
  };

  Outbox(Loop &loop, Disk &disk, std::string file, Hooks hooks); // "": in memory only
  ~Outbox();
  Outbox(const Outbox &) = delete;
  Outbox &operator=(const Outbox &) = delete;
  void flushArrivals(); // and all that's to be written is, when this comes back

  void connected(const std::string &device = {});
  // Files › Send files. "sent", "queued", or "": nothing to keep.
  void add(std::vector<std::string> paths, const std::string &device, std::function<void(const std::string &)> then = {});
  // A batch that didn't finish. why: "paused", "stopped", "cut", "failed". peer: {} for the one connected. "": nothing kept.
  std::string keep(std::vector<File> list, const std::string &why, const std::string &cont, const std::string &name, const Peer &peer, const std::string &batch, const std::string &error = {});
  // One starts to go; from: the entry it was.
  const Entry &began(const std::string &batch, Files list, const std::string &cont, const std::string &name, const Peer &peer, const std::string &from = {});
  void arrived(const std::string &batch, const std::string &rel);
  void ended(const std::string &batch); // all there, or cancelled

  const Entry *get(const std::string &id) const;
  std::vector<const Entry *> all() const; // in the order they go
  double rank(const std::string &batch) const;
  bool move(const std::string &id, const std::string &how); // "up", "down", "top"
  bool hold(const std::string &id);
  bool resume(const std::string &id);
  void remove(const std::string &id);
  void flush(const std::string &device = {});
  Json view();
  const Peer &last() const { return last_; }

  static std::string uuid(); // crypto.randomUUID()
  static std::string nameOf(const std::vector<std::string> &paths);

private:
  struct Writer;
  double now() const { return double(on_.now ? on_.now() : loop_.now()); }
  double keepMs() const;
  void load();
  void cutShort(Entry e, const std::map<std::string, std::set<std::string>> &got);
  static void count(Entry &e, double files, double bytes) { e.doneFiles += files, e.doneBytes += bytes; }
  void sort();
  void save();
  bool prune();
  void changed();
  Peer paired() const;
  void push(Entry e);
  std::string stopped(Entry e, const std::vector<File> &list, std::string why, const std::string &cont, std::string error);
  Entry *find(const std::string &id);
  void step(const std::string &device, const std::string &peer, double after);
  void write();
  void clear();

  Loop &loop_;
  Disk &disk_;
  const std::string file_;
  const Hooks on_;
  std::list<Entry> entries_; // by order
  std::list<Entry> going_;
  double order_ = 0;
  Peer last_;
  std::map<std::string, bool> flushing_; // by peer; true: once more
  std::string lines_; // of .arrived, to be written
  bool any_ = false;
  int timer_ = 0;
  std::shared_ptr<Writer> writer_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class TransferQueue {
public:
  struct Hooks {
    // The senders.
    std::function<void(const std::string &batch, const std::string &why)> pause; // "paused", "stopped"
    std::function<void(const std::string &batch)> cancel;
    std::function<void()> reorder;
    std::function<void(const std::string &peer, const std::string &root)> abandon;
    // The receivers, by the device whose files they take.
    std::function<bool(const std::string &from)> connected;
    std::function<void(const std::string &from, const std::string &root, const std::string &op)> ctl;
    std::function<void(const std::string &from, const std::string &root)> cancelIn;
    std::function<void(const std::string &path)> show, open;
  };
  TransferQueue(Transfers &tx, Outbox &outbox, Partials *partials, Hooks hooks) : tx_(tx), outbox_(outbox), partials_(partials), on_(std::move(hooks)) {}
  Json view() const;
  void act(const std::string &op, const std::string &id = {}); // the page's buttons

private:
  void each(const std::string &op);
  Transfers &tx_;
  Outbox &outbox_;
  Partials *const partials_;
  const Hooks on_;
};

} // namespace td
