// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdloop on a Mac (measure.h), with a moving page of text.
#import <Cocoa/Cocoa.h>
#include "../measure.h"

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
    const td::Args a(argc, argv);
    [NSApplication sharedApplication];
    NSApp.activationPolicy = NSApplicationActivationPolicyRegular;
    NSWindow *w = [[NSWindow alloc] initWithContentRect:NSScreen.mainScreen.frame styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
    Page *page = [[Page alloc] initWithFrame:NSScreen.mainScreen.frame];
    w.contentView = page;
    [w orderFrontRegardless];
    return td::measure(a, {}, [&](int n) {
      @autoreleasepool {
        page.n = n;
        [page setNeedsDisplay:YES];
        [w displayIfNeeded];
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:1.0 / a.fps]];
      }
    });
  }
}
