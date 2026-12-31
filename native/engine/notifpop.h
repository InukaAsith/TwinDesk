// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A notification in TwinDesk's own small window (Notifications › Pop-ups: TwinDesk), the newest in the corner, at most three: a card, or a
// capsule along the top. shared/notifpop.js. The window itself is the shell's, its page is shared/notifpop.html.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <memory>
#include <set>

namespace td {

// One of them. Deleted: closed.
struct PopWindow {
  struct Box {
    double x = 0, y = 0, w = 0, h = 0;
    bool operator==(const Box &o) const { return x == o.x && y == o.y && w == o.w && h == o.h; }
  };
  virtual ~PopWindow() = default;
  virtual void place(const Box &) = 0;
  virtual void state(const Json &) = 0; // what its page shows (notifpop:state)
  virtual void show() = 0;              // it doesn't take the keyboard
  virtual void focus() = 0;             // for Reply: now it does
};

class NotifPop {
public:
  struct Hooks {
    std::function<std::unique_ptr<PopWindow>(int id, bool capsule, int width, int height)> window;
    std::function<PopWindow::Box()> area; // of the main screen, without the taskbar
    std::function<const Json &()> settings; // settings.notifs: look, at
    std::function<bool(const std::string &id, const Json &i)> act;
    std::function<bool(const std::string &id, const std::string &text)> reply;
    std::function<bool(const std::string &id)> dismiss;
    std::function<void(const Json &item)> open;
    std::function<void(const std::string &code)> copy;
  };
  NotifPop(Clock &c, bool bottom, Hooks h) : clock_(c), bottom_(bottom), h_(std::move(h)) {} // bottom: Windows
  ~NotifPop();
  NotifPop(const NotifPop &) = delete;
  NotifPop &operator=(const NotifPop &) = delete;

  void show(const Json &item, const std::string &from, const std::string &code, const std::string &icon); // the same id again: changed in place
  void gone(const std::string &id); // from the phone
  void closeAll();
  // Its page: {do: get | size, h | hover, on | typing | act, i | reply, text | copy | open | close | dismiss}.
  void said(int window, const Json &m);
  void closed(int window); // by the system

private:
  struct Pop {
    int key = 0;
    std::string id;
    Json item, view;
    std::string code;
    std::unique_ptr<PopWindow> window;
    double h = 120;
    bool capsule = false, shown = false, hover = false, typing = false;
    int timer = 0;
  };
  using It = std::vector<std::shared_ptr<Pop>>::iterator;
  void arm(const std::shared_ptr<Pop> &p);
  void close(const std::shared_ptr<Pop> &p);
  void place();
  void fill(Pop &p, const Json &item, const std::string &from, const std::string &code, const std::string &icon);

  Clock &clock_;
  const bool bottom_;
  const Hooks h_;
  std::vector<std::shared_ptr<Pop>> pops_; // the newest first
  std::vector<std::string> shut_;          // still filling, closed here: what comes of them doesn't bring them back
  int next_ = 0;
};

} // namespace td
