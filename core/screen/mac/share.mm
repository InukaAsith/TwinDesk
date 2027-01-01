// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's screen: ScreenCaptureKit -> VideoToolbox -> TdStream. The captured surface goes to the encoder
// as it is (no copy); a picture is encoded only when TdStream has room for it, and never waits in a queue.
#import <CoreMedia/CoreMedia.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <VideoToolbox/VideoToolbox.h>
#include "../gate.h"
#include "../picture.h"
#include "../screen.h"
#include "../settle.h"
#include "../windowcapture.h"
#include <atomic>
#include <mach/mach_time.h>
#include <mutex>

namespace td {

static uint64_t machUs(uint64_t t) {
  static const mach_timebase_info_data_t base = [] { mach_timebase_info_data_t b; mach_timebase_info(&b); return b; }();
  return uint64_t(__uint128_t(t) * base.numer / base.denom / 1000);
}
uint64_t clockUs() { return machUs(mach_absolute_time()); }

class MacShare;
} // namespace td

@interface TDCapture : NSObject <SCStreamOutput, SCStreamDelegate>
@property(nonatomic) td::MacShare *owner; // cleared on the capture queue before the owner goes
@property(nonatomic) dispatch_queue_t queue;
@end

namespace td {

class MacShare final : public Share {
public:
  MacShare(To s, const ShareOptions &o) : gate_(s), opt_(o) {
    queue_ = dispatch_queue_create("org.twindesk.capture", dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INTERACTIVE, 0));
    output_ = [TDCapture new];
    output_.owner = this;
    output_.queue = queue_;
    begin();
  }

  ~MacShare() override {
    TDCapture *out = output_;
    dispatch_sync(queue_, ^{ out.owner = nullptr; });
    if (SCStream *sc = capture_) {
      dispatch_semaphore_t done = dispatch_semaphore_create(0);
      [sc stopCaptureWithCompletionHandler:^(NSError *) { dispatch_semaphore_signal(done); }];
      dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC));
    }
    closeEncoder();
  }

  ShareStats stats() const override {
    std::lock_guard<std::mutex> l(m_);
    return stats_;
  }
  std::string error() const override {
    std::lock_guard<std::mutex> l(m_);
    return error_;
  }
  void size(int w, int h) override {
    MacShare *self = this;
    TDCapture *out = output_;
    dispatch_async(queue_, ^{ if (out.owner) self->resize(w, h); });
  }
  void fail(const std::string &e) {
    std::lock_guard<std::mutex> l(m_);
    error_ = e;
  }

  // On the capture queue. One that was given up (again()) has nothing to say.
  void stopped(SCStream *stream, const std::string &e) {
    if (stream == capture_) fail(e);
  }
  void captured(SCStream *stream, CMSampleBufferRef sample) {
    if (stream != capture_) return;
    CFArrayRef all = CMSampleBufferGetSampleAttachmentsArray(sample, false);
    if (!all || !CFArrayGetCount(all)) return;
    NSDictionary *info = (__bridge NSDictionary *)CFArrayGetValueAtIndex(all, 0);
    if ([info[SCStreamFrameInfoStatus] integerValue] != SCFrameStatusComplete) return; // nothing changed
    if (opt_.window) {
      // ScreenCaptureKit scales into the configured frame. Recover the window's own pixels.
      CGRect rect{};
      NSDictionary *bounds = info[SCStreamFrameInfoContentRect];
      const double scale = [info[SCStreamFrameInfoScaleFactor] doubleValue];
      const double by = [info[SCStreamFrameInfoContentScale] doubleValue];
      if (bounds && scale > 0 && by > 0 && CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)bounds, &rect)) {
        const auto size = windowcapture::fit(rect.size.width * scale / by, rect.size.height * scale / by, opt_.width, opt_.height, opt_.h265);
        if (size.first && (size.first != w_ || size.second != h_)) {
          resize(size.first, size.second);
          return;
        }
      }
    }
    CVPixelBufferRef px = CMSampleBufferGetImageBuffer(sample);
    if (!px) return;
    const uint64_t shown = [info[SCStreamFrameInfoDisplayTime] unsignedLongLongValue];
    const uint64_t now = clockUs();
    const uint64_t at = shown ? std::min(machUs(shown), now) : now;
    size_t bytes = 0;
    bool key = false;
    tries_ = 0;
    const bool room = encoding_.load() < 2 && gate_.ask(bytes, key);
    {
      std::lock_guard<std::mutex> l(m_);
      stats_.captured++, stats_.newestAt = at;
      if (!room) stats_.left++;
      settle_.moved(now);
    }
    shownAt_ = at;
    if (!room) {
      // The last picture before the screen goes still must arrive all the same.
      hold(px, at);
    } else {
      drop();
      encode(px, at, bytes, key);
      keep(px);
    }
    if (!calming_) calming_ = true, calm();
  }

