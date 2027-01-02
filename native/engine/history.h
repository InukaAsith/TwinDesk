// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/{histkeep,histkeeper}.js: History › Keep history. The clipboard's Recent and the notifications kept on this
// computer, encrypted, when the person turns it on. The files are the ones earlier versions wrote.
// Writing never needs the keychain: each line is sealed to a public key. The private one is kept wrapped by the system's
// safe storage, asked only by unlock(), when a history is looked at.
#pragma once
#include "cliprules.h"
#include "json.h"
#include <atomic>
#include <condition_variable>
#include <deque>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <thread>

namespace td {

class Safe;

// One history's file: a log of sealed records, one a line: {t, k, n, c}. For one thread; what goes wrong is thrown.
class HistKeep {
public:
  struct Wrap { // the system's safe storage; both throw
    std::function<std::string(const std::string &)> encrypt, decrypt;
  };
  static Wrap wrap(Safe &s); // s: for this alone, as it's asked on another thread
  HistKeep(const std::filesystem::path &dir, const std::string &name, Wrap w, size_t max = 2000);

  void setOn(bool on, int days);
  void add(const Json &items); // each with its time (at)
  Json unlock(int64_t now); // everything kept, newest first
  void prune(int64_t now); // old lines go without being opened
  void clear();
  void remove(const Json &items); // these alone; of a copied text every one of it, as the page shows one

private:
  std::string pub() const; // "": none yet
  void makeKeys();
  Json seal(const Json &items) const;
  Json open(const Json &rec, const std::string &priv) const;
  std::vector<std::string> lines() const;
  void compact();
  void forget();
  bool old(const Json &x, int64_t now) const;

  const std::filesystem::path file_, keyFile_;
  const Wrap wrap_;
  const size_t max_;
  bool on_ = false;
  int days_ = 7;
  std::optional<Json> unlocked_;
};

// Both of them, and the settings page's card. The files, the sealing and the keychain's question are on a thread of its own.
class HistoryKeeper {
public:
  enum What { Clip, Notifs };
  struct Hooks {
    std::function<void(std::function<void()>)> post; // onto the loop
    std::function<int64_t()> now;
    std::function<std::vector<clip::Item>()> clips; // Recent now
    std::function<void(std::function<std::vector<clip::Item>(std::vector<clip::Item>)>)> putClips; // another list, made from the one there
    std::function<double()> size; // settings.clipboard.historySize
    std::function<Json()> notifs;
    std::function<void(Json)> putNotifs;
    std::function<void()> change;
  };
  HistoryKeeper(const std::filesystem::path &dir, HistKeep::Wrap w, Hooks h);
  ~HistoryKeeper(); // what's still to be written is
  HistoryKeeper(const HistoryKeeper &) = delete;
  HistoryKeeper &operator=(const HistoryKeeper &) = delete;

  // From Clip and Notifs: `remembered`, `fresh`, `cleared` of theirs.
  void remembered(const clip::Item &top); // the newest in Recent, after each copy
  void fresh(const Json &items);
  void cleared(What w);
  void removed(const clip::Item &i);
  void removed(const Json &notifs);

  // {do: 'set', save, days} | {do: 'unlock', what: 'clip'|'notifs'} | {do: 'clear'}. done: the view, once it's done.
  void act(const Json &r, std::function<void(const Json &)> done = {});
  void after(std::function<void()> done); // once what's asked so far is written
  Json view() const;
  static std::vector<clip::Item> joined(std::vector<clip::Item> cur, const Json &kept, double max);

private:
  struct Part {
    HistKeep keep; // the thread's
    bool open = false;
    uint64_t gone = 0; // cleared or turned off this many times: what was being opened doesn't come back
  };
  void later(std::function<void()> job);
  void work();
  void back(std::function<void()> fn); // onto the loop, if we're still there
  void save();
  void set(const Json &r, std::function<void()> done);
  void unlock(What w, std::function<void()> done);
  Json now(What w) const; // what's in the list, as it's kept

  const std::filesystem::path dir_;
  const Hooks h_;
  Json cfg_{{"save", false}, {"days", 7}};
  Part parts_[2];
  std::string error_;
  std::set<std::string> seen_; // notifications kept already
  std::shared_ptr<int> alive_ = std::make_shared<int>(0);
  std::mutex lock_;
  std::condition_variable wake_;
  std::deque<std::function<void()>> jobs_;
  bool over_ = false;
  std::thread thread_;
};

} // namespace td
