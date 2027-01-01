// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where the other side's ReZume shows on this computer (shared/rezume-shelf.js), as its settings say: a silent notification, the last one
// only, and a button on the taskbar with the app's icon and TwinDesk's in its corner: a small window of its own, minimized until it's
// clicked. The tray's item and the tabs read ReZume::view().
#pragma once
#include "apppart.h"
#include "disk.h"
#include "rezume.h"

namespace td {

class RzShelf {
public:
  struct Hooks {
    std::function<std::string()> peer; // its name
    std::string start;                 // Windows: what the button starts once it's pinned
  };
  RzShelf(const AppPart &p, Disk &disk, Hooks h) : p_(p), disk_(disk), h_(std::move(h)) {}
  ~RzShelf() { hide(); }
  RzShelf(const RzShelf &) = delete;
  RzShelf &operator=(const RzShelf &) = delete;

  void of(ReZume *r) { rz_ = r; }
  void offer(const Json &o); // null: it's gone
  void sync();               // something of ReZume's changed
  bool event(const Json &m); // what the window says: true, it was this one's
  static std::string badged(const std::string &png, const std::string &badge, unsigned size = 256); // both PNGs

private:
  struct Look {
    std::string icon, badge, ico, key; // PNGs, a file, and what tells this button from another app's
  };
  static Look look(const std::string &icon, const std::string &app, const std::string &kind, const std::string &assets, const std::string &data);
  Json incoming() const { return rz_ ? rz_->incoming() : Json(); }
  void bar(const Json &o);
  void window(const Json &o, const std::string &title, const std::string &from, const Look &l);
  void toBar(), overlay();
  void set(const char *k, Json v) { p_.window.send("win.set", Json{{"id", win_}, {"k", k}, {"v", std::move(v)}}); }
  void note(int id), shut(), hide();
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }

  const AppPart p_;
  Disk &disk_;
  const Hooks h_;
  ReZume *rz_ = nullptr;
  Json shown_; // the offer the taskbar shows
  std::string badge_;
  int note_ = 0, win_ = 0, gen_ = 0;
  std::string noteOf_;
  bool barred_ = false, min_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
