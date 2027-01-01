// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A single borderless window, then the same one with a different shape. A missing ID must give no picture.
#import <Cocoa/Cocoa.h>
#include "../screen.h"
#include <atomic>
#include <cassert>
#include <cmath>
#include <iostream>

struct Sink final : td::Way {
  std::atomic<uint32_t> pictures{0};
  bool next(size_t &bytes, uint32_t &refs) override {
    bytes = 64000;
    refs = pictures;
    return true;
  }
  uint32_t push(uint64_t, bool, const uint8_t *, size_t len) override {
    assert(len > 8);
    return ++pictures;
  }
  bool asks() override { return false; }
};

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
