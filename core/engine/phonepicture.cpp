// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonepicture.h"

namespace td {
namespace {

enum { kIdr = 5, kSps = 7, kPps = 8, kAud = 9 };
constexpr size_t kGop = 1800;

uint8_t at(std::string_view b, size_t i) { return i < b.size() ? uint8_t(b[i]) : 0; }
int start(std::string_view b, size_t i) { // how long the start code there is; 0: none
  if (at(b, i) || at(b, i + 1)) return 0;
  return at(b, i + 2) == 1 ? 3 : !at(b, i + 2) && at(b, i + 3) == 1 ? 4 : 0;
}

} // namespace

std::vector<size_t> H264Units::nals(std::string_view b) {
  std::vector<size_t> l;
  for (size_t i = 0; i + 3 < b.size(); i++)
    if (const int n = start(b, i)) l.push_back(i), i += size_t(n) - 1;
  return l;
}

bool H264Units::feed(std::string_view b, const std::function<bool(Scrcpy::Frame &&)> &frame) {
  buf_ += b;
  size_t i = scanned_; // only what's new is looked through: a big frame comes in many pieces
  for (; i + 3 < buf_.size(); i++) {
    const int n = start(buf_, i);
    if (!n) continue;
    if (n == 4 && i + 4 >= buf_.size()) break; // its type comes with the next piece
    if ((at(buf_, i + size_t(n)) & 0x1f) == kAud) units_.push_back(i);
    i += size_t(n) - 1;
  }
  scanned_ = i;
  if (units_.size() > 1) { // the last one waits for more
    const std::string now = buf_.substr(0, units_.back());
    const std::vector<size_t> l = units_;
    buf_.erase(0, l.back()), scanned_ -= l.back(), units_ = {0};
    for (size_t k = 0; k + 1 < l.size(); k++)
      if (!unit(std::string_view(now).substr(l[k], l[k + 1] - l[k]), frame)) return false;
  }
  return buf_.size() <= kMost;
}

bool H264Units::unit(std::string_view au, const std::function<bool(Scrcpy::Frame &&)> &frame) {
  const std::vector<size_t> l = nals(au);
  Scrcpy::Frame config, f;
  bool sets = false, any = false;
  for (size_t i = 0; i < l.size(); i++) {
    const std::string_view n = au.substr(l[i], (i + 1 < l.size() ? l[i + 1] : au.size()) - l[i]);
    const int t = at(n, size_t(start(n, 0))) & 0x1f;
    if (t == kAud) continue;
    if (t == kSps || t == kPps) config.data += n, sets = true;
    else f.data += n, any = true, f.key = f.key || t == kIdr;
  }
  if (sets) {
    config.config = true, config.pts = pts_;
    if (!frame(std::move(config))) return false;
  }
  if (!any) return true;
  f.pts = pts_ += 16667;
  return frame(std::move(f));
}

void PhonePicture::frame(Scrcpy::Frame &&f) {
  if (f.config) config_ = f.data, had_ = true;
  else if (!run_ && keeps_) {
    if (f.key) gop_ = {f};
    else if (gop_) gop_->push_back(f);
    if (gop_ && gop_->size() > kGop) gop_.reset(); // too far: the next keyframe
  }
  if (run_) return push(f);
  out_(std::move(f));
}

void PhonePicture::push(const Scrcpy::Frame &f) {
  if (f.config) return void((given_ = f.data, told_ = true));
  run_->write(f.key && told_ ? given_ + f.data : f.data); // the parameter sets go before the next keyframe, as in the window
}

bool PhonePicture::h264(std::function<void(const std::string &)> ended) {
  if (run_) return false;
  units_ = std::make_unique<H264Units>(), ended_ = std::move(ended), given_.clear(), told_ = false;
  const std::weak_ptr<bool> here = alive_;
  run_ = start_({"ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin",
                 // Not -fflags nobuffer nor -flags low_delay: with either, the HEVC decoder drops every frame.
                 "-probesize", "65536", "-analyzeduration", "0", "-threads", "1", // one decoding thread: no frames held for the others
                 "-f", "hevc", "-i", "pipe:0", "-an", "-fps_mode", "passthrough",
                 "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency", "-pix_fmt", "yuv420p", "-force_key_frames", "source", "-g", "120", "-bf", "0",
                 "-bsf:v", "h264_metadata=aud=insert", // each access unit starts with a delimiter: where one ends
                 "-f", "h264", "pipe:1"},
                [this, here](const std::string &b) {
                  if (here.expired() || !run_) return;
                  if (!units_->feed(b, [&](Scrcpy::Frame &&f) { return out_(std::move(f)), !here.expired(); }) && !here.expired()) over("ffmpeg ended (null)");
                },
                [this, here](const std::string &why) { if (!here.expired() && run_) over(why); });
  if (had_) push(Scrcpy::Frame{true, false, 0, config_}); // the parameter sets came before
  if (gop_) for (const Scrcpy::Frame &f : *gop_) push(f);
  gop_.reset();
  return true;
}

void PhonePicture::over(const std::string &why) {
  run_.reset();
  if (const auto fn = std::exchange(ended_, nullptr)) fn(why);
}

PhonePicture::Start PhonePicture::real(Loop &loop, std::function<void(const std::string &)> log) {
  return [&loop, log = std::move(log)](std::vector<std::string> command, std::function<void(const std::string &)> out, std::function<void(const std::string &)> ended) -> std::unique_ptr<Run> {
    struct Ffmpeg final : Run {
      std::unique_ptr<Program> p;
      void write(std::string b) override { p->write(std::move(b)); }
    };
    auto r = std::make_unique<Ffmpeg>();
    Program::Options o;
    o.hold = true, o.out = std::move(out);
    r->p = std::make_unique<Program>(loop, command, std::move(o), [log, ended = std::move(ended)](const Program::Result &x) {
      if (x.err == "spawn ffmpeg ENOENT") return ended("missing");
      if (x.err.rfind("spawn ffmpeg ", 0) == 0) return ended(x.err);
      if (const size_t a = x.err.find_first_not_of(" \r\n\t"); a != std::string::npos) log("[hevc] ffmpeg: " + x.err.substr(std::max(a, x.err.size() - std::min<size_t>(x.err.size(), 400))));
      ended("ffmpeg ended (" + (x.code < 0 ? std::string("null") : std::to_string(x.code)) + ")");
    });
    return r;
  };
}

} // namespace td
