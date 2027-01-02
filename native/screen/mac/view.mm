// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream -> VideoToolbox -> Metal. Every picture is drawn the moment it's decoded, the newest one only.
#import <Cocoa/Cocoa.h>
#import <CoreMedia/CoreMedia.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#import <VideoToolbox/VideoToolbox.h>
#include "sheets.h"
#include "grid.h"
#include "generate.h"
#include "../hands.h"
#include "../picture.h"
#include "../screen.h"
#include <atomic>
#include <cmath>
#include <mutex>
#include <simd/simd.h>

static NSString *const kShader = @R"(
#include <metal_stdlib>
using namespace metal;
struct V { float4 at [[position]]; float2 uv; };
vertex V vert(uint i [[vertex_id]], constant float2 &fit [[buffer(0)]]) {
  float2 p = float2(i & 1, i >> 1);
  return { float4((p * 2 - 1) * fit * float2(1, -1), 0, 1), p };
}
fragment float4 frag(V v [[stage_in]], texture2d<float> y [[texture(0)]], texture2d<float> c [[texture(1)]]) {
  constexpr sampler s(filter::linear);
  float l = (y.sample(s, v.uv).r - 16.0 / 255) * 255 / 219;
  float2 uv = (c.sample(s, v.uv).rg - 128.0 / 255) * 255 / 224;
  return float4(l + 1.5748 * uv.y, l - 0.1873 * uv.x - 0.4681 * uv.y, l + 1.8556 * uv.x, 1); // BT.709
}
)";

// What the window says about itself.
@interface TDWindow : NSObject <NSWindowDelegate>
@property(nonatomic, copy) void (^told)(const char *);
@property(nonatomic, copy) void (^placed)(BOOL last);
@property(nonatomic, copy) void (^exited)(void);
@property(nonatomic, copy) void (^keys)(BOOL has);
@end
@implementation TDWindow
- (void)windowDidEnterFullScreen:(NSNotification *)n { if (self.placed) self.placed(NO); }
- (void)windowDidExitFullScreen:(NSNotification *)n { if (self.exited) self.exited(); if (self.placed) self.placed(NO); }
- (void)windowDidMove:(NSNotification *)n {
  if (self.placed) self.placed(NO);
}
- (void)windowDidResize:(NSNotification *)n {
  if (self.placed) self.placed(NO);
}
- (void)windowDidEndLiveResize:(NSNotification *)n {
  if (self.placed) self.placed(YES);
}
- (void)windowDidBecomeKey:(NSNotification *)n {
  if (self.keys) self.keys(YES);
}
- (void)windowDidResignKey:(NSNotification *)n {
  if (self.keys) self.keys(NO);
}
- (BOOL)windowShouldClose:(NSWindow *)w {
  if (self.told) self.told("closed");
  return NO;
}
- (void)windowDidMiniaturize:(NSNotification *)n {
  if (self.told) self.told("minimized");
  if (self.placed) self.placed(NO);
}
- (void)windowDidDeminiaturize:(NSNotification *)n {
  if (self.told) self.told("restored");
  if (self.placed) self.placed(NO);
}
@end

// A menu never has the keys; the others do, without a frame too.
@interface TDPanel : NSWindow
@property(nonatomic) BOOL menuPanel;
@end
@implementation TDPanel
- (BOOL)canBecomeKeyWindow {
  return !self.menuPanel;
}
- (BOOL)canBecomeMainWindow {
  return !self.menuPanel;
}
@end

// The picture's place, and what the hand does over it.
@interface TDPicture : NSView
@property(nonatomic, copy) BOOL (^key)(NSEvent *); // NO: the window may use it
@property(nonatomic, copy) void (^mouse)(NSEvent *);
@property(nonatomic, copy) void (^drag)(BOOL);
@property(nonatomic, copy) BOOL (^drop)(NSArray<NSURL *> *, NSPoint);
@property(nonatomic, copy) BOOL (^bare)(void); // our own pointer isn't shown over it
@end
@implementation TDPicture {
  NSCursor *_none;
}
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
  if (!self.drop || !(sender.draggingSourceOperationMask & NSDragOperationCopy)) return NSDragOperationNone;
  self.drag(YES);
  return NSDragOperationCopy;
}
- (void)draggingExited:(id<NSDraggingInfo>)sender { if (self.drag) self.drag(NO); }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
  if (!self.drop) return NO;
  self.drag(NO);
  NSArray *files = [sender.draggingPasteboard readObjectsForClasses:@[NSURL.class] options:@{NSPasteboardURLReadingFileURLsOnlyKey:@YES}];
  return self.drop(files, [self convertPoint:sender.draggingLocation fromView:nil]);
}
- (BOOL)isFlipped {
  return YES;
}
- (BOOL)acceptsFirstResponder {
  return YES;
}
- (BOOL)acceptsFirstMouse:(NSEvent *)e {
  return YES;
}
- (BOOL)mouseDownCanMoveWindow {
  return NO;
}
- (void)updateTrackingAreas {
  for (NSTrackingArea *a in self.trackingAreas.copy) [self removeTrackingArea:a];
  [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                     options:NSTrackingMouseMoved | NSTrackingMouseEnteredAndExited | NSTrackingCursorUpdate | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                       owner:self
                                                    userInfo:nil]];
  [super updateTrackingAreas];
}
- (void)cursorUpdate:(NSEvent *)e {
  if (!_none) _none = [[NSCursor alloc] initWithImage:[[NSImage alloc] initWithSize:NSMakeSize(16, 16)] hotSpot:NSZeroPoint];
  [(self.bare && self.bare() ? _none : NSCursor.arrowCursor) set];
}
- (void)keyDown:(NSEvent *)e {
  if (!self.key || !self.key(e)) [super keyDown:e];
}
- (void)keyUp:(NSEvent *)e {
  if (!self.key || !self.key(e)) [super keyUp:e];
}
- (void)flagsChanged:(NSEvent *)e {
  if (!self.key || !self.key(e)) [super flagsChanged:e];
}
- (BOOL)performKeyEquivalent:(NSEvent *)e { // with Command: to the other computer, not to our menu
  return self.window.isKeyWindow && self.key ? self.key(e) : NO;
}
- (void)to:(NSEvent *)e {
  if (self.mouse) self.mouse(e);
}
- (void)mouseExited:(NSEvent *)e { [self to:e]; }
- (void)mouseMoved:(NSEvent *)e { [self to:e]; }
- (void)mouseDragged:(NSEvent *)e { [self to:e]; }
- (void)rightMouseDragged:(NSEvent *)e { [self to:e]; }
- (void)otherMouseDragged:(NSEvent *)e { [self to:e]; }
- (void)mouseDown:(NSEvent *)e { [self to:e]; }
- (void)mouseUp:(NSEvent *)e { [self to:e]; }
- (void)rightMouseDown:(NSEvent *)e { [self to:e]; }
- (void)rightMouseUp:(NSEvent *)e { [self to:e]; }
- (void)otherMouseDown:(NSEvent *)e { [self to:e]; }
- (void)otherMouseUp:(NSEvent *)e { [self to:e]; }
- (void)scrollWheel:(NSEvent *)e { [self to:e]; }
- (void)tabletProximity:(NSEvent *)e { [self to:e]; }
@end

