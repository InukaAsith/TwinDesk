// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive's engine, shared/drive.js: one folder kept the same on every device that turns it on (docs/drive.md). The index, looking
// for what changed, merging what another device has, putting downloads in place. drivelink.h carries it over a session.
// It all runs on a thread of its own, one thing after the other; the index file is today's. engine/test/drive.js holds it against today's.
// Other than today's, on purpose: the folder is the one it started with (a look at another one would take everything for deleted), and
// a file the Trash doesn't take is left for later instead of ending the merge.
#pragma once
#include "json.h"
#include "loop.h"
#include <atomic>
#include <chrono>
#include <set>
#include <thread>
#include <unordered_map>

namespace td {

namespace plug { class Watcher; }

namespace drive {

inline constexpr const char *kTmp = ".twindesk";
using Counts = std::map<std::string, int64_t>; // device -> its changes to the file

struct Entry {
  std::string p, h, by; // h "": deleted
  int64_t s = 0;
  double m = 0;
  bool d = false;
  Counts v;
  Json json() const;
};
bool ignored(const std::string &name);
std::string cleanRel(const Json &rel); // "": bad
bool holdable(const std::string &rel, bool windows);
enum Order { Same, Newer, Older, Both };
Order cmp(const Counts &a, const Counts &b);
Counts merge(const Counts &a, const Counts &b);
Counts bump(Counts v, const std::string &me);
bool wins(const Entry &a, const Entry &b);
bool cleanEntry(const Json &e, Entry &out);
std::string conflictName(const std::string &rel, const std::string &who, int64_t t);

} // namespace drive

class Drive {
public:
  struct Cursor {
    std::string e; // the epoch
    int64_t n = 0;
  };
  struct Range {
    std::string e;
    int64_t from = 0, to = 0;
  };
  struct Pull { // a file to get
    std::string p, h;
    int64_t s = 0;
    double m = 0;
    drive::Entry entry;
    bool expect = false, echo = false;
    int64_t expectS = 0, expectM = 0;
    int from = 0;
  };
  struct Merged {
    std::vector<Pull> pulls;
    bool deferred = false; // something was left for later: only the same entry again settles it
  };
  struct Status {
    std::string state = "off", error;
    int64_t files = 0, bytes = 0, skipped = 0, conflicts = 0, lastSync = 0;
  };
  struct Hooks {
    std::string me, name, folder, index; // index: the file it's kept in
    // To the Trash or Recycle Bin; on the loop, then "" or why not, once, from any thread.
    std::function<void(const std::string &path, std::function<void(const std::string &why)>)> trash;
    bool watch = true;
    std::string platform; // win, mac, linux; "": this one
    std::function<int64_t()> now; // any thread; missing: the clock
    std::function<void()> change = [] {}; // status
    std::function<void(const std::string &)> log = [](const std::string &) {}; // on the loop
  };
  // What this device changed, for the others; the numbers they got. from, known: these paths came by that link just as they are now.
  using Changed = std::function<void(const std::vector<drive::Entry> &, const Range &, int from, const std::set<std::string> &known)>;

  Drive(Loop &loop, Hooks h);
  ~Drive(); // what it's doing is cut short; the index is written
  Drive(const Drive &) = delete;
  Drive &operator=(const Drive &) = delete;

  // Each once; `then` on the loop, not after it's deleted.
  void start(std::function<void(const std::string &why)> then = {}); // after the first look
  void scan(std::function<void()> then = {});
  void merge(Json remote, const std::string &peer, int from, std::function<void(Merged)> then);
  void adopt(Pull p, const std::string &tmp, std::function<void(bool)> then); // a download that's there: put in place, or thrown away
  void release(const Pull &p); // one that won't come

  std::vector<drive::Entry> entries(int64_t since = -1) const; // since: only what changed after that number
  Cursor cursor() const;
  std::string temp() const; // where a download goes first
  // The file while it's still the version with that hash; "": it isn't. opener: the same for any thread, and once this is gone.
  std::string open(const std::string &rel, const std::string &h, int64_t &size) const;
  using Opener = std::function<std::string(const std::string &rel, const std::string &h, int64_t &size)>;
  Opener opener() const;
  Status status() const;
  const std::string &root() const { return h_.folder; }

  int listen(Changed fn); // → what `from` is for this one
  void unlisten(int id) { listeners_.erase(id); }

private:
  struct Gate {
    std::mutex lock;
    const Drive *drive;
  };
  using Paths = std::set<std::string>;
  struct Known {
    drive::Entry e;
    int64_t seq = 0;
  };
  // On its thread.
  bool off() const { return over_; }
  bool stopped() const;
  void look(std::vector<drive::Entry> &changed);
  void doScan();
  Merged doMerge(const Json &remote, const std::string &peer, int from);
  std::string place(const Pull &p, const std::string &tmp); // "", or why not
  void load();
  void save();
  void saveSoon();
  void again(int ms); // another look then
  void watch();
  void put(const drive::Entry &e);
  void changed(const std::vector<drive::Entry> &l, int from = 0, Paths known = {});
  std::string trash(const std::string &path);
  std::string bin(const std::string &rel);
  void prune(std::string dir);
  bool keepAsConflict(const std::string &rel);
  bool unchanged(const drive::Entry &l) const;
  bool caseClash(const std::string &rel) const;
  std::string hash(const std::string &path) const;
  void state(const char *s);
  void tell();
  int64_t now() const;
  // Either.
  std::string abs(const std::string &rel) const;
  bool within(const std::string &rel) const;
  const drive::Entry *find(const std::string &rel) const;
  void post(std::function<void()> fn); // to its thread
  void back(std::function<void()> fn); // to the loop

  Loop &loop_;
  const Hooks h_;
  const bool win_, fold_;
  mutable std::mutex lock_; // what both threads look at: written on its thread only, but pending_
  std::vector<Known> list_; // in the order they came
  std::unordered_map<std::string, size_t> at_;
  std::map<std::string, std::string> disk_; // its name there, when that's written another way
  Paths skipped_;
  std::map<std::string, int> pending_;
  std::string epoch_;
  int64_t seq_ = 0;
  Status status_;
  std::atomic<bool> over_{false}, told_{false};

  std::map<int, Changed> listeners_;
  const std::shared_ptr<Gate> gate_ = std::make_shared<Gate>();
  int next_ = 0;
  bool loaded_ = false; // the index was read: it may be written
  std::chrono::steady_clock::time_point looked_{}; // when it last began to
  int saveTimer_ = 0, retry_ = 0, soon_ = 0;
  std::unique_ptr<plug::Watcher> watcher_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::shared_ptr<Loop> its_ = std::make_shared<Loop>();
  std::thread thread_;
};

} // namespace td
