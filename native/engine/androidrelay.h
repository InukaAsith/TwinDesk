// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An Android phone's screen on any computer of the mesh, through the one it's connected to: shared/android-relay.js. Which phones a computer
// serves goes to every other (phone.screens); ours get a scrcpy session of their own while they're watched, with wireless debugging held up.
#pragma once
#include "phonerelay.h"

namespace td {

class AndroidRelay {
public:
  struct Phone { // one that's connected here
    std::string id, name;
    std::function<void(bool on)> hold; // adb wanted for the mesh, or not
    std::function<bool()> ready;       // adb is up
    std::function<std::string()> why;  // it isn't: what the bridge says
    std::function<std::shared_ptr<PhoneShow>(PhoneViews::ShowHooks, ShowTo)> open; // a session for its screen, no sound; not started
  };
  AndroidRelay(Clock &clock, const RelayMesh &mesh, ScreenHost &host, std::function<std::vector<Phone>()> phones, std::function<void()> change); // change: what others serve did
  ~AndroidRelay();
  AndroidRelay(const AndroidRelay &) = delete;
  AndroidRelay &operator=(const AndroidRelay &) = delete;

  void refresh(); // ours may have changed
  void welcome(const std::string &id); // a session began, or ended
  void closed(const std::string &id);
  bool message(const Json &m, const std::string &from); // phone.screens
  Json cableFor(const std::string &phone) const; // {relay: {host, id, os}}, or null
  Json screens() const;                          // [{id, name, os}]: what the others serve now

private:
  class Screen;
  struct Own {
    std::shared_ptr<Screen> show;
    int watched = 0, idle = 0;
    android::KeyState keys;
  };
  std::vector<Phone> ours() const;
  std::shared_ptr<SharedShow> session(const std::string &phone);
  void drop(const std::string &phone);
  void done(const std::string &phone);
  void input(SharedShow &s, const std::string &phone, const Json &m, const ScreenHost::Size &z);

  Clock &clock_;
  const RelayMesh &mesh_;
  const std::function<std::vector<Phone>()> phones_;
  const std::function<void()> change_;
  Json mine_ = Json::List{}; // what we said last
  std::vector<std::pair<std::string, Json>> theirs_;
  std::vector<std::pair<std::string, std::shared_ptr<Own>>> own_;
};

} // namespace td
