// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files sent and taken, with everything they need: fast files both ways of going (files.h, fx2.h), who takes them (receive.h),
// what's half here (partials.h), who sends them (sending.h), what waits to go (outbox.h), and the Files page's list
// (shared/transfers.js TransferQueue). One device at a time.
#pragma once
#include "fx2.h"
#include "receive.h"
#include "sending.h"

namespace td {

class FileBox {
public:
  struct Hooks {
    std::function<std::optional<FilesSession>()> session;
    std::function<bool(const Json &)> send; // to the device
    std::function<Receive::Peer()> peer; // the one connected
    std::function<bool()> ble;
    std::function<int64_t()> backlog; // bytes waiting on the session's socket
    std::function<const Json &()> settings; // settings.files
    std::function<void()> change;
    std::function<void(bool)> busy; // bytes move: the computer stays awake, and the session is asked after more often
    std::function<void(const std::string &)> reveal, open; // in the file manager; as a double click does
    std::function<void(const char *cmd, Json args, std::function<void(const Json &)>)> helper; // null: it couldn't
    std::function<void(const Receive::Ended &)> pasted; // a batch we asked for with a paste is over
    std::function<void(const std::string &)> log;
  };
  // data: our folder. downloads: the system's.
  FileBox(Loop &loop, const std::string &data, std::string downloads, const std::string &key, const std::string &cert, Hooks hooks);
  ~FileBox();
  FileBox(const FileBox &) = delete;
  FileBox &operator=(const FileBox &) = delete;

  // For the server.
  Net net;
  bool request(const HttpServer::AskedPtr &a) { return files_->request(a); }
  int fx2Port() const { return fx2_ ? fx2_->port() : 0; }
  bool fx2Wait(int ms, std::function<void()> done) { return fx2_ && fx2_->whenReady(ms, [done](bool) { done(); }); }

  bool warm() { return fx2_ && (fx2_->warm(), fx2_->client()); } // started for a hello: is it here?
  void connected();
  void closed();
  bool message(const Json &m); // true: it was about files

  std::string folder(); // where they go now
  Json view(); // over the state's files
  void act(const std::string &op, const Json &id); // a button of the list
  void reveal(int recent) { receive_->reveal(recent); }
  void clearRecent() { receive_->clearRecent(), sending_->clear(), on_.change(); }
  Sending &sending() { return *sending_; }
  Receive &receive() { return *receive_; }
  Disk &disk() { return disk_; }
  Outbox &outbox() { return outbox_; }

private:
  Json transfers();
  void move();
  Outbox::Hooks waits();
  std::optional<Outbox::Who> who() const;

  Loop &loop_;
  const std::string downloads_;
  const Hooks on_;
  places::Received received_;
  Outbox outbox_; // before the disk: it writes last, once nothing else does
  Disk disk_;
  std::unique_ptr<Fx2> fx2_;
  Partials partials_;
  Transfers tx_;
  Receive::Shared shared_;
  std::unique_ptr<Receive> receive_;
  std::unique_ptr<Files> files_;
  std::unique_ptr<Sending> sending_;
  int awake_ = 0;
};

} // namespace td
