// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The files a device sends: windows/filerecv.js, linux/filerecv.js and mac/drop.js, with shared/recv-batches.js,
// shared/flick-land.js and shared/asked-send.js. Why each thing is as it is, is written there; where the three differ, `Os`
// says which this is, so each can be tested on any.
//   file.offer {drop: 'send' | 'paste' | 'rezume' | 'backup'}: a batch, every file with its `rel` path, straight into a folder
//   {drop: 'release'}: files dragged across the edge wait until the button comes up here
//   {drop: 'point'}, {drop: 'drag'}: the Mac only
// Bytes are written and hashed on a Disk thread, and a finished file goes to its place on one: nothing here waits for a disk
// but making a file. Nothing is written over (places.h). engine/test/receive.js holds it against today's three.
#pragma once
#include "disk.h"
#include "files.h"
#include "partials.h"
#include "places.h"
#include "transfers.h"
#include <list>
#include <unordered_map>

namespace td {

// Photos › Save and Files › Save come back as an ordinary Send: with Take files off, one is taken all the same, from the
// connection that was asked (the Mac; shared/asked-send.js says what this is and isn't).
class AskedSends {
public:
  // A connection that's open and signed in, by a number no other one ever gets. 0: none.
  struct From {
    uint64_t conn = 0;
    std::string device;
  };
  AskedSends(Clock &clock, std::function<bool(uint64_t conn)> open) : clock_(clock), isOpen_(std::move(open)) {}
  ~AskedSends() { clear(); }
  AskedSends(const AskedSends &) = delete;
  AskedSends &operator=(const AskedSends &) = delete;

  bool grant(const From &f, int ms = 120000);
  bool allow(const From &f, const Json &m);
  void take(const std::string &batch) { if (conn_ && batch_.empty()) batch_ = batch; }
  void finish(const std::string &batch, const std::string &cont) { if (conn_ && !batch_.empty() && (batch_ == batch || (!cont.empty() && batch_ == cont))) clear(); }
  void release(uint64_t conn) { if (conn_ && conn == conn_) clear(); } // it was stopped, forgotten or replaced
  void clear();
  uint64_t grantId() const { return conn_ ? n_ : 0; }

private:
  Clock &clock_;
  const std::function<bool(uint64_t)> isOpen_;
  uint64_t conn_ = 0, n_ = 0;
  std::string device_, batch_;
  int64_t until_ = 0;
  int timer_ = 0;
};

class Receive {
public:
  enum class Os { Windows, Linux, Mac };
#ifdef _WIN32
  static constexpr Os kOs = Os::Windows;
#elif defined(__APPLE__)
  static constexpr Os kOs = Os::Mac;
#else
  static constexpr Os kOs = Os::Linux;
#endif

  // One of each for every device.
  struct Shared {
    Shared(Loop &l, Disk &d, Partials &p, Transfers &t) : loop(l), disk(d), partials(p), tx(t) {}
    // Once at the start: what an earlier run left. incoming: our own folder for what's dragged; received: where files go.
    void clean(const std::string &incoming, const std::string &received);
    Loop &loop;
    Disk &disk;
    Partials &partials;
    Transfers &tx;
    bool flickOff = false; // General › Modules › Flick is off, for this run

  private:
    friend class Receive;
    std::vector<Receive *> all; // no two write to the same place
    std::shared_ptr<bool> alive = std::make_shared<bool>(true);
  };

  struct Ended { // a batch, after its last file
    std::string batch, kind, to; // to: passed on to that device
    bool flick = false, ok = false; // ok: all of it came
    int files = 0, count = 0;
    std::vector<std::string> placed;
  };
  struct Front { // what's in front: a file manager's folder, or an app
    std::string folder;
    Json app;
  };
  struct Peer {
    std::string id, name;
  };
  struct Progress {
    std::string batch, kind;
    double got = 0, total = 0; // total 0: not known
    int count = 0, done = 0;
    int64_t at = 0;
    bool flick = false;
  };

