// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files on their way, said by the little notice and in a notification with a live progress bar, one each way: the batches' parts of
// {linux,windows}/main.js, linux/liveprogress.js (Windows' helper has its own, Toast.cs).
#pragma once
#include "apppart.h"
#include "drop.h"
#include "program.h"
#include "receive.h"
#include <map>

namespace td {

class AppProgress {
public:
  struct Hooks {
    std::function<void(const char *kind, const Json &text)> popup;
    std::function<std::string(const std::string &key, const Json &vars)> t; // in the person's language
    std::function<std::string(const std::string &id)> name; // that device's
    std::string icon; // Linux: a file
    std::string aumid; // Windows
    std::function<void(const std::string &)> title; // the Mac, one device: beside the menu bar icon; missing with several
  };
  AppProgress(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {}
  void coming(const std::string &id, const Receive::Progress &b);
  void came(const std::string &id, const Receive::Ended &b);
  void going(const std::string &id, const FileSender::Progress &b);
  void closed(const std::string &id, const std::string &name);

private:
  enum Tag { In, Out };
  struct Live {
    std::string who; // it's about
    int64_t at = 0;  // when it was last updated; 0: none showing
    unsigned id = 0; // Linux: its number; 0: none yet
    bool busy = false; // it's being shown: updates in between are dropped, the next one says it all
    std::optional<std::pair<std::string, std::string>> pending; // how it ended, waiting for its number: it replaces that one, not a second one
    std::unique_ptr<Program> run;
  };
  void popup(const char *kind, const Json &text, bool done = false);
  void progress(Tag tag, const std::string &title, const std::string &body, double got, double total, const std::string &name);
  void done(Tag tag, const std::string &title, const std::string &body);
  void notify(Tag tag, const std::string &title, const std::string &body, const std::string &hints, int ms, unsigned replace, bool last);
  const AppPart p_;
  const Hooks h_;
  Live live_[2];
  int64_t popped_ = -1000;
  struct Way { double got = 0, total = 0; int64_t at = 0; };
  std::map<std::string, Way> way_[2]; // the Mac: what's on its way
#ifdef __APPLE__ // the percentages: of all that's on its way, each way
  void moved(Tag tag, const std::string &key, double got, double total);
  void titled();
  std::string title_;
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
#endif
};

} // namespace td
