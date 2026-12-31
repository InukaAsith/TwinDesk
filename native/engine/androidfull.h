// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The full Android build (TwinDesk-<version>-full.apk, notification access), which the computers install over the phone's TwinDesk through
// wireless debugging: shared/androidfull.js. A copy next to the app or in the checkout comes first; else it's downloaded from this version's
// release, checked against the SHA-256 GitHub gives for it and kept, so the next install needs no network. The disk's work is on a thread.
#pragma once
#include "fetch.h"
#include "inorder.h"
#include "json.h"
#include <map>
#include <memory>
#include <set>

namespace td {

class AndroidFull {
public:
  struct Where {
    std::string vendor, dist; // a copy that's here already: the file next to the app; the folder of the Android build
    std::string version, cache;
  };
  using Progress = std::function<void(double part)>;
  using Done = std::function<void(const std::string &path, const std::string &error)>; // as PhoneBridge::Hooks::apk
  // fetch: tests. It keeps what it needs until done.
  using Get = std::function<void(Fetch::Ask, Fetch::Progress, Fetch::Done, uint64_t length)>;
  AndroidFull(Loop *loop, Where where, Get get = {});

  void file(Progress progress, Done done); // a second Install click joins the one that's running

private:
  void ask();
  void download(const Json &asset);
  void end(const std::string &path, const std::string &error);
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }

  const Where at_;
  const std::string name_;
  Get get_;
  std::unique_ptr<Fetch> fetch_;
  std::vector<Progress> listeners_;
  std::vector<Done> waiting_;
  int parts_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  InOrder disk_;
};

} // namespace td