// The toolbar, in the system's title bar.
@interface TDStrip : NSView
@property(nonatomic, copy) void (^mouse)(NSEvent *);
@end
@implementation TDStrip
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)e { return YES; }
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (void)updateTrackingAreas {
  for (NSTrackingArea *a in self.trackingAreas.copy) [self removeTrackingArea:a];
  [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                     options:NSTrackingMouseMoved | NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                       owner:self
                                                    userInfo:nil]];
  [super updateTrackingAreas];
}
- (void)mouseMoved:(NSEvent *)e { if (self.mouse) self.mouse(e); }
- (void)mouseEntered:(NSEvent *)e { if (self.mouse) self.mouse(e); }
- (void)mouseExited:(NSEvent *)e { if (self.mouse) self.mouse(e); }
- (void)mouseDown:(NSEvent *)e { if (self.mouse) self.mouse(e); }
- (void)mouseDragged:(NSEvent *)e { if (self.mouse) self.mouse(e); }
- (void)mouseUp:(NSEvent *)e { if (self.mouse) self.mouse(e); }
@end

namespace td {

// A Mac's key number as a key's USB number (Carbon's kVK_…). 0: none.
static int usageOfKey(int k) {
  static const unsigned char u[0x80] = {
    0x04, 0x16, 0x07, 0x09, 0x0b, 0x0a, 0x1d, 0x1b, 0x06, 0x19, 0x64, 0x05, 0x14, 0x1a, 0x08, 0x15, // A S D F H G Z X C V § B Q W E R
    0x1c, 0x17, 0x1e, 0x1f, 0x20, 0x21, 0x23, 0x22, 0x2e, 0x26, 0x24, 0x2d, 0x25, 0x27, 0x30, 0x12, // Y T 1 2 3 4 6 5 = 9 7 - 8 0 ] O
    0x18, 0x2f, 0x0c, 0x13, 0x28, 0x0f, 0x0d, 0x34, 0x0e, 0x33, 0x31, 0x36, 0x38, 0x11, 0x10, 0x37, // U [ I P Return L J ' K ; \ , / N M .
    0x2b, 0x2c, 0x35, 0x2a, 0, 0x29, 0xe7, 0xe3, 0xe1, 0x39, 0xe2, 0xe0, 0xe5, 0xe6, 0xe4, 0, // Tab Space ` Delete - Esc ⌘r ⌘ ⇧ ⇪ ⌥ ⌃ ⇧r ⌥r ⌃r fn
    0x6c, 0x63, 0, 0x55, 0, 0x57, 0, 0x53, 0x80, 0x81, 0x7f, 0x54, 0x58, 0, 0x56, 0x6d, // F17 . - * - + - Clear Vol+ Vol- Mute / Enter - - F18
    0x6e, 0x67, 0x62, 0x59, 0x5a, 0x5b, 0x5c, 0x5d, 0x5e, 0x5f, 0x6f, 0x60, 0x61, 0x89, 0x87, 0x85, // F19 = 0 1 2 3 4 5 6 7 F20 8 9 ¥ _ ,
    0x3e, 0x3f, 0x40, 0x3c, 0x41, 0x42, 0x91, 0x44, 0x90, 0x68, 0x6b, 0x69, 0, 0x43, 0x65, 0x45, // F5 F6 F7 F3 F8 F9 Eisu F11 Kana F13 F16 F14 - F10 Menu F12
    0, 0x6a, 0x49, 0x4a, 0x4b, 0x4c, 0x3d, 0x4d, 0x3b, 0x4e, 0x3a, 0x50, 0x4f, 0x51, 0x52, 0}; // - F15 Help Home PgUp Del F4 End F2 PgDn F1 ← → ↓ ↑
  return k >= 0 && k < 0x80 ? u[k] : 0;
}
// Whether the modifier with this key number is down: AppKit's flags say which of the two (IOLLEvent.h).
static bool modifierDown(int k, NSEventModifierFlags f) {
  switch (k) {
    case 0x37: return f & 0x08;
    case 0x36: return f & 0x10;
    case 0x38: return f & 0x02;
    case 0x3c: return f & 0x04;
    case 0x3a: return f & 0x20;
    case 0x3d: return f & 0x40;
    case 0x3b: return f & 0x01;
    case 0x3e: return f & 0x2000;
  }
  return false;
}

class MacView final : public View {
public:
  MacView(bool window, const std::string &title, bool hidden, Kind kind, const Rect4 &at) : kind_(kind) {
    if (!window) return;
    device_ = MTLCreateSystemDefaultDevice();
    if (device_) {
      commands_ = [device_ newCommandQueue];
      NSError *e = nil;
      id<MTLLibrary> lib = [device_ newLibraryWithSource:kShader options:nil error:&e];
      MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
      d.vertexFunction = [lib newFunctionWithName:@"vert"];
      d.fragmentFunction = [lib newFunctionWithName:@"frag"];
      d.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
      pipeline_ = lib ? [device_ newRenderPipelineStateWithDescriptor:d error:&e] : nil;
      CVMetalTextureCacheCreate(nullptr, nullptr, device_, nullptr, &cache_);
    }
    layer_ = [CAMetalLayer layer];
    layer_.device = device_;
    layer_.pixelFormat = MTLPixelFormatBGRA8Unorm;
    layer_.framebufferOnly = YES;
    layer_.maximumDrawableCount = 2; // nothing waits behind the picture on the screen
    layer_.displaySyncEnabled = NO;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceITUR_709);
    layer_.colorspace = space;
    CGColorSpaceRelease(space);
    // All of the picture, in its shape; what's left over stays black.
    layer_.contentsGravity = kCAGravityResizeAspect;
    layer_.backgroundColor = CGColorGetConstantColor(kCGColorBlack);
    window_ = [[TDPanel alloc] initWithContentRect:NSMakeRect(80, 80, 960, 600)
                                         styleMask:kind == Menu ? NSWindowStyleMaskBorderless
                                                                : NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                           backing:NSBackingStoreBuffered defer:NO];
    window_.menuPanel = kind == Menu;
    if (kind == Menu) window_.level = NSPopUpMenuWindowLevel, window_.hasShadow = YES;
    window_.contentView = picture_ = [TDPicture new];
    window_.initialFirstResponder = picture_;
    window_.title = @(title.c_str());
    window_.releasedWhenClosed = NO;
    window_.collectionBehavior = NSWindowCollectionBehaviorFullScreenPrimary;
    picture_.layer = layer_;
    picture_.wantsLayer = YES;
    if (kind == Screen) {
      const NSRect area = NSScreen.screens.firstObject.visibleFrame;
      const double w = std::round(area.size.width * .8), h = std::min(area.size.height, std::round(w * 9 / 16));
      [window_ setContentSize:NSMakeSize(w,h)];
      [window_ setFrameTopLeftPoint:NSMakePoint(area.origin.x + std::round((area.size.width-w)/2),
                                               NSMaxY(area) - std::round((area.size.height-h)/2))];
      if (at.w > 0 && at.h > 0) setBounds(at);
    }
    listen();
    if (kind == Screen) {
      strip_.frame(Overlay::Frame::Buttons);
      overlay_.pressed = strip_.pressed = [this](const std::string &id) {
        if (id == "pin") return top(window_.level != NSFloatingWindowLevel);
        if (id == "full") return [window_ toggleFullScreen:nil];
        if (auto fn = press_) fn(id);
      };
      window_.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua]; // the buttons are drawn for a dark one
      buttons_ = [[TDStrip alloc] initWithFrame:NSMakeRect(0, 0, 10, 28)];
      buttons_.wantsLayer = YES;
      buttons_.mouse = ^(NSEvent *e) { stripped(e); };
      NSTitlebarAccessoryViewController *bar = [NSTitlebarAccessoryViewController new];
      bar.layoutAttribute = NSLayoutAttributeRight;
      bar.view = buttons_;
      [window_ addTitlebarAccessoryViewController:bar];
      timer_ = [NSTimer timerWithTimeInterval:1.0 / 60 repeats:YES block:^(NSTimer *) { paint(); }];
      [NSRunLoop.mainRunLoop addTimer:timer_ forMode:NSRunLoopCommonModes];
    }
    if (!hidden && kind == Screen) [window_ makeKeyAndOrderFront:nil];
  }

  ~MacView() override {
    std::lock_guard<std::mutex> l(m_);
    closeDecoder();
    stopFrames();
    if (cache_) CFRelease(cache_);
    [timer_ invalidate];
    if (ups_) [NSEvent removeMonitor:ups_];
    picture_.drop = nil, picture_.drag = nil, buttons_.mouse = nil;
    picture_.key = nil, picture_.mouse = nil, picture_.bare = nil;
    window_.delegate = nil;
    [window_ orderOut:nil];
  }

  void clear() override {
    std::lock_guard<std::mutex> l(m_);
    closeDecoder();
    stopFrames();
    sets_.clear();
    size_ = 0;
    resetFit_ = true;
    if (!pipeline_ || !layer_.drawableSize.width) return;
    @autoreleasepool {
      if (id<CAMetalDrawable> to = [layer_ nextDrawable]) { // black
        MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
        pass.colorAttachments[0].texture = to.texture;
        pass.colorAttachments[0].loadAction = MTLLoadActionClear;
        pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 1);
        pass.colorAttachments[0].storeAction = MTLStoreActionStore;
        id<MTLCommandBuffer> b = [commands_ commandBuffer];
        [[b renderCommandEncoderWithDescriptor:pass] endEncoding];
        [b presentDrawable:to];
        [b commit];
      }
    }
  }
  // From here to frame() on the main thread, as AppKit wants.
  void over(const Json &look) override {
    if (!window_ || kind_ != Screen) return;
    overlay_.set(look), strip_.set(look);
    paint(); // update button geometry before the next event
  }
  void onWindow(std::function<void(const char *)> fn) override {
    if (!window_) return fn("failed");
    delegate_.told = ^(const char *what) { fn(what); };
    fn("shown");
  }
  void cell(int x, int y, int n, int of) override {
    if (!window_ || kind_ != Screen) return;
    double top = NSScreen.screens.firstObject.frame.size.height;
    for (NSScreen *screen in NSScreen.screens) {
      NSRect f = screen.frame, a = screen.visibleFrame;
      if (x < NSMinX(f) || x >= NSMaxX(f) || y < top - NSMaxY(f) || y >= top - NSMinY(f)) continue;
      Rect4 r = grid({int(a.origin.x), int(top - NSMaxY(a)), int(a.size.width), int(a.size.height)}, n, of);
      if (r.w < 1 || r.h < 1) return;
      if (window_.styleMask & NSWindowStyleMaskFullScreen) {
        bool leaving = delegate_.exited != nil;
        delegate_.exited = ^{ delegate_.exited = nil; fill(r); };
        if (!leaving) full(false);
      } else fill(r);
      return;
    }
  }
  void onAt(std::function<void(const At &)> fn) override {
    at_ = std::move(fn);
    reported_ = false;
    where(false);
  }
  void onDrop(std::function<void(const std::vector<std::string> &, double, double)> fn) override {
    if (!window_ || kind_ != Screen) return;
    [picture_ registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
    picture_.drag = ^(BOOL on) { overlay_.dragging(on); };
    picture_.drop = ^BOOL(NSArray<NSURL *> *files, NSPoint p) {
      std::vector<std::string> paths;
      for (NSURL *url in files) if (url.isFileURL && url.path.isAbsolutePath) paths.emplace_back(url.path.precomposedStringWithCanonicalMapping.UTF8String);
      if (paths.empty() || !fn) return NO;
      double x, y;
      if (!Hands::spot(p.x, p.y, box(), x, y)) x = y = -1;
      fn(paths, x, y);
      return YES;
    };
  }
  void onPress(std::function<void(const std::string &)> fn) override { press_ = std::move(fn); }
  void onHand(std::function<void(const Hand &)> fn) override { hands_.say = fn; }
  void input(bool on) override {
    hands_.on(on);
    [window_ invalidateCursorRectsForView:picture_];
  }
  void place(int x, int y, int w, int h, bool first) override {
    if (!window_) return;
    // From the top of the first monitor, as today's; AppKit counts from its bottom.
    const CGFloat top = NSScreen.screens.firstObject.frame.size.height;
    NSRect r = [window_ frameRectForContentRect:NSMakeRect(0, 0, w, h)];
    const NSRect now = window_.frame;
    const bool moves = first || kind_ == Menu;
    r.origin.x = moves ? x : now.origin.x;
    r.origin.y = moves ? top - y - r.size.height : now.origin.y + now.size.height - r.size.height;
    [window_ setFrame:r display:YES];
    if (!first) return;
    there_ = true;
    if (kind_ == Menu) [window_ orderFrontRegardless];
    else [NSApp activateIgnoringOtherApps:YES], [window_ makeKeyAndOrderFront:nil];
    where(false);
  }
  void most(int w, int h) override { window_.contentMaxSize = w > 0 && h > 0 ? NSMakeSize(w, h) : NSMakeSize(CGFLOAT_MAX, CGFLOAT_MAX); }
  void icon(int w, int h, const std::string &bgra, const std::string &) override { // the Dock's, which this program has to itself
    if (w < 1 || h < 1 || w > 1024 || h > 1024 || bgra.size() != size_t(w) * h * 4) return;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:nullptr pixelsWide:w pixelsHigh:h bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO
                                                                colorSpaceName:NSDeviceRGBColorSpace bitmapFormat:NSBitmapFormatAlphaNonpremultiplied bytesPerRow:w * 4 bitsPerPixel:32];
    unsigned char *to = rep.bitmapData;
    if (!to) return;
    for (size_t i = 0; i < bgra.size(); i += 4) to[i] = uint8_t(bgra[i + 2]), to[i + 1] = uint8_t(bgra[i + 1]), to[i + 2] = uint8_t(bgra[i]), to[i + 3] = uint8_t(bgra[i + 3]);
    NSImage *i = [[NSImage alloc] initWithSize:NSMakeSize(w, h)];
    [i addRepresentation:rep];
    NSApp.applicationIconImage = i;
  }
  void onPlace(std::function<void(const Place &)> fn) override { placed_ = fn; }
  void title(const std::string &t) override { window_.title = @(t.c_str()) ?: @"TwinDesk"; }
  void front() override {
    [window_ deminiaturize:nil];
    [window_ makeKeyAndOrderFront:nil];
    if (kind_ == Screen) where(false);
  }
  void full(bool on) override {
    if (window_ && on != ((window_.styleMask & NSWindowStyleMaskFullScreen) != 0)) [window_ toggleFullScreen:nil];
  }
  void top(bool on) override { overlay_.pinned(on), strip_.pinned(on); window_.level = on ? NSFloatingWindowLevel : NSNormalWindowLevel; }

  void generate(bool on) override {
    if (kind_ != Screen || !window_) return;
    const int hz = int(window_.screen.maximumFramesPerSecond);
    const int wanted = on ? (hz > 0 ? hz : 60) : 0;
    if (rate_.exchange(wanted) != wanted) stopFrames();
  }
  How how() override {
    double elapsed = decodeMs_;
    return elapsed > 0 ? How{"VideoToolbox", hardware_.load(), elapsed} : How{};
  }

  bool frame(const uint8_t *data, size_t len, uint32_t at) override {
    Picture p;
    if (!read(data, len, p)) return false;
    std::lock_guard<std::mutex> l(m_);
    const auto all = nals(p.data, p.len);
    if (p.key && !openDecoder(p, all)) return false;
    if (!dec_) return false;
    // Lengths in place of the start codes, the parameter sets left out: they're in the format.
    size_t n = 0;
    for (const auto &x : all) if (!isParameter(p.codec, nalType(p.codec, x))) n += 4 + x.len;
    if (!n) return false;
    CMBlockBufferRef block = nullptr;
    if (CMBlockBufferCreateWithMemoryBlock(nullptr, nullptr, n, nullptr, nullptr, 0, n, kCMBlockBufferAssureMemoryNowFlag, &block) != noErr) return false;
    size_t i = 0;
    for (const auto &x : all) {
      if (isParameter(p.codec, nalType(p.codec, x))) continue;
      const uint8_t head[4] = {uint8_t(x.len >> 24), uint8_t(x.len >> 16), uint8_t(x.len >> 8), uint8_t(x.len)};
      CMBlockBufferReplaceDataBytes(head, block, i, 4);
      CMBlockBufferReplaceDataBytes(x.data, block, i + 4, x.len);
      i += 4 + x.len;
    }
    CMSampleBufferRef sample = nullptr;
    const OSStatus made = CMSampleBufferCreateReady(nullptr, block, format_, 1, 0, nullptr, 1, &n, &sample);
    CFRelease(block);
    if (made != noErr) return false;
    began_ = CACurrentMediaTime();
    const OSStatus s = VTDecompressionSessionDecodeFrame(dec_, sample, kVTDecodeFrame_1xRealTimePlayback, (void *)(uintptr_t)at, nullptr);
    CFRelease(sample);
    return s == noErr;
  }

