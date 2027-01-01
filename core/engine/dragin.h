// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// {windows,linux}/dragrecv.js: files dragged here across the edge while the other computer drives this one. drag.start tells
// the whole tree, then every file comes as file.offer {drop: 'drag', rel} into a temp folder of ours.
//   Windows: the helper starts a real drag at the pointer whose files are read from there as they come; the other computer's
//     button coming up drops it wherever the pointer is. A paste goes the same way, straight onto the folder in front, so
//     that Explorer copies it with its own window: startPaste; it ends with files.done.
//   Linux: the button coming up chooses the folder under the pointer, and the tree goes there, each file once it's whole.
// Nothing is written over. Bytes are written and hashed, and files moved, on Disk threads. The Mac's is mac/dragin.js.
#pragma once
#include "disk.h"
#include "files.h"
#include <map>
#include <set>

namespace td {

class DragIn {
public:
  enum class Os { Windows, Linux };
#ifdef _WIN32
  static constexpr Os kOs = Os::Windows;
#else
  static constexpr Os kOs = Os::Linux;
#endif
  struct Pasted {
    std::string batch;
    int files = 0, count = 0;
    bool ok = false;
  };
  struct Hooks {
    std::function<void(const Json &)> send; // to the device
    std::function<bool()> accepts, edge; // Take files, from this device; Drag across the edge
    std::function<bool()> driven; // the other computer drives this one
    std::function<void(std::function<void(std::string folder, bool desktop)>)> under; // the folder under the pointer; "": none
    std::function<void()> changed;
    std::function<void(const std::string &)> log;
    // Windows
    std::function<void(const char *cmd, const Json &)> helper;
    std::function<void(const Pasted &)> pasted;
    // Linux
    std::function<std::string()> folder; // where files go that weren't dropped on one
    std::function<void(const std::string &name)> popup; // "Drop {name} on a folder or the desktop"
    std::function<void(const std::vector<std::string> &)> show; // in the file manager
  };
  // root: a folder of ours, one for every device's.
  DragIn(Loop &loop, Disk &disk, std::string root, Hooks hooks, Os os = kOs) : loop_(loop), disk_(disk), root_(std::move(root)), on_(std::move(hooks)), os_(os) {}
  ~DragIn();
  DragIn(const DragIn &) = delete;
  DragIn &operator=(const DragIn &) = delete;
  static void clean(Disk &disk, const std::string &root); // once at the start, before any: what an earlier run left

  // ---- from the device
  void start(const Json &m); // drag.start
  void cancelled(const Json &m); // drag.cancel
  bool mine(const Json &offer) const; // a file.offer for this one, not for Receive
  void offer(const Json &m);
  bool has(const std::string &id) const; // the file.* that follow, and the bytes of fast files, are ours
  void chunk(const Json &m);
  void chunk(const std::string &id, int64_t seq, std::string &&data);
  void end(const Json &m);
  void cancel(const Json &m); // file.cancel
  void closed() { stop("cancelled"); } // the session ended
  bool pressure(const std::string &id, std::function<void()> go);
  FileReceiver receiver();

  // ---- from the mouse
  void expectHome() { homeUntil_ = loop_.now() + 3000; } // the pointer came home in a drag: its files follow as one, and our own button drops them
  void release(); // the button came up here
  void home() { if (dragging()) stop("cancelled"); } // the pointer went back before the drop
  bool dragging() const;
  std::string id() const { return dragging() ? held() : ""; } // for the crossing, which takes it home again

  // ---- Windows' helper
  void helperSaid(const std::string &name, const Json &m); // dragState, dragDone
  void helperGone() { if (os_ == Os::Windows) stop("failed", false); }
  // Files copied there, onto dir: {list, dirs, items} as fclip.offer has them. false: it can't, so Receive takes them.
  bool startPaste(const std::string &batch, const Json &offer, const std::string &dir);

  Json view() const;

private:
  struct Out;
  struct File;
  struct Drag;
  struct Placer;
  using FilePtr = std::shared_ptr<File>;
  using DragPtr = std::shared_ptr<Drag>;

  std::vector<std::string> rel(const Json &j) const;
  FilePtr find(const std::string &id) const;
  DragPtr build(const Json &list, const Json &dirs, const Json &items); // null: it isn't one we take
  void begin(const DragPtr &d, const Json &start); // Windows
  void tell(const DragPtr &d, const char *cmd, Json m);
  void put(const FilePtr &f, std::string b);
  void pump(const DragPtr &d, const FilePtr &f);
  void done(const DragPtr &d, const FilePtr &f, bool ok);
  void fail(const DragPtr &d, const FilePtr &f, const std::string &why);
  void place(const DragPtr &d, const FilePtr &f);
  void next(const DragPtr &d);
  void check(const DragPtr &d);
  void stop(const char *result, bool tellHelper = true);
  void finish(DragPtr d, const std::string &result); // a copy: it may be cur_
  std::string held() const;
  void report(const DragPtr &d, const std::string &result);
  void remove(const DragPtr &d);
  template <class F> auto safe(F f) {
    return [w = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) mutable { if (!w.expired()) f(std::forward<decltype(a)>(a)...); };
  }

  Loop &loop_;
  Disk &disk_;
  const std::string root_;
  const Hooks on_;
  const Os os_;
  DragPtr cur_;
  Json last_; // {ok, text, at}
  int64_t homeUntil_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// One for both: the files of `has` go to a, the others to b.
FileReceiver either(std::function<bool(const std::string &id)> has, FileReceiver a, FileReceiver b);

} // namespace td
