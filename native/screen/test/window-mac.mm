// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A single borderless window, then the same one with a different shape. A missing ID must give no picture. One that stands still
// goes on being sent until it's as good as it gets, and then no more.
#import <Cocoa/Cocoa.h>
#import <CoreMedia/CoreMedia.h>
#import <VideoToolbox/VideoToolbox.h>
#include "../picture.h"
#include "../screen.h"
#include <atomic>
#include <cassert>
#include <chrono>
#include <cmath>
#include <iostream>
#include <mutex>
#include <vector>

struct Sink final : td::Way {
  std::atomic<uint32_t> pictures{0};
  std::atomic<size_t> most{64000};
  std::mutex m;
  std::vector<std::vector<uint8_t>> sent; // since the last key frame
  bool anew = false; // there was one since it was set back
  bool next(size_t &bytes, uint32_t &refs) override {
    bytes = most;
    refs = pictures;
    return true;
  }
  uint32_t push(uint64_t, bool key, const uint8_t *d, size_t len) override {
    assert(len > 8);
    {
      std::lock_guard<std::mutex> l(m);
      if (key) sent.clear(), anew = true;
      sent.emplace_back(d, d + len);
    }
    return ++pictures;
  }
  bool asks() override { return false; }
};

// The brightness of each picture sent, decoded again; wide: how many in a row.
static std::vector<std::vector<uint8_t>> decoded(const std::vector<std::vector<uint8_t>> &all, size_t &wide) {
  std::vector<std::vector<uint8_t>> out;
  CMVideoFormatDescriptionRef format = nullptr;
  VTDecompressionSessionRef dec = nullptr;
  for (const auto &p : all) {
    std::vector<std::pair<size_t, size_t>> nals; // where each begins, and how long it is
    for (size_t i = td::kHead; i + 4 <= p.size(); i++) {
      if (p[i] || p[i + 1] || p[i + 2] || p[i + 3] != 1) continue;
      if (!nals.empty()) nals.back().second = i - nals.back().first;
      nals.push_back({i + 4, p.size() - i - 4}), i += 3;
    }
    std::vector<uint8_t> avcc;
    const uint8_t *sets[2] = {};
    size_t lens[2] = {};
    for (const auto &[at, n] : nals) {
      const int type = n ? p[at] & 31 : 0;
      if (type == 7 || type == 8) { sets[type - 7] = &p[at], lens[type - 7] = n; continue; }
      for (int k = 3; k >= 0; k--) avcc.push_back(uint8_t(n >> (8 * k)));
      avcc.insert(avcc.end(), p.begin() + ptrdiff_t(at), p.begin() + ptrdiff_t(at + n));
    }
    if (!dec && sets[0] && sets[1]) {
      assert(CMVideoFormatDescriptionCreateFromH264ParameterSets(nullptr, 2, sets, lens, 4, &format) == noErr);
      NSDictionary *want = @{(id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)};
      assert(VTDecompressionSessionCreate(nullptr, format, nullptr, (__bridge CFDictionaryRef)want, nullptr, &dec) == noErr);
    }
    if (!dec) continue;
    CMBlockBufferRef block = nullptr;
    assert(CMBlockBufferCreateWithMemoryBlock(nullptr, nullptr, avcc.size(), nullptr, nullptr, 0, avcc.size(), kCMBlockBufferAssureMemoryNowFlag, &block) == noErr);
    CMBlockBufferReplaceDataBytes(avcc.data(), block, 0, avcc.size());
    CMSampleBufferRef sample = nullptr;
    const size_t size = avcc.size();
    assert(CMSampleBufferCreateReady(nullptr, block, format, 1, 0, nullptr, 1, &size, &sample) == noErr);
    std::vector<uint8_t> luma, *to = &luma;
    size_t *const across = &wide;
    VTDecompressionSessionDecodeFrameWithOutputHandler(dec, sample, 0, nullptr, ^(OSStatus s, VTDecodeInfoFlags, CVImageBufferRef px, CMTime, CMTime) {
      if (s != noErr || !px) return;
      CVPixelBufferLockBaseAddress(px, kCVPixelBufferLock_ReadOnly);
      const size_t w = CVPixelBufferGetWidthOfPlane(px, 0), h = CVPixelBufferGetHeightOfPlane(px, 0), by = CVPixelBufferGetBytesPerRowOfPlane(px, 0);
      *across = w;
      const auto *y = static_cast<const uint8_t *>(CVPixelBufferGetBaseAddressOfPlane(px, 0));
      for (size_t k = 0; k < h; k++) to->insert(to->end(), y + k * by, y + k * by + w);
      CVPixelBufferUnlockBaseAddress(px, kCVPixelBufferLock_ReadOnly);
    });
    VTDecompressionSessionWaitForAsynchronousFrames(dec);
    if (!luma.empty()) out.push_back(std::move(luma));
    CFRelease(sample), CFRelease(block);
  }
  if (dec) VTDecompressionSessionInvalidate(dec), CFRelease(dec);
  if (format) CFRelease(format);
  return out;
}
static double seconds() { return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
static double apart(const std::vector<uint8_t> &a, const std::vector<uint8_t> &b) { // dB
  assert(a.size() == b.size() && !a.empty());
  double e = 0;
  for (size_t i = 0; i < a.size(); i++) e += (double(a[i]) - b[i]) * (double(a[i]) - b[i]);
  return e > 0 ? 10 * std::log10(65025 * double(a.size()) / e) : 99;
}

// The grey of each of the squares below, from the top left one on: 80 rows of 160.
static const std::vector<uint8_t> &greys() {
  static const std::vector<uint8_t> all = [] {
    std::vector<uint8_t> g(80 * 160);
    uint32_t v = 7;
    for (int row = 79; row >= 0; row--) for (size_t x = 0; x < 160; x++) v = v * 1664525 + 1013904223, g[size_t(row) * 160 + x] = uint8_t(v >> 24);
    return g;
  }();
  return all;
}
// A picture of a window `points` wide against what was drawn in it, in dB. How bright the system shows each grey isn't known: it's what the
// best picture has for it on average.
static double sharp(const std::vector<uint8_t> &p, const std::vector<uint8_t> &best, size_t wide, size_t points) {
  assert(wide && p.size() == best.size() && p.size() % wide == 0);
  const size_t high = p.size() / wide;
  const auto grey = [&](size_t i) { return greys()[i / wide * 240 / high / 3 * 160 + i % wide * points / wide / 3]; };
  double sum[256] = {}, n[256] = {}, e = 0;
  for (size_t i = 0; i < best.size(); i++) sum[grey(i)] += best[i], n[grey(i)]++;
  for (size_t i = 0; i < p.size(); i++) {
    const double d = p[i] - sum[grey(i)] / n[grey(i)];
    e += d * d;
  }
  return e > 0 ? 10 * std::log10(65025 * double(p.size()) / e) : 99;
}

// Small grey squares, as hard to send as a page of text.
@interface Squares : NSView
@end
@implementation Squares
- (void)drawRect:(NSRect)r {
  for (int y = 0; y < 80; y++) for (int x = 0; x < 160; x++) {
    [[NSColor colorWithWhite:greys()[size_t(79 - y) * 160 + size_t(x)] / 255. alpha:1] set]; // its rows go up
    NSRectFill(NSMakeRect(x * 3, y * 3, 3, 3));
  }
}
@end

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    NSApp.activationPolicy = NSApplicationActivationPolicyRegular;
    NSWindow *w = [[NSWindow alloc] initWithContentRect:NSMakeRect(40, 40, 480, 240) styleMask:NSWindowStyleMaskBorderless
                                              backing:NSBackingStoreBuffered defer:NO];
    w.releasedWhenClosed = NO;
    [w orderFrontRegardless];
    td::ShareOptions o;
    o.h265 = o.cursor = false;
    o.window = w.windowNumber;
    assert(o.window > 0);
    Sink sink;
    auto capture = td::Share::start(&sink, o);
    for (int width : {480, 320}) {
      const auto before = sink.pictures.load();
      [w setContentSize:NSMakeSize(width, 240)];
      bool seen = false;
      for (int i = 0; i < 240 && !seen; ++i) {
        w.backgroundColor = i % 2 ? NSColor.blueColor : NSColor.greenColor;
        [w displayIfNeeded];
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
        const auto stats = capture->stats();
        seen = sink.pictures > before && stats.height && std::abs(double(stats.width) / stats.height - width / 240.) < 0.02;
        if (!capture->error().empty()) break;
      }
      if (!seen) std::cerr << "Window " << width << ": " << capture->error() << '\n';
      assert(seen);
    }
    // Drawn once, and then it stands still: that picture arrives too, without another one after it.
    const auto run = [](double s) { [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:s]]; };
    run(1);
    for (int k = 0; k < 6; ++k) {
      const auto had = capture->stats().captured;
      w.backgroundColor = k % 2 ? NSColor.orangeColor : NSColor.purpleColor;
      [w displayIfNeeded];
      bool came = false;
      for (int i = 0; i < 60 && !came; ++i) {
        run(0.05);
        const auto st = capture->stats();
        came = st.captured > had && st.sentAt >= st.newestAt; // the newest one went
      }
      const auto st = capture->stats();
      if (!came) std::cerr << "Still, change " << k << ": " << st.captured << " captured (" << had << " before), " << st.encoded << " encoded, " << st.left << " left out, " << st.failed << " failed " << capture->error() << '\n';
      assert(came);
      run(0.3);
    }
    // Something hard to send, and little room for it: a poor picture at first, a better one while it stands still, and an end to it.
    const auto quiet = [&](double most) { // until nothing went for a second; how long that took
      const double from = seconds();
      for (double last = from; seconds() - from < most;) {
        const uint32_t had = sink.pictures;
        run(0.05);
        if (sink.pictures != had) last = seconds();
        else if (seconds() - last > 1) return last - from;
      }
      return -1.;
    };
    assert(quiet(12) >= 0);
    sink.most = 2500;
    w.backgroundColor = NSColor.brownColor; // something easy first, for the encoder to have heard of it
    [w displayIfNeeded];
    assert(quiet(12) >= 0);
    const uint32_t before2 = sink.pictures;
    size_t from = 0;
    {
      std::lock_guard<std::mutex> l(sink.m);
      from = sink.sent.size(), sink.anew = false;
    }
    w.contentView = [Squares new];
    [w displayIfNeeded];
    for (int i = 0; i < 60 && sink.pictures == before2; i++) run(0.05);
    const double took = quiet(14);
    const uint32_t went = sink.pictures - before2;
    std::vector<std::vector<uint8_t>> sent;
    {
      std::lock_guard<std::mutex> l(sink.m);
      sent = sink.sent;
      if (sink.anew) from = 0; // a key frame came: it's the first, or after it
    }
    size_t wide = 0;
    const auto seen = decoded(sent, wide);
    assert(seen.size() == sent.size() && from < seen.size());
    std::cout << "Still: " << went << " pictures in " << took << " s; from the last one, in dB:";
    for (size_t i = from; i < seen.size(); i += i < from + 5 ? 1 : 10) std::cout << ' ' << std::round(apart(seen[i], seen.back()) * 10) / 10;
    const double first = sharp(seen[from], seen.back(), wide, 320), last = sharp(seen.back(), seen.back(), wide, 320);
    std::cout << "; bytes:";
    for (size_t i = from; i < sent.size(); i += i < from + 5 ? 1 : 10) std::cout << ' ' << sent[i].size();
    std::cout << "; against what was drawn: " << std::round(first * 10) / 10 << " at first, " << std::round(last * 10) / 10 << " at last" << std::endl;
    assert(took >= 0 && went > 5 && went < 200);
    // The last one is as good as it gets. The first was poorer, unless the encoder took more room than it was given (GitHub's, without hardware).
    assert(last > 40 && last >= first);
    assert(last > first + 1 || sent[from].size() > 2 * 2500);
    capture.reset();
    [w close];
    o.window = UINT32_MAX;
    const auto before = sink.pictures.load();
    capture = td::Share::start(&sink, o);
    for (int i = 0; i < 140 && capture->error().empty(); ++i)
      [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
    assert(!capture->error().empty() && sink.pictures == before);
    std::cout << "Single window encoded, resized, still, and missing source refused\n";
  }
}
