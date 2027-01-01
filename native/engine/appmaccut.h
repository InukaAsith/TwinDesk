// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This Mac's apps opened from another device, cut out of this Mac's picture there: which, and where their windows are in it
// (mac/apps.js). The other way, each window on its own, is appwindows.h's MacApps.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace td::mac {

class CutApps {
public:
  struct Area { double x, y, w, h, pw, ph; }; // the shared display in points, and its pixels
  struct Hooks {
    std::function<void(const char *cmd, Json args, std::function<void(const std::string &why, const Json &)>)> request;
    std::function<void(const Json &)> send;
    std::function<bool()> connected, allowed, sharing;
    std::function<void(bool)> share;               // Share screen on, off
    std::function<std::optional<Area>()> target;
    std::function<std::pair<double, double>()> picture; // the stream's size; 0, 0: not known
    std::function<std::pair<double, double>()> work;    // the main display's work area
    std::function<void(bool)> hold;                // the virtual display, for them (Open on a virtual display)
    std::function<bool()> mayHold;                 // it's on, and the screen isn't extended anyway
    std::function<bool(double pid)> alive;
    std::function<void()> changed;
    std::function<void(const std::string &)> log;
  };
  CutApps(Clock &clock, Hooks h) : clock_(clock), on_(std::move(h)) {}
  ~CutApps() { clock_.cancel(timer_); }
  CutApps(const CutApps &) = delete;
  bool message(const Json &m);
  void closed();
  void apply(bool onVirtual);
  bool adopt(const std::string &id);
  void unadopt(const std::string &app = "");
  void chosen() { auto_ = false; } // the person switched Share screen
  Json launched() const;
  size_t windows() const { return windows_.list().size(); }

private:
  struct App {
    double pid = 0;
    bool rz = false;
    std::set<double> skip;
    std::map<double, std::pair<double, double>> home;
  };
  using A = std::shared_ptr<App>;
  A at(const std::string &id) const;
  void list();
  void launch(const std::string &id);
  void opening();
  void onto(double pid);
  void rzOnto(const A &a);
  void sendBack(App &a, double wid);
  bool unfollow(double wid);
  void start();
  void stop();
  void holdVirtual(bool on);
  void idle(bool empty);
  void poll();
  void match(const Json &all, const Area &t);
  void later(int ms, std::function<void()> fn);
  void quiet(const char *cmd, Json args) { on_.request(cmd, std::move(args), [](const std::string &, const Json &) {}); }
  template <class F> auto safe(F f) {
    return [f, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &r) { if (!alive.expired()) f(why, r); };
  }

  Clock &clock_;
  const Hooks on_;
  std::vector<std::pair<std::string, A>> launched_;
  Json windows_ = Json::List{};
  std::string last_;
  int timer_ = 0;
  bool auto_ = false, holding_ = false, asking_ = false;
  int64_t emptySince_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td::mac
