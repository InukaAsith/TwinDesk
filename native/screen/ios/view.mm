// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream -> VideoToolbox -> an AVSampleBufferDisplayLayer: each picture is shown the moment it's decoded. Decoded here and
// not by the layer: then a picture that can't be decoded is known at once, and a key frame asked for. ../android/view.cpp is
// the same for Android, ../mac/view.mm for the Mac.
#include "view.h"
#include "../here.h"
#include "../picture.h"
#include "../screensound.h"
#include "tdstream.h"
#import <CoreMedia/CoreMedia.h>
#import <VideoToolbox/VideoToolbox.h>
#include <atomic>
#include <memory>
#include <mutex>
#include <vector>

struct TdView {
public:
  explicit TdView(AVSampleBufferDisplayLayer *layer) : layer_(layer) {}
  ~TdView() {
    if (tds_) tds_close(tds_); // after it no callback runs
    std::lock_guard<std::mutex> l(m_);
    shut();
    keep(nullptr);
  }

  bool join(const uint8_t *key, const char *ip, uint16_t port) {
    tds_callbacks cb{};
    cb.ctx = this;
    cb.frame = [](void *c, uint32_t, uint32_t, uint32_t, const uint8_t *d, size_t n) {
      auto *v = static_cast<TdView *>(c);
      @autoreleasepool { // TdStream's thread has none
        if (v->frame(d, n)) return;
      }
      v->refused++;
      if (tds *t = v->rx_) tds_key(t);
    };
    cb.sound = [](void *c, uint32_t n, const uint8_t *d, size_t len) {
      auto *v = static_cast<TdView *>(c);
      v->sounds++;
      if (v->loud_) v->sound_.push(int64_t(n) * td::kScreenSoundMs * td::kSoundRate / 1000, d, len);
    };
    tds_ = tds_open(0, key, 0, 0, 0, 0, 0, cb);
    rx_ = tds_;
    if (!tds_ || !tds_peer(tds_, ip, port)) return false;
    tds_here(tds_, td::here().c_str());
    return true;
  }
  uint16_t port() const { return tds_port(tds_); }
  tds_stats line() const { return tds_get_stats(tds_); }

  // The page's Sound: not even the speaker is opened while it's off.
  void sound(bool on) {
    loud_ = on;
    if (!on) sound_.end();
  }
  uint32_t loudest() { return uint32_t(sound_.peak() * 1000); }

  // iOS takes the decoder away from an app that isn't on the screen.
  void look(bool on) {
    {
      std::lock_guard<std::mutex> l(m_);
      if (looks_ == on) return;
      looks_ = on, need_ = true;
      if (!on) shut();
    }
    if (on) tds_key(tds_);
  }

  UIImage *shot() {
    CVPixelBufferRef px = nullptr;
    {
      std::lock_guard<std::mutex> l(m_);
      if (last_) px = CVPixelBufferRetain(last_);
    }
    if (!px) return nil;
    CGImageRef c = nullptr;
    const OSStatus s = VTCreateCGImageFromCVPixelBuffer(px, nullptr, &c);
    CVPixelBufferRelease(px);
    if (s != noErr || !c) return nil;
    UIImage *i = [UIImage imageWithCGImage:c];
    CGImageRelease(c);
    return i;
  }

  std::atomic<uint32_t> size{0}; // of the newest picture shown: width << 16 | height
  std::atomic<uint64_t> pictures{0}, refused{0}, bytes{0}, sounds{0};

private:
  // On TdStream's thread. False: a key frame is needed.
  bool frame(const uint8_t *data, size_t len) {
    td::Picture p;
    if (!td::read(data, len, p)) return false;
    bytes += len;
    std::lock_guard<std::mutex> l(m_);
    if (!looks_) return need_ = true; // nobody looks: look() asks for a key frame when somebody does
    if (!p.key && need_) return false;
    const auto all = td::nals(p.data, p.len);
    if ((p.key && !open(p, all)) || !dec_ || !decode(p, all)) {
      shut();
      return !(need_ = true);
    }
    need_ = false;
    return true;
  }

