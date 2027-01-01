// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays on this computer, for TwinDesk Web's Now playing and its lock-screen controls: shared/web/pcmedia.js, one to one.
//   the Mac   any app in its own Now Playing, through libtwindesk-nowplaying.dylib in /usr/bin/perl, which streams each change and
//             takes the controls; without it Music and Spotify through AppleScript
//   Linux     MPRIS (mpris.h), playerctl only where there's no gdbus
//   Windows   the system's media session, read by TwinDesk's helper (deckMedia)
// engine/test/webhost.js holds it against the JavaScript.
#pragma once
#include "mpris.h"
#include "webcap.h"

namespace td {

class PcMedia {
public:
  struct Stream { // the Mac's: lines out of it, words into it; ends when it's deleted
    virtual ~Stream() = default;
    virtual void write(const std::string &text) = 0;
  };
  struct Hooks {
    std::string os; // mac, linux, win
    std::string dylib; // the Mac's, "": there's none
    Mpris::Run run;
    std::function<std::unique_ptr<Stream>(const std::vector<std::string> &command, std::function<void(const std::string &)> line, std::function<void()> gone)> stream;
    std::function<void(std::function<void(bool ok, const Json &)>)> helper; // Windows: deckMedia
    std::function<void(const std::string &code)> key; // presses one media key
    std::function<void()> change;
  };
  static Hooks real(Loop &loop, std::string os, std::string dylib); // all but helper, key and change

  PcMedia(Clock &clock, Hooks h);
  ~PcMedia();
  PcMedia(const PcMedia &) = delete;

  void active(bool on); // a web device is open: read every few seconds
  const Json &state() const { return now_; } // {title, artist, album, app, playing} or {}
  const std::string &art() const { return art_; } // a data: URL or ""
  void act(const std::string &cmd); // toggle, play, pause, next, previous
  void poll(std::function<void()> done = nullptr);
  void position(std::function<void(const Json &)> done); // the Mac, while active: {position, duration}, else null
  void seek(double seconds);

private:
  struct Proc {
    std::unique_ptr<Stream> stream;
    bool waiting = true; // for its first line
    std::vector<std::function<void(bool)>> first;
  };
  void begin();
  void end();
  void line(const std::string &text);
  void gone();
  void answer(const std::shared_ptr<Proc> &p, bool ok);
  void withStream(std::function<void(bool)> done);
  void read(std::function<void(const std::string &)> done);
  void set(const Json &m, const std::string &art);
  void send(const std::string &cmd);
  template <class F> auto safe(F f) {
    return [alive = alive_, f = std::move(f)](auto &&...a) { if (*alive) f(std::forward<decltype(a)>(a)...); };
  }

  Clock &clock_;
  const Hooks on_;
  std::unique_ptr<Mpris> mpris_;
  Json now_;
  std::string last_ = "{}", art_;
  int timer_ = 0, asking_ = 0;
  bool wanted_ = false, busy_ = false, streamOk_ = false, silent_ = false, got_ = false;
  int held_ = 0; // questions that keep the stream running
  std::shared_ptr<Proc> proc_;
  std::function<void(const Json &)> asked_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
