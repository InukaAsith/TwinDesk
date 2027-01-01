// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// {linux,windows}/peerapps.js and mac/pcapps.js. Each link owns its own windows and sessions.
#pragma once
#include "json.h"
#include "loop.h"
#include <list>

namespace td {
class PeerApps {
public:
  using Id = double;
  struct Hooks {
    std::string os;
    std::function<bool()> allowed, moves;
    std::function<std::string()> name, pacing;
    std::function<bool(const Json &)> send;
    std::function<void()> change;
    std::function<void(const std::string &, const Json &)> popup;
    std::function<std::string(const std::string &, const Json &)> text;
    std::function<void(Id, const std::string &, const Json &)> window;
  };
  PeerApps(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  PeerApps(const PeerApps &) = delete;
  ~PeerApps();
  void welcome(const std::string &os);
  void closed();
  bool message(const Json &);
  void acceptReZume(bool);
  void apply();
  void refresh();
  bool send(const Json &m) { return active_ && h_.send(m); }
  void launch(const Json &id);
  void ready(Id);
  void out(Id, Json);
  void focus(Id, bool);
  void key(Id, const Json &input);
  void resize(Id, double, double, bool finalSize);
  bool close(Id);
  void gone(Id);
  bool returnWindow(Id);
  bool returnFocused();
  bool focused() const;
  void driven(bool);
  Json view() const;
  void shutdown();

private:
  struct Win {
    Json info, session;
    bool ready = false, focused = false;
    std::vector<Json> queue;
    std::vector<std::string> held;
    int timer = 0;
    int64_t sizedAt = 0;
    double width = 0, height = 0;
    Id id() const { return info["wid"].num(); }
  };
  Clock &clock_;
  Hooks h_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  bool active_ = false, fromMac_ = false, loading_ = false, driven_ = false;
  Json rz_, apps_ = Json::List{}, launch_ = Json({});
  std::string message_;
  std::list<Win> wins_;
  bool mac() const { return h_.os == "mac"; }
  bool appsHere() const { return active_ && (mac() || !fromMac_); }
  bool accepting() const;
  void policy();
  Win *find(Id);
  void sync(const Json &);
  Json app(const std::string &) const;
  Json title(const Json &) const;
  void release(Win &);
  void tell(Win &, Json);
  void shut(Id);
};
} // namespace td
