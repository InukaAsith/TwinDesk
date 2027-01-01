// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// {linux,windows,mac}/fclip.js and shared/fclip-mesh.js: files copied here and pasted there with two shortcuts, with one
// device (its id is "") or several. What a system does its own way is asked by `sys`, as the three files differ.
// Whatever takes time (the disk, the file manager, the clipboard) is asked and answers later, in the order it was asked.
// A popup is {key, vars} on every system; Linux' JavaScript puts the same words together itself.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>

namespace td {

// Our shortcuts among the keys that go to the computer being driven. On its own, for whichever thread the keys are on.
class FileKeys {
public:
  enum Hit { Pass, Used, Copy, Paste }; // Pass: it goes over as a key
  explicit FileKeys(bool mac) : mac_(mac) {}
  void set(const Json &files); // settings.files
  Hit key(const std::string &code, bool down);
  void reset() { held_.clear(), eaten_.clear(); } // nothing is held any more

private:
  using Keys = std::pair<std::string, std::vector<std::string>>; // the key, its modifiers in order
  static Keys keys(const std::string &accelerator);
  const bool mac_;
  bool on_ = false;
  Keys copy_, paste_;
  std::set<std::string> held_, eaten_;
};

class FileClip {
public:
  enum Sys { Linux, Windows, Mac };
  using Paths = std::vector<std::string>;
  struct Front { // the window in front
    std::string app, title, folder; // folder: the one a file manager shows
    bool manager = false, desktop = false, ours = false;
    double window = 0;
  };
  struct Source {
    Paths selected, copied; // in the file manager in front; on the clipboard
  };
  struct Plan { // filedrop.js plan: everything in what was copied
    Json items, list, dirs; // [{name, dir, size}], [{rel, size}], [rel]
    double files = 0, bytes = 0;
  };
  struct Batch { // a paste on its way
    std::string id, dir;
    double bytes = 0;
    bool into = false, folder = false; // for an app; into the folder in front
  };
  struct Landed { // what came of it
    std::string batch;
    bool ok = false;
    double files = 0, count = 0;
    Paths placed;
  };
  struct Drive { // the mouse and keyboard now
    bool driving = false, driven = false, keyboard = false; // keyboard: it goes with the pointer
    std::string partner;
  };
  struct Hooks {
    std::function<const Json &()> settings; // settings.files
    std::function<std::vector<std::string>()> peers; // the connected ones
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::string()> selected;
    std::function<std::string()> name; // the other device's, for a popup
    std::function<std::optional<Drive>()> drive;

    std::function<void(std::function<void(Front)>)> front;
    std::function<void(std::function<void(Source)>)> source; // Linux: only what's copied
    std::function<void(const std::string &code, bool down)> press;
    std::function<void(const Paths &, std::function<void(bool)>)> putFiles; // on the clipboard, as files
    std::function<void(const Paths &, double window, std::function<void(bool)>)> pasteFiles; // Windows' helper: and Ctrl+V in that window
    std::function<bool(const std::string &accelerator, const char *action)> grab; // a shortcut, until released
    std::function<void(const std::string &accelerator)> release;
    std::function<bool()> helper; // Linux: it's running

    std::function<void(const Paths &, std::function<void(Paths)>)> there; // the ones that exist
    std::function<void(const Paths &, std::function<void(Plan)>)> plan;
    std::function<void(std::function<void(std::string)>)> pasteDir; // a new folder of ours; "": couldn't
    std::function<void(const Paths &, const std::string &dir, std::function<void()>)> copyInto; // under free names
    std::function<std::string()> desktop, received;

    std::function<bool(const std::string &id, const std::string &batch)> sending;
    std::function<void(const std::string &id, const Paths &, const std::string &batch, std::function<void(bool)>)> sendBatch;
    std::function<void(const std::string &id, const Batch &)> expect;
    std::function<bool(const std::string &id, const Json &)> startPaste; // Windows' own copy; none: not there

    std::function<std::string()> uuid;
    std::function<void()> change;
    std::function<void(const char *kind, const Json &what)> popup;
  };

  FileClip(Clock &c, Sys sys, bool mesh, Hooks h);
  ~FileClip();
  FileClip(const FileClip &) = delete;
  FileClip &operator=(const FileClip &) = delete;

  void message(const std::string &from, const Json &m); // fclip.*
  void closed(const std::string &id);
  void apply(); // the settings changed
  void connected(bool on); // with every change of state: Windows and the Mac hold the shortcuts only while it is
  void shortcut(bool copy); // pressed at home
  void sendKey(bool copy); // … while driving: FileKeys says so
  void copy();
  void paste();
  void landed(const Landed &b);
  void offerLocal(const Paths &paths); // files a web device sent
  Json view() const;

private:
  struct Offer {
    std::string id;
    Paths paths;
    double items = 0, files = 0;
  };
  struct Incoming {
    std::string id, from;
    Json items, list, dirs;
    double files = 0, bytes = 0;
    int64_t at = 0;
  };
  struct Into { // the app it goes into
    double window = 0;
    std::string title;
  };
  struct Pasting {
    std::string id;
    std::optional<Into> into;
  };
  struct Local {
    Paths paths;
    int64_t at = 0;
  };

  template <class F> auto safe(F f) {
    return [w = std::weak_ptr<int>(alive_), f = std::move(f)](auto &&...a) mutable {
      if (w.lock()) f(std::forward<decltype(a)>(a)...);
    };
  }
  const Json &cfg() const { return h_.settings(); }
  bool shortcuts() const;
  bool linked() const { return !h_.peers().empty(); }
  void changed() { if (h_.change) h_.change(); }
  void home(Json what) { h_.popup("home", what); }
  bool toCopied(const Json &m); // to the device whose copy it is
  void toAll(const Json &m);
  void copyPicked(const Paths &paths, uint64_t sequence);
  void linuxSelection(std::function<void(Paths)> fn);
  void linuxLook(const Paths &before, int n, std::function<void(Paths)> fn);
  void pasteLocal();
  void pasteNow(const std::shared_ptr<Incoming> &inc, const std::string &dir, std::optional<Into> into);
  void pasteInto(const Paths &paths, const Into &into, const Json &done);
  void folder(const std::string &dir, std::function<void(std::string)> fn); // "" when it isn't there
  void give(const std::string &id, const std::string &batch);

  Clock &clock_;
  const Sys sys_;
  const bool mesh_;
  const Hooks h_;
  std::shared_ptr<int> alive_ = std::make_shared<int>(0);
  std::optional<Offer> offer_;
  std::shared_ptr<Incoming> incoming_;
  std::shared_ptr<Pasting> pasting_;
  std::optional<Local> local_;
  std::set<std::pair<std::string, std::string>> giving_; // asked for, and being looked for on the disk
  bool copying_ = false, session_ = false, live_ = false;
  uint64_t copies_ = 0, pending_ = 0, pends_ = 0;
  int localTimer_ = 0;
  std::vector<std::string> grabbed_;
  std::string error_;
};

} // namespace td
