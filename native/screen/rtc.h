// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Screens through WebRTC (tdrtc), for older TwinDesks, phones and browsers: linux/sender-renderer.js (RtcSender) and what
// linux/monitor.js does with rtc.* (RtcViewer). The connection has a thread of its own; everything here may be called
// from tdscreen's main thread.
#pragma once
#include "../engine/json.h"
#include "../engine/screencodec.h"
#include "../tdrtc/peer.h"
#include "screen.h"
#include "screensound.h"
#include <atomic>
#include <deque>
#include <functional>
#include <mutex>
#include <thread>

namespace td {

using Say = std::function<void(const Json &)>; // from any thread

// One connection and its thread.
class RtcThread {
public:
  explicit RtcThread(rtc::Peer::Limits limits) : peer(rtc::Peer::make(loop, limits)) {}
  ~RtcThread() { end(); }
  void begin() { thread_ = std::thread([this] { loop.run(); }); }
  void end();

  Loop loop;
  std::shared_ptr<rtc::Peer> peer; // once begun: on its thread only

private:
  std::thread thread_;
};

// The sharer.
class RtcSender final : public Way {
public:
  RtcSender(const Json &start, Say say, std::shared_ptr<Grab> grab = nullptr); // {t:'start', session, …} as sender.js gives it, and rect: what to capture
  ~RtcSender() override;
  void message(const Json &m); // rtc2.answer, rtc2.ice, rtc.detail, inset
  void tick(); // ten times a second
  bool over() const { return over_; }

  bool next(size_t &bytes, uint32_t &refs) override;
  uint32_t push(uint64_t captureUs, bool key, const uint8_t *data, size_t len) override;
  bool asks() override { return live_ && needKey_; }

private:
  void report(const std::string &status, const std::string &error = "");
  void stats();

  const Say say_;
  const int session_;
  const double mbps_;
  const int fps_, width_, height_;
  const bool window_; // an app's, not a screen
  const bool cut_; // … whose border is cut off here
  const std::string codec_;
  std::vector<screencodec::Size> sizes_;
  std::atomic<bool> live_{false}, needKey_{true}, over_{false};
  bool wasLive_ = false, given_ = false;
  std::atomic<int> rate_, given_ms_{0}, coming_{0};
  std::atomic<int64_t> givenAt_{0};
  std::atomic<uint64_t> encoded_{0};
  uint32_t id_ = 0;
  int w_, h_, ticks_ = 0;
  struct { uint64_t bytes = 0, encoded = 0, at = 0; } last_;
  RtcThread line_;
  std::unique_ptr<ScreenSoundOut> sound_;
  std::unique_ptr<Share> share_; // last: its threads use all of the above
};

// The viewer: answers an offer; its pictures go to `view`.
class RtcViewer {
public:
  RtcViewer(View &view, ScreenSoundIn &sound, const Json &offer, const std::string &pacing, Say say); // {t:'rtc.offer', session, sdp, codecs: 'h264' only}
  ~RtcViewer() { line_.end(), *alive_ = false; }
  void ice(const Json &m);
  void stats(int width, int height, int shown, const View::How &how); // says them, once a second

private:
  const Say say_;
  void paced();
  const Json session_;
  const std::string pacing_; // smooth: about a picture of buffer; steady: as the line is uneven; else each at once
  struct Held { int64_t due; std::vector<uint8_t> data; uint32_t at; };
  std::deque<Held> held_;
  int64_t pictureTime_ = -1, early_ = 0; // the last one's; the least its time here was past the sharer's, µs
  double uneven_ = 0; // µs
  int64_t pastWas_ = 0;
  bool waits_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true); // while it runs, on its thread
  std::function<void(Held &)> show_;
  int64_t soundTime_ = -1; // the last packet's, counted on past 32 bits
  int keys_ = 0, refused_ = 0; // on its thread, as the rest
  struct { uint64_t bytes = 0, at = 0; } last_;
  RtcThread line_;
};

} // namespace td
