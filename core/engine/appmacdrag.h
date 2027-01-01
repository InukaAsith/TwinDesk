// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mac/dragin.js. One session per peer. Only the helper supplies a destination.
#pragma once
#include "json.h"
#include "loop.h"
#include <deque>
#include <set>

namespace td::mac {
class DragIn {
public:
  using Job = std::function<std::function<void()>()>;
  struct Hooks {
    std::function<bool()> driven, edge, accepts;
    std::function<void(const Json &)> send, replay;
    std::function<void(const char *, const Json &)> helper;
    std::function<void(const Json &, std::function<void(bool)>)> begin;
    std::function<void()> changed, started;
    std::function<void(const std::string &)> abort;
    std::function<void(const std::string &, const std::string &, double, const std::string &)> remember;
    std::function<void(Job)> disk;
    std::string base, home;
  };
  DragIn(Clock &clock, Hooks hooks) : clock_(clock), h_(std::move(hooks)) {}
  ~DragIn();
  void start(const Json &);
  void expectHome() { homeUntil_ = clock_.now() + 3000; }
  void driven();
  bool hold(const Json &);
  std::string path(const Json &);
  void arrived(const Json &, bool ok);
  void event(const std::string &, const Json &);
  void cancel();
  void closed();
  void gone() { end("failed"); }
  std::string id() const { return cur_ && !cur_->accepted ? cur_->id : ""; }
  bool arming() const { return cur_ && !cur_->accepted && !cur_->started; }

private:
  struct File {
    double size;
    std::string rel, id;
    enum { Waiting, Here, Failed } state = Waiting;
  };
  struct Session {
    std::string id, root, where;
    Json items = Json::List{};
    std::vector<std::string> dirs;
    std::map<std::string, size_t> byName;
    std::vector<File> files;
    std::vector<Json> offers;
    std::vector<std::pair<int, std::string>> writes;
    bool ready = false, started = false, accepted = false, writing = false;
    int timer = 0, written = 0;
  };
  using Drag = std::shared_ptr<Session>;
  static bool prepare(const Json &, Session &);
  void replay(std::vector<Json>);
  void write();
  void written(int, const std::string &);
  void end(const std::string &);
  void refuse(const Json &, const char *result = "failed");
  Clock &clock_;
  Hooks h_;
  Drag cur_;
  Json early_;
  std::vector<Json> held_;
  int earlyTimer_ = 0;
  int64_t homeUntil_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};
} // namespace td::mac
