// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files that wait to go, and the queue of what's sent: shared/outbox.js (what waits, and for how long, is written there). The
// list is the same outbox.json with its .arrived beside it, so either app goes on with the other's. What an entry's paths are
// is looked up away from the loop, so flush() asks for each (Hooks::go), and began() takes it from the list.
// engine/test/outbox.js holds it against today's.
#pragma once
#include "disk.h"
#include "json.h"
#include <map>
#include <optional>
#include <set>

namespace td {

class Outbox {
public:
  struct Who {
    std::string id, name;
  };
  struct Item {
    std::string path, rel;
    double size = 0;
  };
  struct Entry {
    std::string id, state, name, cont, peer, peerName, error, batch; // state: "waiting", "paused", "stopped", "failed", "active"
    bool planned = false; // list says which files; else paths what was sent
    std::vector<Item> list;
    std::vector<std::string> paths;
    double files = 0, bytes = 0, doneFiles = 0, doneBytes = 0, order = 0;
    int64_t at = 0;
    bool counted = false, asked = false; // asked: go() has it
  };
  struct Hooks {
    std::function<int64_t()> now; // the clock's ms
    std::function<double()> hours; // settings.files.outboxHours
    std::function<std::optional<Who>()> peer; // the one connected
    std::function<std::optional<Who>()> paired; // before any has connected; may be missing
    std::function<void(const Entry &)> go; // it can go now: began(…, its id), left() or gone()
    std::function<void()> changed;
    std::function<std::string()> id;
  };

  // file: "": in memory only. disk: missing: written at once (tests).
  Outbox(Clock &clock, Disk *disk, std::string file, Hooks hooks);
  ~Outbox(); // what was to be written is
  Outbox(const Outbox &) = delete;
  Outbox &operator=(const Outbox &) = delete;

  void connected(); // a device: it's remembered, and what waits for it goes
  bool wait(const std::vector<std::string> &paths); // for the device last connected; false: not kept
  void flush();
  void left(const std::string &id) { if (Entry *e = waiting(id)) e->asked = false; } // it can't go now
  void gone(const std::string &id) { remove(id); } // none of its files is there any more

  // A Send files batch starts to go. from: the entry it was, which keeps its place; false: it doesn't wait any more.
  bool began(const std::string &batch, std::vector<Item> list, const std::string &cont, const std::string &name, const std::optional<Who> &peer, const std::string &from = {});
  const Entry *going(const std::string &batch) const;
  void arrived(const std::string &batch, const std::string &rel);
  void ended(const std::string &batch); // all there, or cancelled
  // A batch that didn't finish; list: what didn't arrive. why: "paused", "stopped", "cut", "failed". → true: it's kept
  bool keep(const std::string &batch, const std::vector<Item> &list, std::string why, const std::string &cont, std::string error = {});

  const Entry *get(const std::string &id) const;
  std::vector<const Entry *> all() const; // as they go
  double rank(const std::string &batch) const { const Entry *e = going(batch); return e ? e->order : 0; }
  bool move(const std::string &id, const std::string &how); // "up", "down", "top"
  bool hold(const std::string &id);
  bool resume(const std::string &id);
  void remove(const std::string &id);
  Json view(); // the older list of the page
  const std::optional<Who> &last() const { return last_; }
  void save(); // now

private:
  Entry *waiting(const std::string &id);
  int64_t keepMs() const;
  void load();
  bool prune();
  void sort();
  void push(Entry e);
  void changed();
  void write();
  std::string text() const;
  static void count(Entry &e, const std::vector<Item> &list);
  void append();
  void clearArrivals();

  Clock &clock_;
  Disk *const disk_;
  const std::string file_, arrivals_;
  const Hooks on_;
  std::vector<Entry> entries_;
  std::vector<Entry> going_; // the first to start first
  std::optional<Who> last_;
  double order_ = 0;
  bool writing_ = false, again_ = false; // a write is on its way; another one after it
  std::string lines_; // arrivals not written yet
  int timer_ = 0;
  bool any_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