private:
  struct Job {
    bool key; // asked for
    uint64_t at, began;
    uint64_t shown; // when the screen looked like this first: at is later for one that goes once more
    size_t bytes; // what it was allowed
    uint64_t pts = 0;
    CVPixelBufferRef px = nullptr; // kept until it went, for another go
    VTCompressionSessionRef enc = nullptr; // which one had it
  };

  void begin() {
    MacShare *self = this;
    TDCapture *out = output_;
    const uint64_t round = ++round_;
    stage_ = "macOS didn’t list its screens";
    // macOS may start a capture and then give nothing, without an error: seen after the program that had one before was
    // killed. The first picture comes at once otherwise, of a still screen too.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), queue_, ^{ if (out.owner) self->again(round); });
    list(round, 0);
  }

  void list(uint64_t round, unsigned attempt) {
    MacShare *self = this;
    TDCapture *out = output_;
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *err) {
      dispatch_async(out.queue, ^{
        if (out.owner && round == self->round_) self->open(content, err, attempt); // still here
      });
    }];
  }

  void again(uint64_t round) {
    if (round != round_) return;
    {
      std::lock_guard<std::mutex> l(m_);
      if (stats_.captured || !error_.empty()) {
        if (!stats_.encoded) fprintf(stderr, "capture: %llu pictures, none encoded after 3 s\n", (unsigned long long)stats_.captured);
        return;
      }
    }
    fprintf(stderr, "capture: no picture after 3 s (%s), again\n", stage_);
    if (capture_) [capture_ stopCaptureWithCompletionHandler:^(NSError *) {}];
    capture_ = nil, config_ = nil;
    closeEncoder();
    bps_ = 0;
    begin();
  }

  void open(SCShareableContent *content, NSError *err, unsigned attempt) {
    if (err || !content.displays.count) return fail(err ? err.localizedDescription.UTF8String : "no display");
    const CGDirectDisplayID want = opt_.display ? opt_.display : CGMainDisplayID();
    SCDisplay *d = content.displays.firstObject;
    for (SCDisplay *x in content.displays) if (x.displayID == want) d = x;
    CGDisplayModeRef mode = CGDisplayCopyDisplayMode(d.displayID);
    if (!w_) w_ = opt_.width ? opt_.width : mode ? (int)CGDisplayModeGetPixelWidth(mode) : (int)d.width;
    if (!h_) h_ = opt_.height ? opt_.height : mode ? (int)CGDisplayModeGetPixelHeight(mode) : (int)d.height;
    if (mode) CGDisplayModeRelease(mode);
    w_ &= ~1, h_ &= ~1;
    SCContentFilter *filter = nil;
    if (opt_.window) {
      SCWindow *chosen = nil;
      for (SCWindow *window in content.windows) if (window.windowID == opt_.window) { chosen = window; break; }
      if (!chosen) {
        // AppKit can assign the window number before ScreenCaptureKit publishes
        // it. Recheck just that ID, never substitute a display or another window.
        if (attempt >= 4) return fail("the window isn’t there");
        MacShare *self = this;
        TDCapture *out = output_;
        const uint64_t round = round_;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 50 * NSEC_PER_MSEC), queue_, ^{
          if (out.owner && round == self->round_) self->list(round, attempt + 1);
        });
        return;
      }
      filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:chosen];
      CGFloat scale = 1;
      if (@available(macOS 14.0, *)) scale = filter.pointPixelScale;
      const auto size = windowcapture::fit(chosen.frame.size.width * scale, chosen.frame.size.height * scale, opt_.width, opt_.height, opt_.h265);
      if (!size.first) return fail("the window has no size");
      w_ = size.first, h_ = size.second;
    } else filter = [[SCContentFilter alloc] initWithDisplay:d excludingWindows:@[]];
    SCStreamConfiguration *c = [SCStreamConfiguration new];
    if (@available(macOS 14.0, *)) {
      if (opt_.window) c.ignoreShadowsSingleWindow = YES;
    }
    c.width = w_;
    c.height = h_;
    c.minimumFrameInterval = CMTimeMake(1, opt_.fps);
    c.queueDepth = 4;
    c.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange; // what the encoder takes as it is
    c.colorMatrix = kCGDisplayStreamYCbCrMatrix_ITU_R_709_2;
    c.showsCursor = opt_.cursor;
    if (!openEncoder(opt_.h265) && !(opt_.h265 && openEncoder(false))) return fail("no video encoder");
    capture_ = [[SCStream alloc] initWithFilter:filter configuration:c delegate:output_];
    NSError *e = nil;
    if (![capture_ addStreamOutput:output_ type:SCStreamOutputTypeScreen sampleHandlerQueue:queue_ error:&e]) return fail(e.localizedDescription.UTF8String);
    MacShare *self = this;
    TDCapture *out = output_;
    config_ = c;
    const uint64_t round = round_;
    stage_ = "the capture didn’t start";
    [capture_ startCaptureWithCompletionHandler:^(NSError *e2) {
      dispatch_async(out.queue, ^{
        if (!out.owner || round != self->round_) return;
        if (e2) self->fail(e2.localizedDescription.UTF8String);
        else self->stage_ = "the capture started, and gave nothing";
      });
    }];
  }

  bool openEncoder(bool h265) {
    const CMVideoCodecType type = h265 ? kCMVideoCodecType_HEVC : kCMVideoCodecType_H264;
    // The low-latency mode first; a Mac whose encoder hasn't got it takes the ordinary real-time one.
    for (bool low : {true, false}) {
      NSMutableDictionary *spec = [@{(id)kVTVideoEncoderSpecification_EnableHardwareAcceleratedVideoEncoder: @YES} mutableCopy];
      if (low) spec[(id)kVTVideoEncoderSpecification_EnableLowLatencyRateControl] = @YES;
      if (h265) spec[(id)kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder] = @YES;
      if (VTCompressionSessionCreate(nullptr, w_, h_, type, (__bridge CFDictionaryRef)spec, nullptr, nullptr, encoded, this, &enc_) == noErr) break;
      enc_ = nullptr;
    }
    if (!enc_) return false;
    auto set = [&](CFStringRef k, id v) { VTSessionSetProperty(enc_, k, (__bridge CFTypeRef)v); };
    set(kVTCompressionPropertyKey_RealTime, @YES);
    set(kVTCompressionPropertyKey_AllowFrameReordering, @NO);
    set(kVTCompressionPropertyKey_MaxFrameDelayCount, @0);
    set(kVTCompressionPropertyKey_PrioritizeEncodingSpeedOverQuality, @YES);
    set(kVTCompressionPropertyKey_ExpectedFrameRate, @(opt_.fps));
    set(kVTCompressionPropertyKey_MaxKeyFrameInterval, @(1 << 30)); // only when asked
    set(kVTCompressionPropertyKey_ProfileLevel, (__bridge id)(h265 ? kVTProfileLevel_HEVC_Main_AutoLevel : kVTProfileLevel_H264_High_AutoLevel));
    set(kVTCompressionPropertyKey_ColorPrimaries, (__bridge id)kCVImageBufferColorPrimaries_ITU_R_709_2);
    set(kVTCompressionPropertyKey_TransferFunction, (__bridge id)kCVImageBufferTransferFunction_ITU_R_709_2);
    set(kVTCompressionPropertyKey_YCbCrMatrix, (__bridge id)kCVImageBufferYCbCrMatrix_ITU_R_709_2);
    CFBooleanRef hw = nullptr;
    VTSessionCopyProperty(enc_, kVTCompressionPropertyKey_UsingHardwareAcceleratedVideoEncoder, nullptr, &hw);
    std::lock_guard<std::mutex> l(m_);
    codec_ = stats_.codec = h265 ? H265 : H264;
    if (opt_.window) stats_.width = w_, stats_.height = h_;
    stats_.hardware = hw && CFBooleanGetValue(hw);
    software_ = !stats_.hardware;
    if (hw) CFRelease(hw);
    return VTCompressionSessionPrepareToEncodeFrames(enc_) == noErr;
  }

  void closeEncoder() {
    drop();
    if (last_) CVPixelBufferRelease(last_);
    last_ = nullptr;
    if (!enc_) return;
    VTCompressionSessionCompleteFrames(enc_, kCMTimeInvalid);
    VTCompressionSessionInvalidate(enc_);
    CFRelease(enc_);
    enc_ = nullptr;
  }

  void encode(CVPixelBufferRef px, uint64_t at, size_t bytes, bool key) {
    // The size for one frame, as bits a second; told only when it really changed.
    const double bps = double(bytes) * 8 * opt_.fps;
    if (bps > bps_ * 1.05 || bps < bps_ * 0.95) {
      bps_ = bps;
      VTSessionSetProperty(enc_, kVTCompressionPropertyKey_AverageBitRate, (__bridge CFTypeRef)@((long long)bps));
    }
    NSDictionary *opt = key ? @{(id)kVTEncodeFrameOptionKey_ForceKeyFrame: @YES} : nil;
    encoding_++;
    // The software encoder budgets bits by presentation time. When it cannot
    // keep up, a gap must not give one frame several frames' worth of bytes.
    // TdStream still gets the actual capture time from Job::at.
    // One that goes again is later to the encoder, which has bits for it by then.
    pts_ = software_ && pts_ ? pts_ + 1000000 / std::max(1, opt_.fps) : std::max(pts_ + 1, tries_ ? clockUs() : at);
    auto *job = new Job{key, at, clockUs(), std::min(at, shownAt_), bytes, pts_, CVPixelBufferRetain(px), enc_};
    if (VTCompressionSessionEncodeFrame(enc_, px, CMTimeMake((int64_t)pts_, 1000000), kCMTimeInvalid, (__bridge CFDictionaryRef)opt, job, nullptr) != noErr) {
      encoding_--;
      lost(job);
    } else if (encoding_.load() >= 2 && software_) {
      // The Intel software encoder can buffer both pictures despite MaxFrameDelayCount.
      // No third submission is possible. Drain on the capture queue, away from input.
      VTCompressionSessionCompleteFrames(enc_, kCMTimeInvalid);
    } else {
      // One alone may be kept as well, until another comes: on a still screen that's never.
      const uint64_t mine = pts_;
      MacShare *self = this;
      TDCapture *out = output_;
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 50 * NSEC_PER_MSEC), queue_, ^{
        if (out.owner && self->enc_ && self->pts_ == mine && self->encoding_.load()) VTCompressionSessionCompleteFrames(self->enc_, kCMTimeInvalid);
      });
    }
  }

  static void encoded(void *ctx, void *ref, OSStatus status, VTEncodeInfoFlags flags, CMSampleBufferRef sample) {
    auto *self = static_cast<MacShare *>(ctx);
    std::unique_ptr<Job> job(static_cast<Job *>(ref));
    if (status != noErr || !sample || (flags & kVTEncodeInfo_FrameDropped) || !self->push(*job, sample)) {
      self->encoding_--;
      self->lost(job.release());
      return;
    }
    CVPixelBufferRelease(job->px);
    self->encoding_--;
  }

  // The encoder let a picture go, which it may when it's short of time or bits. If nothing newer came after it, the screen stands
  // still and nothing would: it goes again, a few times. Not sooner: a slow Mac without a hardware encoder has enough to do while it moves.
  void lost(Job *job) {
    gate_.failed(job->key);
    {
      std::lock_guard<std::mutex> l(m_);
      stats_.failed++;
      settle_.sent(clockUs(), opt_.fps, 0, job->bytes); // one that lets them all go comes to an end too
    }
    MacShare *self = this;
    TDCapture *out = output_;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), queue_, ^{
      std::unique_ptr<Job> j(job);
      if (out.owner && self->enc_ && self->enc_ == j->enc && self->pts_ == j->pts && !self->held_ && self->tries_ < 10) self->tries_++, self->hold(j->px, j->at);
      CVPixelBufferRelease(j->px);
    });
  }

  bool push(const Job &job, CMSampleBufferRef sample) {
    CFArrayRef all = CMSampleBufferGetSampleAttachmentsArray(sample, false);
    bool key = true;
    if (all && CFArrayGetCount(all)) key = !CFDictionaryContainsKey((CFDictionaryRef)CFArrayGetValueAtIndex(all, 0), kCMSampleAttachmentKey_NotSync);
    std::vector<uint8_t> &out = buffer_; // the encoder calls back one at a time
    out.clear();
    putHead(out, codec_, key, w_, h_);
    static const uint8_t start[4] = {0, 0, 0, 1};
    if (key) {
      CMFormatDescriptionRef f = CMSampleBufferGetFormatDescription(sample);
      size_t n = 1;
      for (size_t i = 0; i < n; i++) {
        const uint8_t *p = nullptr;
        size_t len = 0;
        const OSStatus s = codec_ == H265 ? CMVideoFormatDescriptionGetHEVCParameterSetAtIndex(f, i, &p, &len, &n, nullptr)
                                          : CMVideoFormatDescriptionGetH264ParameterSetAtIndex(f, i, &p, &len, &n, nullptr);
        if (s != noErr) return false;
        out.insert(out.end(), start, start + 4);
        out.insert(out.end(), p, p + len);
      }
    }
    CMBlockBufferRef block = CMSampleBufferGetDataBuffer(sample);
    const size_t len = block ? CMBlockBufferGetDataLength(block) : 0;
    const size_t from = out.size();
    out.resize(from + len);
    if (!len || CMBlockBufferCopyDataBytes(block, 0, len, out.data() + from) != noErr) return false;
    // The encoder's 4-byte lengths become start codes, in place.
    for (size_t i = from; i + 4 <= out.size();) {
      const size_t n = size_t(out[i]) << 24 | size_t(out[i + 1]) << 16 | size_t(out[i + 2]) << 8 | out[i + 3];
      memcpy(&out[i], start, 4);
      i += 4 + n;
    }
    gate_.push(job.at, key, out.data(), out.size());
    std::lock_guard<std::mutex> l(m_);
    stats_.encoded++, stats_.sentAt = std::max(stats_.sentAt, job.shown);
    settle_.sent(clockUs(), opt_.fps, out.size(), job.bytes);
    stats_.encodeMs = double(clockUs() - job.began) / 1000;
    return true;
  }

  // The newest picture that had to be left out goes as soon as there's room.
  void hold(CVPixelBufferRef px, uint64_t at) {
    CVPixelBufferRetain(px);
    drop();
    held_ = px;
    heldAt_ = at;
    const uint64_t turn = ++turn_;
    MacShare *self = this;
    TDCapture *out = output_;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_MSEC), queue_, ^{ if (out.owner) self->retry(turn); });
  }
  void retry(uint64_t turn) {
    if (!held_ || turn != turn_) return;
    size_t bytes = 0;
    bool key = false;
    if (encoding_.load() < 2 && gate_.ask(bytes, key)) {
      CVPixelBufferRef px = held_;
      held_ = nullptr;
      encode(px, heldAt_, bytes, key);
      keep(px);
      CVPixelBufferRelease(px);
      return;
    }
    MacShare *self = this;
    TDCapture *out = output_;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_MSEC), queue_, ^{ if (out.owner) self->retry(turn); });
  }
  // The last picture sent: for a key frame that's wanted while the screen stands still, and to make it better then (calm).
  void keep(CVPixelBufferRef px) {
    CVPixelBufferRetain(px);
    if (last_) CVPixelBufferRelease(last_);
    last_ = px;
    if (gate_.asked() && !watching_) watching_ = true, watch();
  }
  void watch() {
    if (gate_.asks() && !held_ && last_) tries_ = 0, hold(last_, clockUs());
    MacShare *self = this;
    TDCapture *out = output_;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 50 * NSEC_PER_MSEC), queue_, ^{ if (out.owner) self->watch(); });
  }
  // From a change until there's nothing left to add (settle.h): ScreenCaptureKit says nothing of a screen that stands still, so the
  // last picture goes once more from here. Only when nothing else is on its way.
  void calm() {
    int wait = 0;
    bool due = false;
    {
      std::lock_guard<std::mutex> l(m_);
      if (settle_.over() || (!last_ && !held_)) return void(calming_ = false); // the next change begins again
      wait = settle_.wait(clockUs()), due = settle_.due(clockUs());
    }
    if (due && !held_ && last_ && !encoding_.load()) hold(last_, clockUs());
    MacShare *self = this;
    TDCapture *out = output_;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, std::max(wait, 4) * NSEC_PER_MSEC), queue_, ^{ if (out.owner) self->calm(); });
  }
  void resize(int w, int h) {
    if (!capture_ || !config_) return void((w_ = w & ~1, h_ = h & ~1)); // open() takes it
    if (w == w_ && h == h_) return;
    if (enc_) VTCompressionSessionCompleteFrames(enc_, kCMTimeInvalid);
    closeEncoder();
    drop();
    w_ = w & ~1, h_ = h & ~1;
    if (!openEncoder(opt_.h265) && !(opt_.h265 && openEncoder(false))) return fail("no video encoder");
    config_.width = w_, config_.height = h_;
    [capture_ updateConfiguration:config_ completionHandler:^(NSError *) {}];
  }
  void drop() {
    if (held_) CVPixelBufferRelease(held_);
    held_ = nullptr;
  }

  Gate gate_;
  const ShareOptions opt_;
  dispatch_queue_t queue_;
  TDCapture *output_;
  SCStream *capture_ = nil;
  VTCompressionSessionRef enc_ = nullptr;
  uint8_t codec_ = 0;
  int w_ = 0, h_ = 0;
  double bps_ = 0;
  uint64_t pts_ = 0, heldAt_ = 0, turn_ = 0;
  CVPixelBufferRef held_ = nullptr, last_ = nullptr;
  uint64_t shownAt_ = 0; // the newest picture's own time
  bool watching_ = false, calming_ = false, software_ = false;
  int tries_ = 0; // how often the newest picture went again
  uint64_t round_ = 0;
  const char *stage_ = "";
  SCStreamConfiguration *config_ = nil;
  std::atomic<int> encoding_{0};
  std::vector<uint8_t> buffer_;
  mutable std::mutex m_;
  ShareStats stats_;
  Settle settle_; // under m_: the encoder's thread says what went
  std::string error_;
};

bool Share::h265() {
  VTCompressionSessionRef e = nullptr;
  NSDictionary *spec = @{(id)kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder: @YES};
  if (VTCompressionSessionCreate(nullptr, 1280, 720, kCMVideoCodecType_HEVC, (__bridge CFDictionaryRef)spec, nullptr, nullptr, nullptr, nullptr, &e) != noErr || !e) return false;
  VTCompressionSessionInvalidate(e);
  CFRelease(e);
  return true;
}

std::unique_ptr<Share> Share::start(To s, const ShareOptions &o) { return std::make_unique<MacShare>(s, o); }

} // namespace td

@implementation TDCapture
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
  if (self.owner && type == SCStreamOutputTypeScreen) self.owner->captured(stream, sample);
}
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
  dispatch_async(self.queue, ^{ if (self.owner) self.owner->stopped(stream, error.localizedDescription.UTF8String); });
}
@end
