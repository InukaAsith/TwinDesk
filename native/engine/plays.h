// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays: on this computer, for a phone's Media page (shared/pcnow.js) and for the Device page's own card (shared/ownmedia.js); on
// the phone, for that card (shared/nowplaying.js); and a call that pauses what plays here (shared/callpause.js). One to one.
// engine/test/plays.js holds them against the JavaScript.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <memory>
#include <string>

namespace td {

class PcNow { // one phone's
public:
  struct Media { // web/pcmedia.js
    std::function<void(bool)> active;
    std::function<Json()> state;
    std::function<std::string()> art;
    std::function<void(const std::string &)> act;
  };
  struct Hooks {
    Media media;
    std::function<bool(bool &ble)> phone; // is one there
    std::function<void(const Json &)> send;
  };
  explicit PcNow(Hooks h) : h_(std::move(h)) {}
  void changed() { send(); }
  void closed(); // the phone went
  bool message(const Json &m); // pc.media.want, pc.media.ctl

private:
  void send();
  const Hooks h_;
  bool want_ = false, none_ = true;
  std::string sentArt_; // the artwork the phone has: sent only when it changes
};

class NowPlaying { // one phone's
public:
  struct Hooks {
    std::function<int64_t()> now;
    std::function<bool()> on;      // Audio › Media controls on the Phone page
    std::function<bool()> android; // it's here
    std::function<void(const Json &)> send;
    std::function<void()> change;
  };
  explicit NowPlaying(Hooks h) : h_(std::move(h)) {}
  void apply(); // the setting changed, or the phone came: asked for, or not any more
  void closed();
  bool message(const Json &m); // phone.media
  void control(const std::string &a, const Json &pos);
  Json view() const;

private:
  const Hooks h_;
  Json now_; // null: nothing
  std::string why_;
  int64_t lastPlay_ = 0;
};

class OwnMedia { // answers only
public:
  using Done = std::function<void(const Json &)>;
  struct Mac { // its Now Playing stream (web/pcmedia.js)
    virtual ~Mac() = default; // it ends
    virtual void begin(std::function<void()> change) = 0;
    virtual Json state() = 0;
    virtual void position(Done done) = 0;
    virtual std::string art() = 0;
    virtual bool streams() = 0; // it may seek
    virtual void act(const std::string &cmd) = 0;
    virtual void seek(double seconds) = 0;
  };
  struct Hooks {
    std::string os; // win, linux, mac
    std::function<void(const std::string &cmd, Json args, std::function<void(bool ok, const Json &)>)> helper; // Windows: deckMedia, deckMediaCtl
    std::function<void(std::function<void(const Json &player)>)> now; // Linux (mpris.h); null: none
    std::function<void(const std::string &cmd)> act;
    std::function<void(double seconds)> seek;
    std::function<void(const std::string &url, std::function<void(const std::string &)>)> cover;
    std::function<std::unique_ptr<Mac>()> mac;
  };
  OwnMedia(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~OwnMedia() { *alive_ = false, clock_.cancel(end_); }
  OwnMedia(const OwnMedia &) = delete;
  OwnMedia &operator=(const OwnMedia &) = delete;
  void ask(const Json &o, Done done); // {have} or {a, pos}

private:
  void stream(std::function<void(Mac *)> then);
  void give(const Json &p, const Json &o, std::function<void(std::function<void(const std::string &)>)> cover, const Done &done);
  Clock &clock_;
  const Hooks h_;
  std::unique_ptr<Mac> mac_;
  int end_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class CallPause {
public:
  struct Hooks {
    std::function<void(std::function<void()>)> poll;
    std::function<bool()> playing;
    std::function<void(const std::string &)> act;
    std::function<bool()> on;
  };
  CallPause(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~CallPause() { *alive_ = false, clock_.cancel(timer_); }
  CallPause(const CallPause &) = delete;
  CallPause &operator=(const CallPause &) = delete;
  void call(const Json &call); // null: over

private:
  Clock &clock_;
  const Hooks h_;
  bool paused_ = false, busy_ = false, active_ = false; // paused_: this paused it, and owes a play
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
