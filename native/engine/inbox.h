// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The files another device sends, with everything they need: fast files both ways of going (files.h, fx2.h), who takes them
// (receive.h), what's half here (partials.h), and the Files page's list (shared/transfers.js TransferQueue, what comes in).
// One device at a time. Sending is not here yet.
#pragma once
#include "fx2.h"
#include "receive.h"

namespace td {

class Inbox {
public:
  struct Hooks {
    std::function<std::optional<FilesSession>()> session;
    std::function<bool(const Json &)> send; // to the device
    std::function<Receive::Peer()> peer; // the one connected
    std::function<const Json &()> settings; // settings.files
    std::function<void()> change;
    std::function<void(bool)> busy; // bytes move: the computer stays awake, and the session is asked after more often
    std::function<void(const std::string &)> reveal, open; // in the file manager; as a double click does
    std::function<void(const char *cmd, Json args, std::function<void(const Json &)>)> helper; // null: it couldn't
    std::function<void(const std::string &)> log;
  };
  // data: our folder. downloads: the system's.
  Inbox(Loop &loop, const std::string &data, std::string downloads, const std::string &key, const std::string &cert, Hooks hooks);
  ~Inbox();
  Inbox(const Inbox &) = delete;
  Inbox &operator=(const Inbox &) = delete;

  // For the server.
  Net net;
  bool request(const HttpServer::AskedPtr &a) { return files_->request(a); }
  int fx2Port() const { return fx2_ ? fx2_->port() : 0; }
  bool fx2Wait(int ms, std::function<void()> done) { return fx2_ && fx2_->whenReady(ms, [done](bool) { done(); }); }

  void connected();
  void closed();
  bool message(const Json &m); // true: it was about files

  std::string folder(); // where they go now
  Json view(); // over the state's files
  void act(const std::string &op, const Json &id); // a button of the list
  void reveal(int recent) { receive_->reveal(recent); }
  void clearRecent() { receive_->clearRecent(), on_.change(); }

private:
  Json transfers();
  void move();

  Loop &loop_;
  const std::string downloads_;
  const Hooks on_;
  places::Received received_;
  Disk disk_;
  std::unique_ptr<Fx2> fx2_;
  Partials partials_;
  Transfers tx_;
  Receive::Shared shared_;
  std::unique_ptr<Receive> receive_;
  std::unique_ptr<Files> files_;
  int awake_ = 0;
};

} // namespace td
