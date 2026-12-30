// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This Mac's screen to itself through TdStream, measured: from the moment a picture was on the screen until
// it's decoded again. A moving page of text and colour gives the encoder work.
//   tdloop [seconds=8] [fps=60] [h265|h264] [window]
#import <Cocoa/Cocoa.h>
#include "../screen.h"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <mutex>
#include <vector>

@interface Page : NSView
@property(nonatomic) int n;
@end
@implementation Page
- (void)drawRect:(NSRect)r {
  [[NSColor colorWithHue:fmod(self.n / 300.0, 1) saturation:0.3 brightness:0.95 alpha:1] setFill];
  NSRectFill(self.bounds);
  NSDictionary *a = @{NSFontAttributeName: [NSFont monospacedSystemFontOfSize:13 weight:NSFontWeightRegular], NSForegroundColorAttributeName: NSColor.blackColor};
  for (int y = 0; y * 17 < self.bounds.size.height; y++) {
    const int k = y + self.n;
    [[NSString stringWithFormat:@"%06d  const auto row%d = stream.next(%d) * %d; // TdStream, line %d of the moving page", k, k % 97, k * 31 % 1009, k * 7 % 613, k] drawAtPoint:NSMakePoint(12 + k % 5 * 18, y * 17) withAttributes:a];
  }
}
@end

int main(int argc, char **argv) {
  @autoreleasepool {
    const double seconds = argc > 1 ? atof(argv[1]) : 8;
    const int fps = argc > 2 ? atoi(argv[2]) : 60;
    const bool h265 = !(argc > 3 && !strcmp(argv[3], "h264")), show = argc > 4;
    [NSApplication sharedApplication];
    NSApp.activationPolicy = NSApplicationActivationPolicyRegular;
    NSWindow *w = [[NSWindow alloc] initWithContentRect:NSScreen.mainScreen.frame styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
    Page *page = [[Page alloc] initWithFrame:NSScreen.mainScreen.frame];
    w.contentView = page;
    [w orderFrontRegardless];

    struct Seen {
      std::unique_ptr<td::View> view;
      std::mutex m;
      std::vector<double> whole, arrive;
      int bad = 0, w = 0, h = 0;
    } seen;
    seen.view = td::View::make(show, "TdStream");
    seen.view->decoded = [&](uint32_t at, int pw, int ph) {
      const double ms = double(uint32_t(td::clockUs()) - at) / 1000;
      std::lock_guard<std::mutex> l(seen.m);
      seen.whole.push_back(ms), seen.w = pw, seen.h = ph;
    };
    uint8_t key[32];
    arc4random_buf(key, sizeof key);
    tds_callbacks cv = {&seen, [](void *c, uint32_t, uint32_t, uint32_t at, const uint8_t *d, size_t n) {
      auto *s = (Seen *)c;
      { std::lock_guard<std::mutex> l(s->m); s->arrive.push_back(double(uint32_t(td::clockUs()) - at) / 1000); }
      if (!s->view->frame(d, n, at)) s->bad++;
    }, nullptr, nullptr, nullptr};
    tds *a = tds_open(1, key, 0, fps, 3e7, 1e6, 6e7, tds_callbacks{}), *b = tds_open(0, key, 0, 0, 0, 0, 0, cv);
    if (!a || !b) return puts("no socket"), 1;
    tds_peer(b, "127.0.0.1", tds_port(a));
    td::ShareOptions o;
    o.fps = fps, o.h265 = h265;
    auto share = td::Share::start(a, o);
    const double end = CACurrentMediaTime() + seconds;
    while (CACurrentMediaTime() < end) {
      @autoreleasepool {
        page.n++;
        [page setNeedsDisplay:YES];
        [w displayIfNeeded];
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:1.0 / fps]];
      }
    }
    const auto st = share->stats();
    const auto line = tds_get_stats(a);
    const std::string err = share->error();
    share.reset();
    tds_close(a), tds_close(b);
    seen.view.reset();
    auto part = [](std::vector<double> v, double q) {
      if (v.empty()) return -1.0;
      std::sort(v.begin(), v.end());
      return v[std::min(v.size() - 1, size_t(v.size() * q))];
    };
    printf("%dx%d %s %s\n", seen.w, seen.h, st.codec == 2 ? "H.265" : "H.264", st.hardware ? "in hardware" : "in software");
    printf("captured %llu, encoded %llu, left out %llu, arrived %zu, decoded %zu, refused %d\n", st.captured, st.encoded, st.left, seen.arrive.size(), seen.whole.size(), seen.bad);
    printf("on the screen -> arrived ms: half %.1f, 99%% %.1f\n", part(seen.arrive, .5), part(seen.arrive, .99));
    printf("on the screen -> decoded ms: half %.1f, 95%% %.1f, 99%% %.1f\n", part(seen.whole, .5), part(seen.whole, .95), part(seen.whole, .99));
    printf("encoder %.1f ms, %.1f Mb/s allowed\n", st.encodeMs, line.rate / 1e6);
    if (!err.empty()) printf("error: %s\n", err.c_str());
    return !(err.empty() && seen.whole.size() > 30 && seen.bad == 0);
  }
}
