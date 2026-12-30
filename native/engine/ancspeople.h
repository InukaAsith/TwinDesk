// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's contacts and last calls over Bluetooth, and answering its texts, with no app on it: shared/{ancsbook,ancstext}.js.
// In memory only, never written.
#pragma once
#include "ancs.h"

namespace td {

class AncsBook {
public:
  struct Hooks {
    std::function<void(const std::string &cmd, const Json &args)> helper;
    std::function<std::string()> name, addr; // the iPhone's
    std::function<bool()> allowed;           // it gave them before: read when it links
    std::function<void()> allow;
    std::function<void()> change;
    std::function<void(std::function<void()> job, std::function<void()> then)> work; // job on another thread, then here
  };
  AncsBook(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  void pull(bool force); // not while it's under an hour old
  void linked() { if (h_.allowed()) pull(false); }
  void event(const std::string &name, const Json &m);
  void exit();
  const std::string &state() const { return state_; } // "", reading, ok, refused (Sync Contacts is off there), failed
  const Json &contacts() const { return book_->contacts; } // [{name, numbers: [{n, label}]}]
  std::string nameOf(const std::string &number) const;
  Json merge(const Json &calls) const; // the iPhone's own list with what came here since
  void forgetCalls() { calls_ = Json::List{}, stamp_++; }
  int stamp() const { return stamp_; }

private:
  struct Number { std::string digits, name; };
  struct Book {
    Json contacts = Json::List{};
    std::unordered_map<std::string, std::vector<Number>> byEnd; // by the last nine digits
  };
  static std::shared_ptr<Book> book(const std::string &text);
  static Json past(const std::string &text);
  void over(const std::string &what);
  Clock &clock_;
  const Hooks h_;
  std::string state_, why_;
  std::shared_ptr<const Book> book_ = std::make_shared<Book>();
  Json calls_ = Json::List{};
  int64_t at_ = 0;
  std::map<std::string, std::string> parts_; // what still comes
  int left_ = 0, turn_ = 0, stamp_ = 1;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// A notification says who by name, never the number. It's looked up in the iPhone's own inbox by the message being answered, else in its
// contacts, and only used when there's exactly one: a text to the wrong person can't be taken back.
class AncsText {
public:
  struct Hooks {
    std::function<void(const std::string &cmd, const Json &args)> helper;
    std::function<std::string()> name, addr;
    std::function<Json()> contacts;
  };
  AncsText(Clock &clock, AncsLog &log, Hooks h) : clock_(clock), log_(log), h_(std::move(h)) {}
  ~AncsText();
  void reply(const std::string &key, std::string text, std::function<void(const Json &)> done); // {ok} or {why, maybe}
  void event(const std::string &name, const Json &m);
  void exit();

private:
  using Done = std::function<void(const Json &)>;
  void ask(const char *cmd, Json args, bool sending, Done done);
  void answer(const Json &r);
  void find(const std::shared_ptr<AncsLog::Thread> &t, std::function<void(const std::string &to, const Json &why)> done);
  Clock &clock_;
  AncsLog &log_;
  const Hooks h_;
  int n_ = 0;
  struct Wait { int n, timer; bool sending; Done done; };
  std::unique_ptr<Wait> wait_; // one at a time
  std::map<std::string, std::string> known_; // a conversation's address, once found
  bool busy_ = false;
};

} // namespace td