  // Lengths in place of the start codes, the parameter sets left out: they're in the format.
  bool decode(const td::Picture &p, const std::vector<td::Nal> &all) {
    size_t n = 0;
    for (const auto &x : all) if (!td::isParameter(p.codec, td::nalType(p.codec, x))) n += 4 + x.len;
    if (!n) return false;
    CMBlockBufferRef block = nullptr;
    if (CMBlockBufferCreateWithMemoryBlock(nullptr, nullptr, n, nullptr, nullptr, 0, n, kCMBlockBufferAssureMemoryNowFlag, &block) != noErr) return false;
    size_t i = 0;
    for (const auto &x : all) {
      if (td::isParameter(p.codec, td::nalType(p.codec, x))) continue;
      const uint8_t head[4] = {uint8_t(x.len >> 24), uint8_t(x.len >> 16), uint8_t(x.len >> 8), uint8_t(x.len)};
      CMBlockBufferReplaceDataBytes(head, block, i, 4);
      CMBlockBufferReplaceDataBytes(x.data, block, i + 4, x.len);
      i += 4 + x.len;
    }
    CMSampleBufferRef sample = nullptr;
    const OSStatus made = CMSampleBufferCreateReady(nullptr, block, format_, 1, 0, nullptr, 1, &n, &sample);
    CFRelease(block);
    if (made != noErr) return false;
    now_ = uint32_t(p.w) << 16 | p.h;
    failed_ = false;
    const OSStatus s = VTDecompressionSessionDecodeFrame(dec_, sample, kVTDecodeFrame_1xRealTimePlayback, nullptr, nullptr); // decoded() has run when it returns
    CFRelease(sample);
    return s == noErr && !failed_;
  }

  // The decoder for this key frame: the one there is, unless its parameter sets are others.
  bool open(const td::Picture &p, const std::vector<td::Nal> &all) {
    std::vector<const uint8_t *> sets;
    std::vector<size_t> sizes;
    std::vector<uint8_t> flat;
    for (const auto &x : all)
      if (td::isParameter(p.codec, td::nalType(p.codec, x))) {
        sets.push_back(x.data), sizes.push_back(x.len);
        flat.insert(flat.end(), x.data, x.data + x.len);
      }
    if (dec_ && flat == sets_ && p.codec == kind_) return true;
    shut();
    if (sets.empty()) return false;
    const OSStatus s = p.codec == td::H265 ? CMVideoFormatDescriptionCreateFromHEVCParameterSets(nullptr, sets.size(), sets.data(), sizes.data(), 4, nullptr, &format_)
                                           : CMVideoFormatDescriptionCreateFromH264ParameterSets(nullptr, sets.size(), sets.data(), sizes.data(), 4, &format_);
    if (s != noErr) return format_ = nullptr, false;
    NSDictionary *want = @{(id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange), (id)kCVPixelBufferIOSurfacePropertiesKey: @{}};
    const VTDecompressionOutputCallbackRecord cb = {decoded, this};
    if (VTDecompressionSessionCreate(nullptr, format_, nullptr, (__bridge CFDictionaryRef)want, &cb, &dec_) != noErr) return dec_ = nullptr, shut(), false;
    VTSessionSetProperty(dec_, kVTDecompressionPropertyKey_RealTime, kCFBooleanTrue);
    sets_ = flat, kind_ = p.codec;
    return true;
  }

  void shut() { // m_ is held; decoded() never takes it
    if (dec_) {
      VTDecompressionSessionWaitForAsynchronousFrames(dec_);
      VTDecompressionSessionInvalidate(dec_);
      CFRelease(dec_);
      dec_ = nullptr;
    }
    if (format_) CFRelease(format_);
    format_ = nullptr;
    sets_.clear();
  }