private:
  // ---- the hand, on the main thread ----

  static int64_t now() { return int64_t(CACurrentMediaTime() * 1000); }
  // PcView._fit runs on video resize and fits only once per offer.
  void fit() {
    const uint64_t size = size_;
    if (resetFit_.exchange(false)) fitted_ = false, previousSize_ = 0;
    if (!size || previousSize_ == size) return;
    previousSize_ = size;
    const double w = double(size >> 32), h = double(uint32_t(size));
    window_.contentAspectRatio = NSMakeSize(w,h);
    if (fitted_ || (window_.styleMask & NSWindowStyleMaskFullScreen)) return;
    fitted_ = true;
    const NSRect area = (window_.screen ?: NSScreen.screens.firstObject).visibleFrame;
    const double k = std::min({1.0, area.size.width * .9 / w, area.size.height * .9 / h});
    [window_ setContentSize:NSMakeSize(std::round(w*k), std::round(h*k))];
    NSRect r = window_.frame;
    [window_ setFrameOrigin:NSMakePoint(std::round(NSMidX(area) - r.size.width/2), std::round(NSMidY(area) - r.size.height/2))];
  }
  void paint() {
    fit();
    const double k = window_.backingScaleFactor;
    const NSSize b = picture_.bounds.size;
    overlay_.size(int(b.width * k), int(b.height * k), k);
    const auto t = now();
    const bool full = (window_.styleMask & NSWindowStyleMaskFullScreen) != 0;
    overlay_.state(full, false, true);
    if (overlay_.due(t)) sheets(layer_, overlay_.draw(t), k);
    // The title bar's: in full screen the one over the picture is there instead. Its name and the three buttons need the rest.
    buttons_.hidden = full;
    if (full) return;
    strip_.state(false, false, window_.isKeyWindow);
    strip_.size(int(std::max<CGFloat>(0, window_.frame.size.width - 160) * k), int(std::max<CGFloat>(20, buttons_.bounds.size.height) * k), k);
    if (!strip_.due(t)) return;
    const auto &l = strip_.draw(t);
    if (const CGFloat w = std::max(1, strip_.wide()) / k; std::fabs(buttons_.frame.size.width - w) > 0.5) [buttons_ setFrameSize:NSMakeSize(w, buttons_.frame.size.height)];
    sheets(buttons_.layer, l, k);
  }
  void stripped(NSEvent *e) {
    const NSPoint p = [buttons_ convertPoint:e.locationInWindow fromView:nil];
    const double k = window_.backingScaleFactor;
    switch (e.type) {
      case NSEventTypeMouseExited: strip_.left(now()); break;
      case NSEventTypeLeftMouseDown: strip_.button(0, true, p.x * k, p.y * k); break;
      case NSEventTypeLeftMouseUp: strip_.button(0, false, p.x * k, p.y * k); break;
      default: strip_.move(p.x * k, p.y * k, e.type == NSEventTypeLeftMouseDragged, now());
    }
    const std::string hint = strip_.hint();
    NSString *tip = hint.empty() ? nil : @(hint.c_str());
    if (tip != buttons_.toolTip && ![tip isEqualToString:buttons_.toolTip]) buttons_.toolTip = tip;
  }

  void listen() {
    delegate_ = [TDWindow new];
    delegate_.placed = ^(BOOL last) { where(last); };
    delegate_.keys = ^(BOOL has) { if (kind_ != Menu) hands_.focus(has); };
    window_.delegate = delegate_;
    picture_.key = ^BOOL(NSEvent *e) { return key(e); };
    picture_.mouse = ^(NSEvent *e) { mouse(e); };
    picture_.bare = ^BOOL {
      const NSPoint p = [picture_ convertPoint:window_.mouseLocationOutsideOfEventStream fromView:nil];
      const double k = window_.backingScaleFactor;
      return kind_ == Screen && !overlay_.over(p.x*k, p.y*k) && hands_.over(p.x, p.y, box());
    };
    // AppKit keeps a key let go of with Command down to itself.
    ups_ = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyUp handler:^NSEvent *(NSEvent *e) {
      return e.window == window_ && (e.modifierFlags & NSEventModifierFlagCommand) && key(e) ? nil : e;
    }];
  }
  Hands::Box box() const {
    const NSSize s = picture_.bounds.size;
    const uint64_t p = size_;
    return {s.width, s.height, double(p >> 32), double(uint32_t(p))};
  }
  bool key(NSEvent *e) {
    const std::string code = keyOfUsage(usageOfKey(e.keyCode));
    const NSEventModifierFlags f = e.modifierFlags; // viewer-keys.js
    const int mods = (f & NSEventModifierFlagShift ? 1 : 0) | (f & NSEventModifierFlagControl ? 2 : 0) | (f & NSEventModifierFlagOption ? 4 : 0) | (f & NSEventModifierFlagCommand ? 8 : 0);
    if (e.type == NSEventTypeFlagsChanged) {
      if (code != "CapsLock") return hands_.key(code, modifierDown(e.keyCode, e.modifierFlags), mods);
      hands_.key(code, true, mods); // a whole tap each time: the Mac tells of it being on or off
      return hands_.key(code, false);
    }
    const bool down = e.type == NSEventTypeKeyDown;
    if (kind_ == Screen && code == "KeyF" && (e.modifierFlags & NSEventModifierFlagCommand) && (e.modifierFlags & NSEventModifierFlagControl)) {
      if (down && !e.isARepeat) [window_ toggleFullScreen:nil];
      return true;
    }
    return hands_.key(code, down, mods);
  }
  // A pen over the picture (shared/viewer-pen.js), told of as a page tells it: its events are the mouse's, with a subtype. false: the mouse's.
  bool pen(NSEvent *e, const NSPoint &p, const Hands::Box &b) {
    const NSEventType t = e.type;
    const double now = Hands::clock();
    if (t == NSEventTypeMouseExited) return hands_.penThere() && !hands_.penHeld() ? hands_.penAway(now) : void(), false;
    const bool nears = t == NSEventTypeTabletProximity || (t != NSEventTypeScrollWheel && e.subtype == NSEventSubtypeTabletProximity);
    if (nears) {
      eraser_ = e.pointingDeviceType == NSPointingDeviceTypeEraser;
      if (!e.enteringProximity && hands_.penThere()) hands_.penAway(now);
      if (!e.enteringProximity) penBits_ = 0;
      return true;
    }
    if (t == NSEventTypeScrollWheel || e.subtype != NSEventSubtypeTabletPoint) return false;
    const bool down = t == NSEventTypeLeftMouseDown || t == NSEventTypeRightMouseDown || t == NSEventTypeOtherMouseDown;
    const bool up = t == NSEventTypeLeftMouseUp || t == NSEventTypeRightMouseUp || t == NSEventTypeOtherMouseUp;
    const bool tip = t == NSEventTypeLeftMouseDown || t == NSEventTypeLeftMouseUp, side = t == NSEventTypeRightMouseDown || t == NSEventTypeRightMouseUp;
    const int which = tip ? eraser_ ? 5 : 0 : side ? 2 : 1, bit = tip ? eraser_ ? 32 : 1 : side ? 2 : 4;
    if (t == NSEventTypeMouseMoved) penBits_ = 0;
    if (down) penBits_ |= bit;
    if (up) penBits_ &= tip ? ~33 : ~bit;
    if (kind_ == Screen && !hands_.penHeld()) { // the toolbar's: a mouse does there
      const double k = window_.backingScaleFactor;
      const bool there = down || up || penOurs_ ? overlay_.over(p.x * k, p.y * k) : overlay_.move(p.x * k, p.y * k, false, MacView::now());
      if (down) penOurs_ = there;
      const bool its = penOurs_ || there;
      if (up) penOurs_ = false;
      if (its) return hands_.penThere() ? hands_.penAway(now) : void(), false;
    }
    [picture_ cursorUpdate:e];
    PenSample s;
    s.ms = e.timestamp * 1000, s.x = p.x, s.y = p.y, s.p = e.pressure, s.buttons = penBits_;
    const NSPoint tilt = e.tilt; // up is positive there, towards the person in a page
    s.tx = tilt.x * 90, s.ty = -tilt.y * 90, s.tw = ((int(e.rotation) % 360) + 360) % 360;
    if (down) hands_.penDown(s, which, b, now);
    else if (up) hands_.penUp(s, which, b, now);
    else hands_.penMove({s}, b, now);
    return true;
  }
  void mouse(NSEvent *e) {
    const NSPoint p = e.type == NSEventTypeTabletProximity ? NSZeroPoint : [picture_ convertPoint:e.window ? e.locationInWindow : [window_ convertPointFromScreen:e.locationInWindow] fromView:nil];
    const auto b = box();
    if (pen(e, p, b)) return;
    const auto which = [&] { return e.type == NSEventTypeRightMouseDown || e.type == NSEventTypeRightMouseUp ? 1 : e.type == NSEventTypeLeftMouseDown || e.type == NSEventTypeLeftMouseUp ? 0 : int(e.buttonNumber); };
    if (kind_ == Screen) {
      const double k = window_.backingScaleFactor, x = p.x * k, y = p.y * k;
      switch (e.type) {
        case NSEventTypeMouseExited: return overlay_.left(now());
        case NSEventTypeScrollWheel:
          if (overlay_.over(x, y)) return;
          break;
        case NSEventTypeLeftMouseDown: case NSEventTypeRightMouseDown: case NSEventTypeOtherMouseDown:
          if (overlay_.button(which(), true, x, y)) return;
          break;
        case NSEventTypeLeftMouseUp: case NSEventTypeRightMouseUp: case NSEventTypeOtherMouseUp:
          if (overlay_.button(which(), false, x, y)) return;
          break;
        default: {
          const bool mine = overlay_.move(x, y, hands_.holds(), now());
          [picture_ cursorUpdate:e];
          if (mine) return;
        }
      }
    }
    if (e.type != NSEventTypeScrollWheel && !hands_.holds() && hands_.penRecent(Hands::clock())) return; // the one that's made of a pen
    switch (e.type) {
      case NSEventTypeLeftMouseDown:
      case NSEventTypeRightMouseDown:
      case NSEventTypeOtherMouseDown: return hands_.button(which(), true, p.x, p.y, b);
      case NSEventTypeLeftMouseUp:
      case NSEventTypeRightMouseUp:
      case NSEventTypeOtherMouseUp: return hands_.button(which(), false, p.x, p.y, b);
      case NSEventTypeScrollWheel: {
        const double by = e.hasPreciseScrollingDeltas ? 1 : 40; // a wheel's notch, as in a page
        return hands_.wheel(-e.scrollingDeltaX * by, -e.scrollingDeltaY * by, p.x, p.y, b);
      }
      default: return hands_.move(p.x, p.y, b), hands_.flush(); // macOS has put the places since the last picture together already
    }
  }
  void fill(Rect4 r) {
    if (window_.zoomed) [window_ zoom:nil];
    window_.contentResizeIncrements = NSMakeSize(1,1);
    setBounds(r);
  }
  void setBounds(Rect4 r) {
    [window_ setFrame:NSMakeRect(r.x, NSScreen.screens.firstObject.frame.size.height - r.y - r.h, r.w, r.h) display:YES];
  }
  void where(bool last) {
    if (kind_ == Screen && window_ && at_ && !window_.miniaturized) {
      NSRect r = window_.frame;
      At a;
      a.now = {int(r.origin.x), int(NSScreen.screens.firstObject.frame.size.height - NSMaxY(r)), int(r.size.width), int(r.size.height)};
      a.full = (window_.styleMask & NSWindowStyleMaskFullScreen) != 0;
      a.normal = (a.full || window_.zoomed) && said_.normal.w ? said_.normal : a.now;
      if (reported_ && said_.now == a.now && said_.normal == a.normal && said_.full == a.full) return;
      reported_ = true;
      said_ = a;
      auto fn = at_;
      return fn(a);
    }
    if (kind_ == Screen || !there_ || !placed_) return;
    const NSRect out = window_.frame, in = [window_ contentRectForFrameRect:out];
    const CGFloat top = NSScreen.screens.firstObject.frame.size.height;
    Place p;
    p.min = window_.miniaturized, p.last = last, p.window = uint64_t(window_.windowNumber);
    p.x = int(in.origin.x), p.y = int(top - in.origin.y - in.size.height), p.w = int(in.size.width), p.h = int(in.size.height);
    p.left = int(in.origin.x - out.origin.x), p.right = int(out.size.width - in.size.width) - p.left;
    p.bottom = int(in.origin.y - out.origin.y), p.top = int(out.size.height - in.size.height) - p.bottom;
    placed_(p);
  }

  bool openDecoder(const Picture &p, const std::vector<Nal> &all) {
    std::vector<const uint8_t *> sets;
    std::vector<size_t> sizes;
    std::vector<uint8_t> flat;
    for (const auto &x : all)
      if (isParameter(p.codec, nalType(p.codec, x))) {
        sets.push_back(x.data), sizes.push_back(x.len);
        flat.insert(flat.end(), x.data, x.data + x.len);
      }
    if (dec_ && flat == sets_) return true; // the same as before: carry on
    CMVideoFormatDescriptionRef f = nullptr;
    const OSStatus s = p.codec == H265 ? CMVideoFormatDescriptionCreateFromHEVCParameterSets(nullptr, sets.size(), sets.data(), sizes.data(), 4, nullptr, &f)
                                       : CMVideoFormatDescriptionCreateFromH264ParameterSets(nullptr, sets.size(), sets.data(), sizes.data(), 4, &f);
    if (s != noErr) return false;
    closeDecoder();
    stopFrames();
    format_ = f;
    sets_ = flat;
    NSDictionary *want = @{(id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange), (id)kCVPixelBufferMetalCompatibilityKey: @YES};
    VTDecompressionOutputCallbackRecord cb = {decodedOne, this};
    if (VTDecompressionSessionCreate(nullptr, format_, nullptr, (__bridge CFDictionaryRef)want, &cb, &dec_) != noErr) return dec_ = nullptr, false;
    CFBooleanRef hw = nullptr;
    VTSessionCopyProperty(dec_, kVTDecompressionPropertyKey_UsingHardwareAcceleratedVideoDecoder, nullptr, &hw);
    hardware_ = hw && CFBooleanGetValue(hw);
    if (hw) CFRelease(hw);
    VTSessionSetProperty(dec_, kVTDecompressionPropertyKey_RealTime, kCFBooleanTrue);
    return true;
  }

  void closeDecoder() {
    if (dec_) {
      VTDecompressionSessionWaitForAsynchronousFrames(dec_);
      VTDecompressionSessionInvalidate(dec_);
      CFRelease(dec_);
      dec_ = nullptr;
    }
    decodeMs_ = 0;
    if (format_) CFRelease(format_);
    format_ = nullptr;
  }

  static void decodedOne(void *ctx, void *ref, OSStatus status, VTDecodeInfoFlags, CVImageBufferRef img, CMTime, CMTime) {
    auto *self = static_cast<MacView *>(ctx);
    if (status != noErr || !img) return;
    const double elapsed = (CACurrentMediaTime() - self->began_) * 1000, previous = self->decodeMs_;
    self->decodeMs_ = previous ? previous * .9 + elapsed * .1 : elapsed;
    self->size_ = uint64_t(CVPixelBufferGetWidth(img)) << 32 | uint32_t(CVPixelBufferGetHeight(img));
    if (self->pipeline_) self->draw(img);
    if (self->pixels) self->hand(img);
    if (self->decoded) self->decoded(uint32_t(uintptr_t(ref)), (int)CVPixelBufferGetWidth(img), (int)CVPixelBufferGetHeight(img));
  }

  void hand(CVPixelBufferRef px) {
    if (CVPixelBufferLockBaseAddress(px, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess) return;
    Pixels p;
    p.y = (const uint8_t *)CVPixelBufferGetBaseAddressOfPlane(px, 0), p.u = (const uint8_t *)CVPixelBufferGetBaseAddressOfPlane(px, 1), p.v = p.u + 1;
    p.yStride = (int)CVPixelBufferGetBytesPerRowOfPlane(px, 0), p.cStride = (int)CVPixelBufferGetBytesPerRowOfPlane(px, 1), p.cStep = 2;
    p.w = (int)CVPixelBufferGetWidth(px), p.h = (int)CVPixelBufferGetHeight(px);
    CFTypeRef m = CVBufferCopyAttachment(px, kCVImageBufferYCbCrMatrixKey, nullptr);
    p.bt709 = m && CFEqual(m, kCVImageBufferYCbCrMatrix_ITU_R_709_2);
    if (m) CFRelease(m);
    pixels(p);
    CVPixelBufferUnlockBaseAddress(px, kCVPixelBufferLock_ReadOnly);
  }

  void stopFrames() {
    if (auto g = std::atomic_exchange(&frames_, std::shared_ptr<Generated>{})) g->stop();
  }

  void draw(CVPixelBufferRef px) {
    @autoreleasepool {
      const size_t w = CVPixelBufferGetWidth(px), h = CVPixelBufferGetHeight(px);
      CVMetalTextureRef y = nullptr, c = nullptr;
      CVMetalTextureCacheCreateTextureFromImage(nullptr, cache_, px, nullptr, MTLPixelFormatR8Unorm, w, h, 0, &y);
      CVMetalTextureCacheCreateTextureFromImage(nullptr, cache_, px, nullptr, MTLPixelFormatRG8Unorm, w / 2, h / 2, 1, &c);
      if (y && c) {
        if (layer_.drawableSize.width != w || layer_.drawableSize.height != h) layer_.drawableSize = CGSizeMake(w, h);
        if (int hz = rate_) {
          auto g = std::atomic_load(&frames_);
          if (!g) {
            g = std::make_shared<Generated>(layer_, commands_, kShader);
            std::atomic_store(&frames_,g);
          }
          if (rate_ == hz && g->came(pipeline_,CVMetalTextureGetTexture(y),CVMetalTextureGetTexture(c),hz,y,c)) return;
          stopFrames();
          rate_ = 0;
        }
        if (id<CAMetalDrawable> to = [layer_ nextDrawable]) {
          MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
          pass.colorAttachments[0].texture = to.texture;
          pass.colorAttachments[0].loadAction = MTLLoadActionClear;
          pass.colorAttachments[0].storeAction = MTLStoreActionStore;
          id<MTLCommandBuffer> b = [commands_ commandBuffer];
          id<MTLRenderCommandEncoder> e = [b renderCommandEncoderWithDescriptor:pass];
          const simd_float2 fit = {1, 1};
          [e setRenderPipelineState:pipeline_];
          [e setVertexBytes:&fit length:sizeof fit atIndex:0];
          [e setFragmentTexture:CVMetalTextureGetTexture(y) atIndex:0];
          [e setFragmentTexture:CVMetalTextureGetTexture(c) atIndex:1];
          [e drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
          [e endEncoding];
          [b presentDrawable:to];
          CVMetalTextureRef ky = y, kc = c; // until the GPU has read them
          y = c = nullptr;
          [b addCompletedHandler:^(id<MTLCommandBuffer>) { CFRelease(ky); CFRelease(kc); }];
          [b commit];
        }
      }
      if (y) CFRelease(y);
      if (c) CFRelease(c);
    }
  }

  std::atomic<int> rate_{0};
  std::shared_ptr<Generated> frames_;
  std::mutex m_;
  std::atomic<double> began_{0}, decodeMs_{0};
  std::atomic<bool> hardware_{false};
  VTDecompressionSessionRef dec_ = nullptr;
  CMVideoFormatDescriptionRef format_ = nullptr;
  std::vector<uint8_t> sets_;
  id<MTLDevice> device_ = nil;
  id<MTLCommandQueue> commands_ = nil;
  id<MTLRenderPipelineState> pipeline_ = nil;
  CVMetalTextureCacheRef cache_ = nullptr;
  CAMetalLayer *layer_ = nil;
  TDPanel *window_ = nil;
  TDPicture *picture_ = nil;
  id ups_ = nil;
  const Kind kind_;
  std::function<void(const std::string &)> press_;
  At said_;
  bool reported_ = false;
  std::function<void(const At &)> at_;
  Overlay overlay_, strip_; // over the picture, and in the title bar
  TDStrip *buttons_ = nil;
  NSTimer *timer_ = nil;
  Hands hands_;
  int penBits_ = 0;                       // what of it is down, as in a page's buttons
  bool eraser_ = false, penOurs_ = false; // its other end; pressed on the toolbar
  std::function<void(const Place &)> placed_;
  bool fitted_ = false;
  std::atomic<bool> resetFit_{false};
  uint64_t previousSize_ = 0;
  std::atomic<uint64_t> size_{0}; // the picture's
  bool there_ = false;
  TDWindow *delegate_ = nil;
};

std::unique_ptr<View> View::make(bool window, const std::string &title, bool hidden, Kind kind, const Rect4 &at) { return std::make_unique<MacView>(window, title, hidden, kind, at); }

} // namespace td
