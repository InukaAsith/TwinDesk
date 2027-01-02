// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's terminal on a phone or tablet: its Terminal page opens a shell here (pty.h) over the session they're paired on, so
// no SSH server, key or password is needed. The person here allows each phone once. docs/protocol.md, term.*
#pragma once
#include "json.h"
#include "pty.h"
#include <map>
#include <optional>
#include <set>

namespace td {

class PhoneTerm {
public:
  struct Peer { std::string name; bool phone = false; };
  using Open = std::function<std::unique_ptr<Pty>(int cols, int rows, Pty::Hooks, std::string &why)>;
  struct Hooks {
    std::string name; // this computer's
    std::function<std::optional<Peer>(const std::string &id)> peer; // while it's connected
    std::function<bool()> on; // the Terminal module
    std::function<std::vector<std::string>()> allowed; // settings.terminal.phones
    std::function<void(const std::vector<std::string> &)> allow;
    std::function<void(const std::string &name, std::function<void(bool)>)> ask; // the person here
    std::function<void(const std::string &id, const Json &)> send;
    std::function<Json()> ssh; // {user, port} where an SSH server runs, for another terminal app; else null
    std::function<void()> changed;
    std::function<void(const std::string &)> log;
    Open open;
  };
  static constexpr size_t kAhead = 256 * 1024, kKept = 128 * 1024, kPiece = 24 * 1024; // sent and not read yet; kept for a phone that comes back; one message's
  static constexpr int kMost = 6, kAwayMs = 10 * 60 * 1000;

  PhoneTerm(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~PhoneTerm();
  PhoneTerm(const PhoneTerm &) = delete;
  PhoneTerm &operator=(const PhoneTerm &) = delete;

  void welcome(const std::string &id);
  void closed(const std::string &id);
  bool message(const Json &m, const std::string &from); // true: it was for this
  void set(const std::string &id, bool on); // the page's switch
  void apply(); // the settings changed
  void forget(const std::string &id) { set(id, false); }
  Json view(const Json &known) const; // the phones among the known devices: [{id, name, on, open}]

private:
  struct One {
    std::string of, id; // whose, and what it calls it
    std::unique_ptr<Pty> pty;
    std::string kept; // the last of what was drawn
    size_t ahead = 0;
    bool there = true; // the phone is
    int timer = 0;
  };
  using It = std::map<int, One>::iterator;
  bool may(const std::string &id) const;
  It find(const std::string &of, const std::string &id);
  void open(const std::string &of, const std::string &id, int cols, int rows);
  void start(const std::string &of, const std::string &id, int cols, int rows);
  void draw(One &x, const std::string &b);
  void drop(It x, const char *why);
  void allow(const std::string &of, bool on);
  void ask(const std::string &of);
  void can(const std::string &id);

  Clock &clock_;
  const Hooks h_;
  std::map<int, One> all_;
  struct Want { std::string id; int cols = 80, rows = 24; };
  std::map<std::string, Want> asking_; // the person here is being asked about this phone: what it opens once it may
  int next_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