  // Any may be missing but send, accepts, folder and peer.
  struct Hooks {
    std::function<void(const Json &)> send; // to the device
    std::function<bool()> accepts; // Take files, from this device
    std::function<std::string()> folder; // where files go that weren't dropped on one
    std::function<Peer()> peer; // {"", …}: none now
    std::function<bool()> connected;
    std::function<std::string(const std::string &to, const std::string &batch)> relayDir; // a phone's batch for another device: "" takes it here
    std::function<bool(const Json &offer)> claims; // Windows: a paste Explorer copies itself
    std::function<void()> changed; // what view() says; the Mac: at most 4 times a second
    std::function<void(const Progress &)> batchProgress;
    std::function<void(const Ended &)> batch, backup;
    std::function<void()> recent; // the list has a new one
    // Shown in the file manager. pasted: selected in the folder they were pasted to.
    std::function<void(const std::vector<std::string> &paths, bool pasted)> show;
    std::function<bool()> reveal; // the Mac's setting for it
    std::function<bool()> clipReceived; // Put received files on the clipboard
    std::function<void(const std::vector<std::string> &)> toClipboard;
    // The folder under the pointer, "" for none; the Mac's always says one.
    std::function<void(std::function<void(std::string folder)>)> under;
    std::function<void(const Json &offer, std::function<void(std::string folder)>)> point; // the Mac: {x, y} on its shared screen
    // Files › Flick › Drop into what's open.
    std::function<bool()> flickOpen;
    std::function<void(std::function<void(Front)>)> front;
    std::function<void(const std::vector<std::string> &, const Json &app)> into; // if it's still in front
    std::function<void(const std::string &dir, const std::vector<std::string> &)> flickShow;
    // The Mac's native drag (mac/dragin.js).
    std::function<bool(const Json &offer)> dragHold; // it takes the offer later
    std::function<std::string(const Json &offer)> dragPath; // where its file goes, "": refused
    std::function<void(const Json &file, bool ok)> dragArrived; // {drag, rel, id}
    std::function<bool(uint64_t conn)> open; // the Mac's AskedSends
  };

  struct Expect { // a batch we asked for
    std::string dir;
    double bytes = 0; // 0: not known
    bool quiet = false; // for an app, or into the folder that's in front: no file manager comes up for it
    bool backup = false;
    std::function<void(const Ended &)> on;
  };
  struct Recent { // Files › Recent
    std::string name, path, error, from;
    double size = 0;
    int64_t at = 0;
    bool ok = false;
    int files = 0;
    std::vector<std::string> all; // a batch dragged out whole
  };

  // incoming: our own folder, for files that wait for the button to come up. shared outlives this.
  Receive(Shared &shared, std::string incoming, Hooks hooks, Os os = kOs, std::string home = {});
  ~Receive();
  Receive(const Receive &) = delete;
  Receive &operator=(const Receive &) = delete;

  // ---- from the device
  void offer(const Json &m, const AskedSends::From &from = {}); // file.offer
  void chunk(const Json &m); // file.chunk, base64
  void chunk(const std::string &id, int64_t seq, std::string &&data); // fast files'
  void end(const Json &m); // file.end
  void cancel(const Json &m); // file.cancel
  void closed(); // the session ended
  // Fast files (files.h): what's too far ahead of the disk waits, and files in ranges come here.
  bool pressure(const std::string &id, std::function<void()> go);
  FileReceiver receiver();

  // ---- from the app
  void release(); // the button came up here
  void armDrag(); // the Mac: files are about to be dragged in
  void cancelDrag(); // the Mac: the pointer went home without dropping
  void rememberDrag(Recent r) { remember(std::move(r)); }
  void abortDrag(const std::string &drag); // the Mac's native drag is over
  void askedSends(int ms = 120000) { askedUntil_ = s_.loop.now() + ms; } // Windows, Linux
  AskedSends asked; // the Mac
  void expect(const std::string &batch, Expect e);
  Json progress(const std::string &batch) const; // {got, total} or null
  void stopBatch(const std::string &batch);
  bool busy() const; // files of the person's own are coming
  Json view() const;
  const Json &last() const { return last_; }
  void clearLast() { last_ = Json(); }

  std::vector<Recent> recentOf(const std::string &device) const;
  const std::deque<Recent> &recent() const { return recent_; }
  static Json shown(const Recent &r, Os os = kOs);
  void clearRecent();
  void reveal(int index);

  // ---- from the Files page
  std::string from(); // the device whose files these are; the last one once it's gone
  void ctl(const std::string &root, const std::string &op) { on_.send(Json{{"t", "files.ctl"}, {"root", root}, {"op", op}}); }
  void cancelIn(const std::string &root);
  bool connected() const { return on_.connected && on_.connected(); }

private:
  struct Out;
  struct File;
  struct Batch;
  struct Flick;
  using FilePtr = std::shared_ptr<File>;
  using BatchPtr = std::shared_ptr<Batch>;
  bool mac() const { return os_ == Os::Mac; }
  FilePtr find(const std::string &id) const;
  FilePtr find(const Json &id) const { return id.kind() == Json::String ? find(id.s()) : nullptr; }
  bool here(const FilePtr &f) const;
  BatchPtr batch(const std::string &id) const;
  std::vector<FilePtr> of(const std::string &batch) const;
  void take(FilePtr f);
  bool leave(const FilePtr &f);
  bool singles() const;
  void refuse(const Json &m, const char *why);
  void fileDone(const std::string &id, const std::string &error);
  void changed();
  std::string tilde(const std::string &p) const;

  void offerBatch(const Json &m, const AskedSends::From &from);
  void offerDrag(const Json &m, int64_t size);
  void offerAt(const Json &m, int64_t size, const std::string &dir, bool release);
  places::Paths reserved() const;
  std::string whereOf(Batch &b, const std::vector<std::string> &segs);

