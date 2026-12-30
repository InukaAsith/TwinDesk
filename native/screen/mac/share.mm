// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's screen: ScreenCaptureKit -> VideoToolbox -> TdStream. The captured surface goes to the encoder
// as it is (no copy); a picture is encoded only when TdStream has room for it, and never waits in a queue.
#import <CoreMedia/CoreMedia.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <VideoToolbox/VideoToolbox.h>
#include "../picture.h"
#include "../screen.h"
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
@end

namespace td {

class MacShare final : public Share {
public:
  MacShare(tds *s, const ShareOptions &o) : stream_(s), opt_(o) {
    queue_ = dispatch_queue_create("org.twindesk.capture", dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INTERACTIVE, 0));
    output_ = [TDCapture new];
    output_.owner = this;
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
  void fail(const std::string &e) {
    std::lock_guard<std::mutex> l(m_);
    error_ = e;
  }

  // On the capture queue.
  void captured(CMSampleBufferRef sample) {
    CFArrayRef all = CMSampleBufferGetSampleAttachmentsArray(sample, false);
    if (!all || !CFArrayGetCount(all)) return;
    NSDictionary *info = (__bridge NSDictionary *)CFArrayGetValueAtIndex(all, 0);
    if ([info[SCStreamFrameInfoStatus] integerValue] != SCFrameStatusComplete) return; // nothing changed
    CVPixelBufferRef px = CMSampleBufferGetImageBuffer(sample);
    if (!px) return;
    const uint64_t shown = [info[SCStreamFrameInfoDisplayTime] unsignedLongLongValue];
    const uint64_t now = clockUs();
    const uint64_t at = shown ? std::min(machUs(shown), now) : now;
    size_t bytes = 0;
    uint32_t refs = 0;
    const bool room = encoding_.load() < 2 && ask(bytes, refs);
    {
      std::lock_guard<std::mutex> l(m_);
      stats_.captured++;
      if (!room) stats_.left++;
    }
    if (!room) {
      // The last picture before the screen goes still must arrive all the same.
      hold(px, at);
      return;
    }
    drop();
    encode(px, at, bytes);
  }

private:
  // lost_: the viewer goes on from an older frame than the last one sent.
  bool ask(size_t &bytes, uint32_t &refs) {
    std::lock_guard<std::mutex> p(push_);
    if (!tds_next(stream_, &bytes, &refs)) return false;
    lost_ = refs != last_.load();
    return true;
  }

  struct Job {
    bool key; // asked for
    uint64_t at, began;
  };

