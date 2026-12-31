// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// KDE's windows on Wayland, one stream each and one for each menu over them (linux/sender.js kdeFeeds): kdeframes.h with
// the real kde-capture, on a thread of its own. Everything here may be called from any thread.
#pragma once
#include "../kdeframes.h"
#include "grab.h"
#include <map>
#include <thread>

namespace td::kde {

class Feeds {
public:
  using Failed = std::function<void(int session, const std::string &why)>; // on its thread
  explicit Feeds(Failed failed);
  ~Feeds();
  // The pictures of `uuid`, by kde-capture at `program`; of a menu over `parent`'s window when that's a session.
  std::shared_ptr<Grab> start(int session, const std::string &program, const std::string &uuid, int parent, int fps);
  void live(int session);
  void sent(int session);
  void geometry(int session, const Json &info);
  void stop(int session);

private:
  struct Feed {
    std::string uuid;
    std::shared_ptr<Capture> capture;
    LayerPtr layer;
    bool menu = false;
  };
  Feed *of(int session);
  std::function<void()> open(int session, const std::string &program, const std::string &uuid, int fps, const std::shared_ptr<Frames> &to);
  void fail(int session, const std::string &why);
  const Failed failed_;
  std::map<int, Feed> feeds_; // on its thread
  Loop loop_;
  std::thread thread_;
};

} // namespace td::kde
