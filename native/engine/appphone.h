// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's Calls, Messages, Photos and Files (phonehub.h) in TwinDesk without Node.js.
#pragma once
#include "appcallwin.h"
#include "board.h"
#include "phonehub.h"

namespace td {

class AppPhone {
public:
  struct Hooks {
    std::function<void(const Json &)> page;   // an answer, for our window
    std::function<int()> window;              // its number
    std::function<void()> asked;              // files come that were asked for here
    std::function<void(const std::vector<std::string> &, const std::string &batch, std::function<void(bool)>)> files;
    std::function<void()> bluetooth;          // this computer's settings of it
    std::function<void()> called;             // a call came, changed or ended
    std::function<bool()> taken;              // an iPhone's call has the call window
    std::function<bool()> adb;                // the phone is reached with it now
    std::function<void(const std::string &line, int ms, Adb::Done)> shell;
    std::function<std::unique_ptr<PhoneHub::Sound>(std::function<void()> change)> sound; // a call's, over TwinDesk's connection
  };
  AppPhone(AppPart part, Board &board, AppCallWin &window, std::string &no, Hooks h);
  ~AppPhone();
  AppPhone(const AppPhone &) = delete;
  AppPhone &operator=(const AppPhone &) = delete;

  void welcome(); // the session
  void closed();
  static bool ours(const std::string &t);
  void message(const Json &m); // one of those

  void act(const Json &r) { hub_->act(r); } // what the pages ask
  bool waits(const std::string &name, const std::function<void(const Json &)> &answer);
  Json view() const { return hub_->view(); }
  bool busy() const { return hub_ && hub_->call().kind() == Json::Object; } // with a call

private:
  void copy(const std::string &bytes);
  void popup();
  std::optional<PhoneHub::Peer> peer() const;
  const AppPart p_;
  Board &board_;
  AppCallWin &window_;
  std::string &no_;
  const Hooks h_;
  Json s_; // settings.hub: the hub changes it in place
  int session_ = 0;
  std::optional<PhoneHub::Peer> here_;
  std::unique_ptr<PhoneHub> hub_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// A picture's size from its first bytes, before anything decodes it: a few KB can become gigabytes. JPEG, PNG and WebP; nothing: another.
std::optional<std::pair<int, int>> pictureSize(std::string_view b);

} // namespace td