  void begin() {
    MacShare *self = this;
    TDCapture *out = output_;
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *content, NSError *err) {
      dispatch_async(self->queue_, ^{
        if (out.owner) self->open(content, err); // still here
      });
    }];
  }

  void open(SCShareableContent *content, NSError *err) {
    if (err || !content.displays.count) return fail(err ? err.localizedDescription.UTF8String : "no display");
    const CGDirectDisplayID want = opt_.display ? opt_.display : CGMainDisplayID();
    SCDisplay *d = content.displays.firstObject;
    for (SCDisplay *x in content.displays) if (x.displayID == want) d = x;
    CGDisplayModeRef mode = CGDisplayCopyDisplayMode(d.displayID);
    w_ = opt_.width ? opt_.width : mode ? (int)CGDisplayModeGetPixelWidth(mode) : (int)d.width;
    h_ = opt_.height ? opt_.height : mode ? (int)CGDisplayModeGetPixelHeight(mode) : (int)d.height;
    if (mode) CGDisplayModeRelease(mode);
    w_ &= ~1, h_ &= ~1;
    SCStreamConfiguration *c = [SCStreamConfiguration new];
    c.width = w_;
    c.height = h_;
    c.minimumFrameInterval = CMTimeMake(1, opt_.fps);
    c.queueDepth = 4;
    c.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange; // what the encoder takes as it is
    c.colorMatrix = kCGDisplayStreamYCbCrMatrix_ITU_R_709_2;
    c.showsCursor = opt_.cursor;
    if (!openEncoder(opt_.h265) && !(opt_.h265 && openEncoder(false))) return fail("no video encoder");
    capture_ = [[SCStream alloc] initWithFilter:[[SCContentFilter alloc] initWithDisplay:d excludingWindows:@[]] configuration:c delegate:output_];
    NSError *e = nil;
    if (![capture_ addStreamOutput:output_ type:SCStreamOutputTypeScreen sampleHandlerQueue:queue_ error:&e]) return fail(e.localizedDescription.UTF8String);
    MacShare *self = this;
    TDCapture *out = output_;
    [capture_ startCaptureWithCompletionHandler:^(NSError *e2) {
      if (e2) dispatch_async(self->queue_, ^{ if (out.owner) self->fail(e2.localizedDescription.UTF8String); });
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
    stats_.hardware = hw && CFBooleanGetValue(hw);
    if (hw) CFRelease(hw);
    return VTCompressionSessionPrepareToEncodeFrames(enc_) == noErr;
  }

  void closeEncoder() {
    drop();
    if (!enc_) return;
    VTCompressionSessionCompleteFrames(enc_, kCMTimeInvalid);
    VTCompressionSessionInvalidate(enc_);
    CFRelease(enc_);
    enc_ = nullptr;
  }

  void encode(CVPixelBufferRef px, uint64_t at, size_t bytes) {
    // The size for one frame, as bits a second; told only when it really changed.
    const double bps = double(bytes) * 8 * opt_.fps;
    if (bps > bps_ * 1.05 || bps < bps_ * 0.95) {
      bps_ = bps;
      VTSessionSetProperty(enc_, kVTCompressionPropertyKey_AverageBitRate, (__bridge CFTypeRef)@((long long)bps));
    }
    // The viewer lost its way, or has nothing yet: a key frame. Otherwise it's drawn on the one before.
    // One at a time: until the one asked for is out, the next pictures are drawn on it anyway.
    const bool key = !keyComing_.load() && (lost_ || (!last_.load() && !encoding_.load()));
    if (key) keyComing_ = true;
    NSDictionary *opt = key ? @{(id)kVTEncodeFrameOptionKey_ForceKeyFrame: @YES} : nil;
    encoding_++;
    auto *job = new Job{key, at, clockUs()};
    // Stamps must rise, and two captures can carry one display time.
    pts_ = std::max(pts_ + 1, at);
    if (VTCompressionSessionEncodeFrame(enc_, px, CMTimeMake((int64_t)pts_, 1000000), kCMTimeInvalid, (__bridge CFDictionaryRef)opt, job, nullptr) != noErr) {
      encoding_--;
      if (key) keyComing_ = false;
      delete job;
    }
  }

  static void encoded(void *ctx, void *ref, OSStatus status, VTEncodeInfoFlags flags, CMSampleBufferRef sample) {
    auto *self = static_cast<MacShare *>(ctx);
    std::unique_ptr<Job> job(static_cast<Job *>(ref));
    if (status == noErr && sample && !(flags & kVTEncodeInfo_FrameDropped)) self->push(*job, sample);
    if (job->key) self->keyComing_ = false;
    self->encoding_--;
  }

  void push(const Job &job, CMSampleBufferRef sample) {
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
        if (s != noErr) return;
        out.insert(out.end(), start, start + 4);
        out.insert(out.end(), p, p + len);
      }
    }
    CMBlockBufferRef block = CMSampleBufferGetDataBuffer(sample);
    const size_t len = block ? CMBlockBufferGetDataLength(block) : 0;
    const size_t from = out.size();
    out.resize(from + len);
    if (!len || CMBlockBufferCopyDataBytes(block, 0, len, out.data() + from) != noErr) return;
    // The encoder's 4-byte lengths become start codes, in place.
    for (size_t i = from; i + 4 <= out.size();) {
      const size_t n = size_t(out[i]) << 24 | size_t(out[i + 1]) << 16 | size_t(out[i + 2]) << 8 | out[i + 3];
      memcpy(&out[i], start, 4);
      i += 4 + n;
    }
    // last_ moves with the push, for the capture queue to compare with what tds_next says.
    std::lock_guard<std::mutex> p(push_);
    const uint32_t id = tds_push(stream_, uint32_t(job.at), key ? 0 : last_.load(), out.data(), out.size());
    if (id) last_ = id;
    std::lock_guard<std::mutex> l(m_);
    stats_.encoded++;
    stats_.encodeMs = double(clockUs() - job.began) / 1000;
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
    uint32_t refs = 0;
    if (encoding_.load() < 2 && ask(bytes, refs)) {
      CVPixelBufferRef px = held_;
      held_ = nullptr;
      encode(px, heldAt_, bytes);
      CVPixelBufferRelease(px);
      return;
    }
    MacShare *self = this;
    TDCapture *out = output_;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_MSEC), queue_, ^{ if (out.owner) self->retry(turn); });
  }
  void drop() {
    if (held_) CVPixelBufferRelease(held_);
    held_ = nullptr;
  }

  tds *stream_;
  const ShareOptions opt_;
  dispatch_queue_t queue_;
  TDCapture *output_;
  SCStream *capture_ = nil;
  VTCompressionSessionRef enc_ = nullptr;
  uint8_t codec_ = 0;
  int w_ = 0, h_ = 0;
  bool lost_ = false;
  double bps_ = 0;
  uint64_t pts_ = 0, heldAt_ = 0, turn_ = 0;
  CVPixelBufferRef held_ = nullptr;
  std::atomic<int> encoding_{0};
  std::atomic<uint32_t> last_{0};
  std::atomic<bool> keyComing_{false};
  std::vector<uint8_t> buffer_;
  mutable std::mutex m_;
  std::mutex push_;
  ShareStats stats_;
  std::string error_;
};

std::unique_ptr<Share> Share::start(tds *s, const ShareOptions &o) { return std::make_unique<MacShare>(s, o); }

} // namespace td

@implementation TDCapture
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
  if (self.owner && type == SCStreamOutputTypeScreen) self.owner->captured(sample);
}
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error {
  if (self.owner) self.owner->fail(error.localizedDescription.UTF8String);
}
@end
