// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which desktop (Space) of a Mac a viewer may move, on the display it is being shown, and moving it: shared/mac-spaces.js,
// mac/space-switch.js and what a viewer may mirror of shared/screen-pick.js. A desktop moves only when a fresh read of the
// helper's shows it on that display and no other; anything less is a refusal, and Mission Control isn't opened.
#pragma once
#include "json.h"
#include "loop.h"
#include <deque>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace td::spaces {

// A connection as the session has it now: its socket may be replaced under it.
struct Conn {
  bool authed = false, released = false, open = false; // open: its socket is
  const void *ws = nullptr, *alt = nullptr;            // alt: the one before, after a resume
  std::string device;
};
using Who = std::shared_ptr<Conn>;
struct Session { // one device's, with several devices
  bool connected = false, linkUp = false, hostUp = false;
  Who link, ctx;
};
using Still = std::function<bool()>; // whether the one who asked is still there; empty: may not ask

constexpr size_t kMaxDisplays = 8, kMaxListed = 64, kMaxCount = 256;
// "The view can't be read": neither one nor none.
inline Json unread() { return Json(false); }

int dirOf(const Json &msg);
Json absoluteRequest(const Json &msg); // null: previous or next (or neither); {error}; or the choice
Json viewedDisplay(const Json &state);
Json resolveTarget(const Json &target, const Json &msg); // {ok, displayId} or {ok: false, why}
Json viewToken(const Json &target);
bool sameView(const Json &captured, const Json &live);
bool fenceView(const Json &started, const Json &now);
struct Slot {
  std::optional<std::string> key;
  int64_t generation = 0;
};
int64_t noteGeneration(Slot &s, const std::string &key);
Json planSwitch(const Json &look, const Json &request);
Json planSelect(const Json &look, const Json &request);
Json desktopCatalog(const Json &look, const Json &viewed, const Json &named, bool offerDisplays);
Json shareable(const Json &displays); // real displays only: the virtual one is Extend, not a choice
Json catalogOffer(const Json &displays, bool mesh, bool remote, bool held); // {named, offerDisplays}
bool offerSpaces(const Json &look, const Json &viewed);
std::string spaceHold(const Json &look);
Still streamInputGate(const Who &ctx, std::function<Who()> current);
Still meshGate(std::function<std::shared_ptr<Session>()> session, const Who &source);
Who meshSource(const std::shared_ptr<Session> &session, const void *sock);
std::string finger(const Json &look);

using Done = std::function<void(const std::string &why, const Json &v)>; // why: empty when it worked
using Request = std::function<void(const char *cmd, Json args, Done)>;    // the helper

// screen.space from a viewer. One after the other; the display is the one it looked at when the message came.
class SpaceSwitch {
public:
  struct Hooks {
    Request request;
    std::function<bool()> enabled; // remote input is on
    std::function<Still(const Who &)> authorize;
    std::function<Json(const Who &)> target;           // {id, generation?, session?}; null: none
    std::function<void(const Who &, const Json &)> reply;
    std::function<Json()> names;                       // the displays' names; null: can't be read
    std::function<bool()> offerDisplays;
  };
  SpaceSwitch(Clock &clock, Hooks hooks) : clock_(clock), on_(std::move(hooks)) {}
  ~SpaceSwitch();
  SpaceSwitch(const SpaceSwitch &) = delete;

  void message(const Json &msg, const Who &ctx);

private:
  struct Run;
  using R = std::shared_ptr<Run>;
  void next();
  void one(const R &r);
  void looked(const R &r, const std::string &why, const Json &look);
  void press(const R &r, const Json &plan);
  void watch(const R &r);
  void abort(const R &r, std::function<void()> then);
  std::string lost(const Run &r) const;
  Json live(const Run &r) const;
  void done(const R &r, const Json &body);

  Clock &clock_;
  Hooks on_;
  std::deque<R> waits_;
  R now_;
  int64_t seq_ = 0;
  std::shared_ptr<char> alive_ = std::make_shared<char>();
};

// The last look at the desktops. By itself asked again once a second at most; force is the viewer's own ask. It counts
// only while who asked, and the display they look at, are still the ones it began with.
class SpaceLook {
public:
  struct Ask {
    bool force = false;
    Still still;
    std::function<Json()> view;
    std::function<void()> fresh, stale;
  };
  SpaceLook(Clock &clock, Request request, std::function<void()> changed) : clock_(clock), request_(std::move(request)), changed_(std::move(changed)) {}
  const Json &current() const { return look_; }
  void refresh(Ask ask);

private:
  void finish(const Ask &ask, const Json &started, const Json &look);
  Clock &clock_;
  Request request_;
  std::function<void()> changed_;
  Json look_;
  std::string finger_;
  int64_t at_ = 0;
  bool busy_ = false, again_ = false, againForce_ = false;
  Ask againAsk_;
  std::shared_ptr<char> alive_ = std::make_shared<char>();
};

// screen.desktops: the viewer's ask for a fresh list. The answer has its number, so a late one can be dropped.
class DesktopRefresh {
public:
  struct Hooks {
    std::function<Still(const Who &)> authorize;
    std::function<Json(const Who &)> view; // viewToken's
    std::function<void(const Who &, const Json &)> reply;
  };
  DesktopRefresh(SpaceLook &look, Hooks hooks) : look_(look), on_(std::move(hooks)) {}
  void message(const Json &msg, const Who &ctx);

private:
  SpaceLook &look_;
  Hooks on_;
};

} // namespace td::spaces
