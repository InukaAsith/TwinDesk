// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Multi-device: debugging any device of the mesh from any computer (shared/meshdebug.js, docs/debug.md). The Debug tab and the Local API ask;
// every device answers, if the person there let the asking one debug it.
//   dbg.req {req, from, to, hops, op, args, bin? (put: a base64 piece of the file sent)}
//   dbg.res {req, from, to, part, more, data? (the first part), bin? (a base64 piece), error?, ack?}
// A request or an answer for another device is passed on, four times at most. Big answers go in pieces, each only while the socket has
// little queued, so the session's pings aren't held up; nothing big through Bluetooth; a request passed on is done only when the asker
// and the one that passed it are both let in. engine/test/meshdebug.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include "loop.h"
#include <deque>
#include <optional>
#include <set>

namespace td {

// What a device's tools answer: debuglocal's, or a phone's.
struct DebugAnswer {
  Json data;
  std::string bin; // empty: none
  std::string error; // … then nothing else counts
};
using DebugDone = std::function<void(DebugAnswer)>;
struct DebugFile { std::string name; double size = 0; };

class DebugTools {
public:
  virtual ~DebugTools() = default;
  virtual void hello(DebugDone done) = 0; // {name, version, os, …}
  virtual void files(std::function<void(std::vector<DebugFile>, std::string error)> done) = 0;
  virtual void read(const std::string &file, double from, double len, DebugDone done) = 0; // a part of one of them, in bin
  // status, verbose, shot, diag, run, restart, put (with bin), update
  virtual void act(const std::string &op, const Json &args, std::string bin, DebugDone done) = 0;
  virtual bool granted(const std::string &, const Json &) { return false; } // put, update: begun while any command was allowed
};

class MeshDebug {
public:
  struct Entry { double at; std::string from, to, op; bool ok; std::string error; }; // served: from; asked: to
  struct Hooks {
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::string(const std::string &id)> route; // the connected device to send to for that one; "": none
    std::function<std::string(const std::string &id)> name;
    std::function<bool(const std::string &id)> ble; // it's reached through Bluetooth
    std::function<double(const std::string &id)> queued; // bytes waiting on its socket
    std::function<std::vector<std::string>()> allowed; // let in
    std::function<bool()> anyCommand; // Allow any command is on now
    std::function<DebugTools *(const std::string &id)> phone; // a phone connected here: answered for here; null: it isn't
    std::function<void(const std::string &key, bool on)> hold; // Quiet::hold
    std::function<void(const Entry &)> served, asked; // the Activity list
    std::function<void(const std::string &)> log;
    std::function<std::string()> chance; // four letters, for the number of a request
  };
  MeshDebug(Clock &clock, std::string self, DebugTools &local, Hooks h);
  ~MeshDebug();
  MeshDebug(const MeshDebug &) = delete;
  MeshDebug &operator=(const MeshDebug &) = delete;

  void message(const Json &m, const std::string &from); // dbg.*
  // The answer's error: 'not allowed', 'bluetooth', …, or 'unreachable', 'no answer', 'timeout'. bin: put's piece.
  void ask(const std::string &to, const std::string &op, const Json &args, DebugDone done, const std::string *bin = nullptr);
  bool answers(const std::string &id) const; // false: it didn't, a short while ago

  static const std::vector<std::string> &ops();
  static constexpr size_t kPiece = 128 * 1024; // of bin, in one message

private:
  struct Pending {
    std::string to, op;
    DebugDone done;
    std::string bin;
    Json data;
    bool got = false;
    int first = 0, all = 0;
  };
  struct Out { Json m; int tries = 0; std::function<void()> then; };
  struct Queue { std::deque<Out> out; int timer = 0; bool going = false; };
  struct Serving;

  void finish(const std::string &req, DebugAnswer a);
  void answered(const Json &m, const std::string &sender);
  void asked(const Json &m, const std::string &sender);
  void pass(Json m, const std::string &sender, bool answer);
  void serve(const Json &m, const std::string &sender, DebugTools *phone);
  void pieces(std::shared_ptr<Serving> s);
  void act(const std::string &op, const Json &args, bool allowed, bool ble, bool self, const std::string *bin, DebugTools &t, DebugDone done);
  void logPart(const Json &args, bool ble, DebugTools &t, DebugDone done);
  void queue(const std::string &id, Json m, std::function<void()> then = {});
  void pump(const std::string &id);

  Clock &clock_;
  const std::string self_;
  DebugTools &local_;
  const Hooks on_;
  int n_ = 0;
  std::map<std::string, Pending> pending_;
  std::deque<std::string> seen_; // from:req of requests passed on or served
  std::map<std::string, std::pair<std::string, int64_t>> back_; // from:req → where the answer goes, and since when
  std::map<std::string, int64_t> silent_; // who didn't answer, and when
  std::set<std::string> heard_, said_; // who answered once; what the log has already
  std::map<std::string, Queue> queues_;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
