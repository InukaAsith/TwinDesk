// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Drive over one session, shared/drive-link.js: who has what (messages), and the files over HTTPS on the session's port. The
// guest connects, pins the host's certificate and shows the session's token. Never through Bluetooth: Drive waits there.
#pragma once
#include "disk.h"
#include "drive.h"
#include "files.h"
#include "http.h"

namespace td {

class DriveLink {
public:
  struct Memory { // of that computer, across its sessions
    std::optional<Drive::Cursor> have; // where we last had all of its index
    std::vector<int64_t> ups;
  };
  struct Hooks {
    std::function<void(Json)> send;
    std::function<std::optional<FilesSession>()> session;
    std::function<std::string()> peer; // its name
    std::function<void()> change;
    std::function<void(const std::string &)> log;
    int gapMs = 100, stableMs = 15000, heldMs = 5000, retryMs = 30000;
  };
  static constexpr const char *kPath = "/twindesk/drive/", *kHeader = "x-twindesk-drive";

  // folder: the id of a shared one, on every message and request; "": Drive's own.
  DriveLink(Loop &loop, Disk &disk, Net &net, std::shared_ptr<Drive> drive, const std::string &folder, std::shared_ptr<Memory> memory, Hooks h);
  ~DriveLink();
  DriveLink(const DriveLink &) = delete;
  DriveLink &operator=(const DriveLink &) = delete;

  void start(); // a session came up
  void kick(); // it moved
  void message(const Json &m);
  void request(const HttpServer::AskedPtr &a, const std::string &route, const std::map<std::string, std::string> &query); // the token was looked at
  bool ready() const;
  int moving() const { return active_ + int(queue_.size()); }

private:
  using Entries = std::vector<drive::Entry>;
  struct Want {
    Drive::Pull pull;
    std::function<void(bool)> done;
    int timer = 0;
    bool started = false;
  };
  void hello();
  void sayHello(bool again = false);
  void sendIndex();
  void part(std::shared_ptr<Entries> all, size_t at, Drive::Cursor upto, int gen);
  void update(const Entries &l, const Drive::Range &r, int from, const std::set<std::string> &known);
  void tell(const Entries &l);
  void letGo();
  std::optional<Drive::Cursor> mark(const Json &m) const;
  void merge(const Json &m, bool update);
  void missed() { candidate_.reset(), broken_ = true; }
  void settle();
  void next();
  void get(const Drive::Pull &p, const FilesSession &s, std::function<void(bool)> done);
  void want(const Drive::Pull &p, std::function<void(bool)> done);
  void wantDone(const std::string &id, bool ok);
  void put(const Json &m);
  void take(const std::shared_ptr<Exchange> &x, const Drive::Pull &p, std::function<void(bool)> done);
  void give(const std::shared_ptr<Exchange> &x, const std::string &path, int64_t size);
  void out(Json m);
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (alive.lock()) f(std::forward<decltype(a)>(a)...); };
  }

  Loop &loop_;
  Disk &disk_;
  const std::shared_ptr<Drive> keep_;
  Drive &drive_;
  const std::string folder_;
  const std::shared_ptr<Memory> memory_;
  const Hooks h_;
  HttpClient client_;
  int id_ = 0; // the engine's name for us
  bool they_ = false, said_ = false, holding_ = false, broken_ = false, inIndex_ = false;
  std::optional<Drive::Cursor> theirs_, candidate_, sent_; // where they are in ours; where we'll be in theirs once all of it is here; what our last index covers
  std::optional<Drive::Range> held_; // numbers of ours they haven't been told of
  int holdTimer_ = 0, heldTimer_ = 0, retryTimer_ = 0, partTimer_ = 0, gen_ = 0, merging_ = 0, active_ = 0;
  std::deque<Drive::Pull> queue_;
  std::map<std::string, Want> wants_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
