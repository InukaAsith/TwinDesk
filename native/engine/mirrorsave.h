// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone window's Screenshot and Record (shared/mirror-save.js): a screenshot is copied and saved in Pictures › TwinDesk; a recording is
// written to Videos (Movies) › TwinDesk as its parts come, and shown in the file manager when it ends. One per window at a time.
// Called on the main thread; the disk's work is on another, in the order it's asked.
#pragma once
#include "inorder.h"
#include "json.h"
#include <map>
#include <memory>

namespace td {

class MirrorSave {
public:
  struct Hooks {
    std::function<void(const std::string &text, const Json &vars)> popup; // a short note; text: today's key, {folder} or {error} in vars
    std::function<void(std::shared_ptr<const std::string> png)> copy;     // to the clipboard, opened and written on a thread
    std::function<void(const std::string &file)> reveal;
    std::function<std::string()> name = [] { return std::string("Phone"); };
    std::string pictures, videos; // the system's folders for them, or ~ where it has none
  };
  MirrorSave(Loop *loop, Hooks h) : h_(std::move(h)), disk_(loop) {} // null: all of it at once (tests)
  ~MirrorSave();

  void shot(std::string png);
  void begin(int window, const std::string &id, bool webm);
  void part(int window, const std::string &id, std::string bytes);
  // As the page sends them, in base64: read on the disk's thread.
  void shot64(std::string png);
  void part64(int window, const std::string &id, std::string bytes) { add(window, id, std::move(bytes), true); }
  void end(int window, const std::string &id);
  void closed(int window) { over(window); } // what it recorded so far is kept

private:
  struct Rec;
  void over(int window);
  void add(int window, const std::string &id, std::string bytes, bool text);
  void popup(const std::string &text, Json vars = {}) {
    if (h_.popup) h_.popup(text, vars);
  }
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)] { if (!alive.expired()) f(); };
  }

  const Hooks h_;
  std::map<int, std::shared_ptr<Rec>> recs_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  InOrder disk_; // the last: it ends first, with all it was asked
};

} // namespace td
