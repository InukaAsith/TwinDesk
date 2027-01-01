// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's calls in the call window, with no app on it: shared/ancscall.js. A call is known from either of two links, whichever says it
// first: ANCS (who rings, Answer and Decline), and the hands-free, this computer as the phone's headset (the call itself, its time, Mute,
// End, a number to call, its sound here or there). A call answered on the iPhone keeps its sound there.
#pragma once
#include "ancs.h"
#include "phonehub.h"

namespace td {

class AncsCalls {
public:
  class Audio : public PhoneHub::Audio { // the hands-free
  public:
    virtual bool line() const { return false; } // it has what's below (Windows')
    virtual std::string status() const { return ""; } // incoming, dialing, talking, held, ended, lost
    virtual Json who() const { return Json(); }       // {name, number, out}
    virtual void answer() {}
    virtual void end() {}
    virtual void dial(const std::string &) {}
    virtual void release() {} // the phone takes its call back
  };
  class Bridge { // the call's sound between its line and the microphone and speaker picked (callbridge.js)
  public:
    virtual ~Bridge() = default;
    virtual std::string state() const = 0; // off, starting, on, failed
    virtual void start(const Json &) = 0;  // {phone, mic, out, muted}
    virtual void mute(bool on) = 0;
    virtual void stop() = 0;
  };
  struct Hooks {
    std::function<std::unique_ptr<Audio>(PhoneHub::AudioHooks)> audio;            // may be missing; none given: it can't be done here
    std::function<std::unique_ptr<Bridge>(std::function<void()> change)> bridge; // may be missing
    std::function<bool()> on = [] { return true; };     // Talk on this computer
    std::function<bool()> rings = [] { return false; }; // its calls ring here
    std::function<Json()> picks = [] { return Json{{"mic", ""}, {"out", ""}}; };
    bool canPick = false; // the hands-free takes the sound to the picked ones by itself (Linux)
    std::function<void()> show, close; // the call window
    std::function<void()> change;
    std::function<void()> soundSettings; // may be missing
    std::function<void(const std::string &)> log;
  };
  AncsCalls(Clock &clock, Ancs &ancs, Hooks h);
  ~AncsCalls();
  AncsCalls(const AncsCalls &) = delete;
  AncsCalls &operator=(const AncsCalls &) = delete;

  void apply(); // settings, the link or a pairing changed
  void ring();  // Ancs::ringing did
  void act(const Json &r);
  void stop();
  const Json &call() const { return call_; }
  const Json &ended() const { return ended_; }
  Json view() const; // the call window's
  Json now() const;  // null: no call
  Json talk() const; // null: this computer can't be the hands-free

private:
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  std::string key() const;
  bool picked() const;
  std::string phone() const { return ancs_.name().empty() ? "iPhone" : ancs_.name(); }
  bool state(const char *s) const { return audio_ && audio_->view()["state"].is(s); }
  void carry();
  void bridged();
  void heard();
  void look(bool on);
  void where(bool here);
  void sync();
  void unGap();
  Json sound() const;
  Clock &clock_;
  Ancs &ancs_;
  Hooks h_;
  std::unique_ptr<Bridge> bridge_;
  std::unique_ptr<Audio> audio_;
  std::string device_, pickKey_, was_;
  Json call_, ended_;
  bool muted_ = false, linked_ = false;
  bool here_ = false; // where a call's sound is wanted
  bool away_ = false; // this one was moved to the phone
  std::shared_ptr<AncsLog::Call> entry_;
  int endTimer_ = 0, look_ = 0;
  int gap_ = 0; // ringing stopped: a moment for the hands-free to say it was answered
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
