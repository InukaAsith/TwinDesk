// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf (shared/file-shelf.js, shelf-watch.js): small windows that hold files. Files dropped on one, pasted into it or shaken onto it
// stay where they are; it keeps where they are while it's open. The window is drawn by the shell (native/shell/shelf.h): it only gets ids,
// never paths, and each action checks that the file is still the one on the shelf. The disk is asked on its own threads.
#pragma once
#include "disk.h"
#include "json.h"
#include "loop.h"
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace td {

namespace fileshelf {
struct Identity { // of the file itself: another in its place is another
  uint64_t dev = 0, ino = 0;
  double born = 0, size = 0, mtime = 0; // ms, bytes
  bool folder = false;
  bool same(const Identity &o) const { return sameFile(o) && born == o.born && size == o.size && mtime == o.mtime; }
  bool sameFile(const Identity &o) const { return dev == o.dev && ino == o.ino && folder == o.folder; }
};
std::optional<Identity> identity(const std::string &path); // none: gone, not a file or folder, or reached through a link
std::string realPath(const std::string &path); // "": there's none
std::string uniqueName(const std::string &path); // "name 2.ext" when name.ext is there already
std::string extension(const std::string &name); // as Node's path.extname
std::vector<std::string> filesIn(const std::string &uris); // file: addresses, a line each, as paths
} // namespace fileshelf

class FileShelves {
public:
  using Paths = std::vector<std::string>;
  struct Hooks {
    std::function<Paths()> recent;                                     // received and well, newest first
    std::function<Json()> devices;                                     // connected now: [{id, name, os, portal}]
    std::function<void(const Paths &, const std::string &id)> send, portal; // to its Downloads; the pointer there with the files held (missing: it can't)
    std::function<void(const Paths &)> copy;                           // onto the clipboard as files
    std::function<void(std::function<void(Paths)>)> copied;            // … from it
    std::function<std::string(const std::string &key, const Json &vars)> t;
    std::function<bool()> dark;
    std::function<int()> number; // for a window
    std::function<void(const char *op, Json m)> tell;                  // the shell
    std::function<void(const char *op, Json m, std::function<void(const Json &)>)> ask;
    std::function<void(std::function<void(double x, double y)>)> pointer;
    std::function<Json(double x, double y)> area;                      // the work area of the display that's nearest
    std::string icon;                                                  // under the pointer while dragging; base64
    std::string os;                                                    // win32, darwin, linux
  };
  FileShelves(Loop &loop, Disk &disk, Hooks h);
  ~FileShelves();
  FileShelves(const FileShelves &) = delete;
  FileShelves &operator=(const FileShelves &) = delete;

  struct At { double x = 0, y = 0; };
  // The last one still open, or a new one; at: a new one there, under the pointer (a shake), without taking the keyboard. add: put on it.
  void show(const std::string &view, std::optional<At> at = {}, const Paths &add = {});
  void refresh(); // something may be different: cheap, and nothing while none is open
  bool event(const Json &m); // from the shell: {e: 'shelf', id, do, …}. true: it was for one of these
  size_t open() const { return open_.size(); }

private:
  struct Shelf;
  struct Env {
    Loop &loop;
    Disk &disk;
    const Hooks h;
  };
  const std::shared_ptr<Env> env_;
  std::vector<std::shared_ptr<Shelf>> open_;
};

// File Sharing › File Shelf › Shake to open: the crossing's helper watches for a shaken drag of files. Told only once it has been on.
class ShelfWatch {
public:
  ShelfWatch(std::function<bool()> on, std::function<void(bool)> send) : on_(std::move(on)), send_(std::move(send)) {}
  void apply() {
    const bool want = on_();
    if (!sent_ && !want && !made_) return;
    made_ = true;
    if (!sent_ || *sent_ != want) sent_ = want, send_(want);
  }
  void ready() { sent_.reset(), made_ ? apply() : void(); } // a restarted helper starts with it off
  bool on() const { return on_(); }

private:
  const std::function<bool()> on_;
  const std::function<void(bool)> send_;
  std::optional<bool> sent_;
  bool made_ = false;
};

} // namespace td