  // Bytes to the disk.
  std::string make(const FilePtr &f);
  void bytes(const FilePtr &f, std::string &&data);
  void pump(const FilePtr &f);
  void finishOut(const FilePtr &f, std::function<void(std::string digest)> then);
  void letGo(const FilePtr &f); // its temp file goes
  void remove(const std::string &path);
  void wake(const FilePtr &f);
  void moved(const FilePtr &f, int64_t n);

  void ended(const FilePtr &f, const Json &m, const std::string &digest);
  void save(const FilePtr &f);
  bool plain(const FilePtr &f);
  void rsFail(const FilePtr &f, const std::string &why);
  void hold(const FilePtr &f);
  void fail(const FilePtr &f, const std::string &error, bool tell = true, bool drop = false); // of either kind
  void batchFail(const FilePtr &f, const std::string &error, bool tell, bool drop);
  void drop(const FilePtr &f); // Windows, Linux: one dragged here, quietly
  void place(const FilePtr &f, const std::string &dir);
  void finish(const FilePtr &f, bool ok, const std::string &pathOrError);
  void pause(const std::string &batch, bool stop);
  void step(const std::string &batch, bool ok);
  void remember(Recent r);
  void forgetDragLater(const std::string &dest);

  // shared/recv-batches.js
  static std::string key(const std::string &batch) { return "in|" + batch; }
  Peer peer() const;
  void started(const std::string &id, Batch &b, const Json &m, const std::vector<std::string> &rel);
  void following(Batch &b, const File &f);
  void fileEnd(const FilePtr &f, bool ok);
  void keep(Batch &b, const std::string &state = "waiting", const std::string &error = {});
  void over(const std::string &batch, const Json &root);
  bool about(const Json &m);
  bool whole(const Json &m, Batch &b, int64_t size);
  static bool quiet(const Batch &b);
  void endedBatch(const std::string &id, Batch &b);

  // shared/flick-land.js
  bool flickWait(const Json &m, std::function<void()> then);
  void landed(const std::string &batch, const std::vector<std::string> &placed);

  Shared &s_;
  const std::string incoming_;
  const Hooks on_;
  const Os os_;
  const std::string home_;
  std::map<uint64_t, FilePtr> files_; // on their way, the first offered first
  std::unordered_map<std::string, uint64_t> byId_;
  std::list<std::pair<std::string, BatchPtr>> batches_;
  std::map<std::string, std::pair<uint64_t, Expect>> expected_;
  std::set<std::string> refused_; // batches cancelled here: what's still offered of them is refused
  std::map<std::string, std::shared_ptr<Flick>> flicks_;
  places::Paths placements_; // where files are going at this moment
  std::string target_, lastFrom_; // target_: the folder of this drag, once the button came up
  bool revealed_ = false;
  struct Drag { // the Mac's
    std::string dest;
    std::vector<FilePtr> waiting;
  };
  std::shared_ptr<Drag> drag_;
  std::deque<Recent> recent_;
  Json last_;
  int64_t askedUntil_ = 0;
  uint64_t n_ = 0, session_ = 0;
  int changeTimer_ = 0;
  bool changeLater_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Several devices, each with its own (shared/files-mesh.js, mac/mesh/dropset.js). What the pointer does goes to the device
// driving us, a paste we asked for to the selected one.
class Receivers {
public:
  struct Hooks {
    std::function<std::string()> partner, selected; // "": none
  };
  Receivers(Hooks hooks, Receive::Os os = Receive::kOs) : on_(std::move(hooks)), os_(os) {}
  Receive &add(const std::string &device, std::unique_ptr<Receive> r); // kept when the device goes
  Receive *find(const std::string &device) const;
  Receive *selected() const { return find(on_.selected ? on_.selected() : ""); }
  std::vector<Receive *> all() const;
  std::vector<Receive *> pointer() const; // of the device driving us, else every one

  void release() { for (auto *r : pointer()) r->release(); }
  void armDrag() { for (auto *r : pointer()) r->armDrag(); }
  void cancelDrag() { for (auto *r : all()) r->cancelDrag(); }
  void askedSends(int ms = 120000) { for (auto *r : all()) r->askedSends(ms); }
  void expect(const std::string &batch, const Receive::Expect &e); // a backup's: any device may have it
  Json progress(const std::string &batch) const;
  void stopBatch(const std::string &batch) { for (auto *r : all()) r->stopBatch(batch); }
  bool busy() const;
  Json view() const;
  static Json macView(const std::vector<Receive *> &units, const std::string &fallback);
  std::vector<Receive::Recent> recent() const; // every device's, newest first

private:
  const Hooks on_;
  const Receive::Os os_;
  std::vector<std::pair<std::string, std::unique_ptr<Receive>>> all_;
};

} // namespace td
