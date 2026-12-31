// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux' two ends of notifs.h: reading this computer's notifications off the session bus (dbus-monitor, as linux/notifs.js does) and showing
// one with buttons (notify-send, shared/linuxnotify.js), which waits for its click. Both programs run on threads of their own (program.h).
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <memory>
#include <optional>
#include <vector>

namespace td {

struct NotifyJob { // a program that runs; deleted: ended, and nothing more is heard of it
  virtual ~NotifyJob() = default;
  virtual void end() = 0; // done still comes
};
using NotifyRun = std::function<std::unique_ptr<NotifyJob>(const std::vector<std::string> &command, bool hold, std::function<void(const std::string &)> out, std::function<void(int code)> done)>;
NotifyRun notifyPrograms(Loop &loop); // the real ones; done never inside the call

class NotifyWatch {
public:
  struct Hooks {
    NotifyRun run;
    std::function<void(bool)> readable; // Notifs::readable
    std::function<void(const Json &)> said; // Notifs::local
  };
  NotifyWatch(Clock &c, Hooks h) : clock_(c), h_(std::move(h)) {}
  ~NotifyWatch();
  NotifyWatch(const NotifyWatch &) = delete;
  NotifyWatch &operator=(const NotifyWatch &) = delete;
  void want(bool on); // Notifs' hook `watch`

private:
  void took(const std::string &piece);
  void line(const std::string &l);
  void block();
  void over(int code);
  void stop();
  Clock &clock_;
  const Hooks h_;
  std::unique_ptr<NotifyJob> job_;
  std::string got_;
  std::optional<std::vector<std::string>> block_;
  bool on_ = false;
  int64_t since_ = 0;
  int flush_ = 0, again_ = 0;
};

class NotifyButtons {
public:
  struct Hooks {
    NotifyRun run;
    std::function<void(int id, const Json &note)> plain; // one without buttons, or this desktop can't
    std::function<void(int id)> unplain;
    std::function<void(int id, const Json &m)> noted;    // Notifs::noted
    std::string dir;  // the app's own, for icons
    std::string icon; // TwinDesk's, for those without one
  };
  NotifyButtons(Clock &c, Hooks h) : clock_(c), h_(std::move(h)) {}
  ~NotifyButtons();
  NotifyButtons(const NotifyButtons &) = delete;
  NotifyButtons &operator=(const NotifyButtons &) = delete;
  bool note(int id, const Json &n); // Notifs' hooks `note` and `unnote`
  void unnote(int id);

private:
  struct One {
    int id = 0, timer = 0;
    Json note; // not shown yet: whether it can is being found out
    std::string out;
    std::unique_ptr<NotifyJob> job;
    bool told = false; // to end
  };
  void ask();
  void plain(int id, Json note);
  void show(One &o);
  std::string file(const std::string &url);
  void over(int id);
  Clock &clock_;
  const Hooks h_;
  std::optional<bool> can_;
  std::unique_ptr<NotifyJob> asked_;
  std::string help_;
  std::vector<std::unique_ptr<One>> all_; // the oldest first
  std::vector<std::string> files_;
};

} // namespace td
