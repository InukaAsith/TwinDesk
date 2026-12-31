// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's picture on its way to a window: shared/hevc-h264.js, and what phoneview.js does with it. The window that can't decode its HEVC
// (Linux, without a VA-API driver that has it) asks for H.264: ffmpeg makes it, the system's.
#pragma once
#include "program.h"
#include "scrcpy.h"

namespace td {

class H264Units { // ffmpeg's output as the windows' packets: parameter sets, then a frame
public:
  static constexpr size_t kMost = 64u << 20; // without an end to it
  // frame may be the last thing it does: false when it was. False too: there's too much of it.
  bool feed(std::string_view b, const std::function<bool(Scrcpy::Frame &&)> &frame);
  static std::vector<size_t> nals(std::string_view b); // where each begins, with its start code

private:
  bool unit(std::string_view au, const std::function<bool(Scrcpy::Frame &&)> &frame);
  std::string buf_;
  size_t scanned_ = 0;
  std::vector<size_t> units_;
  int64_t pts_ = 0;
};

// One for each window. All of it on one thread: the pictures'.
class PhonePicture {
public:
  struct Run { // ffmpeg
    virtual ~Run() = default; // ends it
    virtual void write(std::string b) = 0;
  };
  using Start = std::function<std::unique_ptr<Run>(std::vector<std::string> command, std::function<void(const std::string &)> out, std::function<void(const std::string &why)> ended)>; // neither inside a call
  using Out = std::function<void(Scrcpy::Frame &&)>;
  PhonePicture(Start start, Out out, bool keeps) : start_(std::move(start)), out_(std::move(out)), keeps_(keeps) {} // keeps: it may be HEVC, an iPhone's
  PhonePicture(const PhonePicture &) = delete;
  PhonePicture &operator=(const PhonePicture &) = delete;

  void frame(Scrcpy::Frame &&f);
  bool h264(std::function<void(const std::string &why)> ended); // from now on. ended: "missing", or what ffmpeg said. False: it is already
  static Start real(Loop &loop, std::function<void(const std::string &)> log);

private:
  void push(const Scrcpy::Frame &f);
  void over(const std::string &why);
  const Start start_;
  const Out out_;
  const bool keeps_;
  std::string config_, given_; // given_: what ffmpeg has of it
  bool had_ = false, told_ = false;
  std::optional<std::vector<Scrcpy::Frame>> gop_; // since the last keyframe: an iPhone sends one seldom, and one that's asked for may not come
  std::unique_ptr<Run> run_;
  std::unique_ptr<H264Units> units_;
  std::function<void(const std::string &)> ended_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