  static void decoded(void *me, void *, OSStatus status, VTDecodeInfoFlags, CVImageBufferRef img, CMTime, CMTime) {
    auto *v = static_cast<TdView *>(me);
    if (status != noErr) v->failed_ = true;
    else if (img) v->show(img);
  }

  void show(CVPixelBufferRef px) { // m_ is held by decode()
    pictures++;
    // As every one of our viewers draws it (../mac/view.mm).
    CVBufferSetAttachment(px, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2, kCVAttachmentMode_ShouldPropagate);
    CVBufferSetAttachment(px, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2, kCVAttachmentMode_ShouldPropagate);
    CVBufferSetAttachment(px, kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2, kCVAttachmentMode_ShouldPropagate);
    CMVideoFormatDescriptionRef f = nullptr;
    if (CMVideoFormatDescriptionCreateForImageBuffer(nullptr, px, &f) != noErr) return;
    const CMSampleTimingInfo when = {kCMTimeInvalid, CMClockGetTime(CMClockGetHostTimeClock()), kCMTimeInvalid};
    CMSampleBufferRef sample = nullptr;
    const OSStatus made = CMSampleBufferCreateReadyWithImageBuffer(nullptr, px, f, &when, &sample);
    CFRelease(f);
    if (made != noErr) return;
    if (CFArrayRef a = CMSampleBufferGetSampleAttachmentsArray(sample, true); a && CFArrayGetCount(a) > 0)
      CFDictionarySetValue((CFMutableDictionaryRef)CFArrayGetValueAtIndex(a, 0), kCMSampleAttachmentKey_DisplayImmediately, kCFBooleanTrue);
    // It broke (the app was away), or has too much waiting: only the newest counts. What it shows stays.
    if (layer_.status == AVQueuedSampleBufferRenderingStatusFailed || layer_.requiresFlushToResumeDecoding || !layer_.isReadyForMoreMediaData) [layer_ flush];
    [layer_ enqueueSampleBuffer:sample];
    CFRelease(sample);
    keep(px);
    size = now_;
  }

  void keep(CVPixelBufferRef px) {
    if (px) CVPixelBufferRetain(px);
    if (last_) CVPixelBufferRelease(last_);
    last_ = px;
  }

  td::ScreenSoundIn sound_;
  std::atomic<bool> loud_{false};
  tds *tds_ = nullptr;
  std::atomic<tds *> rx_{nullptr};
  std::mutex m_;
  AVSampleBufferDisplayLayer *const layer_;
  VTDecompressionSessionRef dec_ = nullptr;
  CMVideoFormatDescriptionRef format_ = nullptr;
  CVPixelBufferRef last_ = nullptr;
  std::vector<uint8_t> sets_;
  uint8_t kind_ = 0;
  uint32_t now_ = 0;
  std::atomic<bool> failed_{false};
  bool looks_ = true, need_ = true;
};

TdView *tdview_open(const uint8_t *key, const char *ip, uint16_t port, AVSampleBufferDisplayLayer *layer) {
  auto v = std::make_unique<TdView>(layer);
  return v->join(key, ip, port) ? v.release() : nullptr;
}
uint16_t tdview_port(TdView *v) { return v->port(); }
void tdview_look(TdView *v, BOOL on) { v->look(on); }
void tdview_sound(TdView *v, BOOL on) { v->sound(on); }
TdViewStats tdview_stats(TdView *v) {
  const uint64_t heard = v->line().heard_ms;
  const uint32_t s = v->size;
  return {heard == UINT64_MAX ? -1 : int64_t(heard), s >> 16, s & 0xffff, int64_t(v->pictures), int64_t(v->refused), int64_t(v->bytes), int64_t(v->sounds), int64_t(v->loudest())};
}
UIImage *tdview_shot(TdView *v) { return v->shot(); }
void tdview_close(TdView *v) { delete v; }
