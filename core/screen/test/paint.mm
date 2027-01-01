// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This Mac's screen in four colours, each in its quarter, with something small moving in the middle (ios.js). Says its size.
#import <Cocoa/Cocoa.h>

@interface Four : NSView
@property(nonatomic) int n;
@end
@implementation Four
- (BOOL)isFlipped { return YES; }
- (void)drawRect:(NSRect)r {
  const int c[] = {0xc02020, 0x20a040, 0x2040c0, 0xd0c020};
  const double w = self.bounds.size.width / 2, h = self.bounds.size.height / 2;
  for (int k = 0; k < 4; k++) {
    [[NSColor colorWithSRGBRed:(c[k] >> 16) / 255.0 green:(c[k] >> 8 & 255) / 255.0 blue:(c[k] & 255) / 255.0 alpha:1] setFill];
    NSRectFill(NSMakeRect(k % 2 * w, k / 2 * h, w, h));
  }
  [NSColor.whiteColor setFill];
  NSRectFill(NSMakeRect(w - 50 + self.n % 100, h - 5, 10, 10));
}
@end

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    NSApp.activationPolicy = NSApplicationActivationPolicyAccessory;
    const NSRect f = NSScreen.mainScreen.frame;
    NSWindow *w = [[NSWindow alloc] initWithContentRect:f styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
    w.level = NSScreenSaverWindowLevel;
    Four *v = [[Four alloc] initWithFrame:f];
    w.contentView = v;
    [w orderFrontRegardless];
    printf("%dx%d\n", int(f.size.width), int(f.size.height));
    fflush(stdout);
    [NSTimer scheduledTimerWithTimeInterval:1.0 / 30 repeats:YES block:^(NSTimer *) { v.n++, v.needsDisplay = YES; }];
    [NSApp run];
  }
}
