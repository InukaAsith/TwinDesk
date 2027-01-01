// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "drawn.h"

namespace td {
struct DrawHand { // what the view tells it; null once the window has gone
  Drawing drawing;
  std::map<std::string, NSImage *> images;
  NSTimer *timer = nil;
  void after() { // the time it waits for
    [timer invalidate], timer = nil;
    const int ms = drawing.wait();
    if (ms < 0) return;
    DrawHand *self = this;
    timer = [NSTimer timerWithTimeInterval:ms / 1000.0 repeats:NO block:^(NSTimer *) { self->timer = nil, self->drawing.tick(), self->after(); }];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
  }
};
} // namespace td

@interface TDDrawView : NSView
@property(assign) td::DrawHand *of;
@end

namespace td {
namespace {

NSFont *font(const DrawPaint::Font &f) {
  const NSFontWeight w = f.weight > 600 ? NSFontWeightBold : f.weight > 500 ? NSFontWeightSemibold : f.weight > 400 ? NSFontWeightMedium : NSFontWeightRegular;
  return f.even ? [NSFont monospacedDigitSystemFontOfSize:f.size weight:w] : [NSFont systemFontOfSize:f.size weight:w];
}
NSColor *colour(ShelfColour c, double seen = 1) { return [NSColor colorWithSRGBRed:c.r green:c.g blue:c.b alpha:c.a * seen]; }

class Paint final : public DrawPaint {
public:
  explicit Paint(std::map<std::string, NSImage *> &images) : images_(images) {}
  void save(const double *m) override {
    [NSGraphicsContext saveGraphicsState];
    if (m) CGContextConcatCTM(NSGraphicsContext.currentContext.CGContext, CGAffineTransformMake(m[0], m[1], m[2], m[3], m[4], m[5]));
  }
  void restore() override { [NSGraphicsContext restoreGraphicsState]; }
  void clip(const ShelfPath &p) override { [path(p) addClip]; }
  void fill(const ShelfPath &p, const Ink &i, double seen) override {
    NSBezierPath *o = path(p);
    if (i.kind == Ink::Plain) return [colour(i.c, seen) setFill], [o fill];
    [NSGraphicsContext saveGraphicsState], [o addClip], shade(i, seen), [NSGraphicsContext restoreGraphicsState];
  }
  void stroke(const ShelfPath &p, const Ink &i, const Pen &w, double seen) override {
    NSBezierPath *o = path(p);
    o.lineWidth = w.width, o.lineJoinStyle = NSLineJoinStyleRound, o.lineCapStyle = w.flat ? NSLineCapStyleButt : NSLineCapStyleRound;
    const CGFloat d[] = {w.on, w.off};
    if (w.on + w.off > 0) [o setLineDash:d count:2 phase:0];
    if (i.kind == Ink::Plain) return [colour(i.c, seen) setStroke], [o stroke];
    const CGContextRef c = NSGraphicsContext.currentContext.CGContext;
    [NSGraphicsContext saveGraphicsState];
    CGContextBeginPath(c);
    for (const auto &s : p.steps) {
      if (s.k == 'M') CGContextMoveToPoint(c, s.p[0], s.p[1]);
      else if (s.k == 'L') CGContextAddLineToPoint(c, s.p[0], s.p[1]);
      else if (s.k == 'C') CGContextAddCurveToPoint(c, s.p[0], s.p[1], s.p[2], s.p[3], s.p[4], s.p[5]);
      else CGContextClosePath(c);
    }
    CGContextSetLineWidth(c, w.width), CGContextSetLineJoin(c, kCGLineJoinRound), CGContextSetLineCap(c, w.flat ? kCGLineCapButt : kCGLineCapRound);
    if (w.on + w.off > 0) CGContextSetLineDash(c, 0, d, 2);
    CGContextReplacePathWithStrokedPath(c), CGContextClip(c), shade(i, seen);
    [NSGraphicsContext restoreGraphicsState];
  }
  void text(const ShelfBox &b, const std::string &s, const Font &f, ShelfColour c, Align a) override {
    NSMutableParagraphStyle *p = [NSMutableParagraphStyle new];
    p.alignment = a == Middle ? NSTextAlignmentCenter : a == Right ? NSTextAlignmentRight : NSTextAlignmentLeft;
    p.lineBreakMode = NSLineBreakByTruncatingTail;
    NSDictionary *how = @{NSFontAttributeName : font(f), NSParagraphStyleAttributeName : p, NSForegroundColorAttributeName : colour(c)};
    const double h = [ns(s) sizeWithAttributes:how].height;
    [ns(s) drawWithRect:NSMakeRect(b.x, b.y + (b.h - h) / 2, b.w, h) options:NSStringDrawingUsesLineFragmentOrigin | NSStringDrawingTruncatesLastVisibleLine attributes:how context:nil];
  }
  void image(const std::string &name, const std::string &bytes, const ShelfBox &b, double seen) override {
    __strong NSImage *&i = images_[name];
    if (!i) i = [[NSImage alloc] initWithData:[NSData dataWithBytes:bytes.data() length:bytes.size()]];
    [NSGraphicsContext currentContext].imageInterpolation = NSImageInterpolationHigh;
    [i drawInRect:NSMakeRect(b.x, b.y, b.w, b.h) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:seen respectFlipped:YES hints:nil];
  }
  void forget(const std::string &name) override { images_.erase(name); }
  double dense() const override {
    const CGSize s = CGContextConvertSizeToDeviceSpace(NSGraphicsContext.currentContext.CGContext, CGSizeMake(1, 0));
    return std::hypot(s.width, s.height);
  }
  lens::Pixels pixels(const std::string &bytes) override {
    lens::Pixels o;
    NSBitmapImageRep *i = [NSBitmapImageRep imageRepWithData:[NSData dataWithBytes:bytes.data() length:bytes.size()]];
    if (!i.CGImage) return o;
    const int w = int(CGImageGetWidth(i.CGImage)), h = int(CGImageGetHeight(i.CGImage));
    std::vector<uint8_t> px(size_t(w) * size_t(h) * 4);
    const CGColorSpaceRef s = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    const CGContextRef c = CGBitmapContextCreate(px.data(), size_t(w), size_t(h), 8, size_t(w) * 4, s, uint32_t(kCGImageAlphaNoneSkipFirst) | uint32_t(kCGBitmapByteOrder32Little));
    if (c) CGContextDrawImage(c, CGRectMake(0, 0, w, h), i.CGImage), CGContextRelease(c), o = {w, h, std::move(px)};
    return CGColorSpaceRelease(s), o;
  }
  void pixels(const lens::Pixels &p, const ShelfBox &b) override {
    const CFDataRef d = CFDataCreate(nullptr, p.px.data(), CFIndex(p.px.size()));
    const CGDataProviderRef from = CGDataProviderCreateWithCFData(d);
    const CGColorSpaceRef s = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    const CGImageRef i = CGImageCreate(size_t(p.w), size_t(p.h), 8, 32, size_t(p.w) * 4, s, uint32_t(kCGImageAlphaNoneSkipFirst) | uint32_t(kCGBitmapByteOrder32Little), from, nullptr, true, kCGRenderingIntentDefault);
    const CGContextRef c = NSGraphicsContext.currentContext.CGContext;
    if (i) { // the view counts from the top, a picture from the bottom
      CGContextSaveGState(c), CGContextTranslateCTM(c, b.x, b.y + b.h), CGContextScaleCTM(c, 1, -1);
      CGContextDrawImage(c, CGRectMake(0, 0, b.w, b.h), i), CGContextRestoreGState(c), CGImageRelease(i);
    }
    CGColorSpaceRelease(s), CGDataProviderRelease(from), CFRelease(d);
  }

private:
  static NSBezierPath *path(const ShelfPath &p) {
    NSBezierPath *o = [NSBezierPath bezierPath];
    NSPoint from = NSZeroPoint; // after a Z without an M it goes on where that began
    for (const auto &s : p.steps) {
      if (s.k == 'M') from = NSMakePoint(s.p[0], s.p[1]), [o moveToPoint:from];
      else if (o.empty) [o moveToPoint:from];
      if (s.k == 'L') [o lineToPoint:NSMakePoint(s.p[0], s.p[1])];
      else if (s.k == 'C') [o curveToPoint:NSMakePoint(s.p[4], s.p[5]) controlPoint1:NSMakePoint(s.p[0], s.p[1]) controlPoint2:NSMakePoint(s.p[2], s.p[3])];
      else if (s.k == 'Z') [o closePath];
    }
    return o;
  }
  static void shade(const Ink &i, double seen) { // over all that's clipped
    NSMutableArray *l = [NSMutableArray array];
    std::vector<CGFloat> at;
    for (const auto &[a, c] : i.stops) [l addObject:colour(c, seen)], at.push_back(a);
    NSGradient *g = [[NSGradient alloc] initWithColors:l atLocations:at.data() colorSpace:NSColorSpace.sRGBColorSpace];
    const NSGradientDrawingOptions all = NSGradientDrawsBeforeStartingLocation | NSGradientDrawsAfterEndingLocation;
    const NSPoint p = NSMakePoint(i.p[0], i.p[1]);
    if (i.kind == Ink::Line) [g drawFromPoint:p toPoint:NSMakePoint(i.p[2], i.p[3]) options:all];
    else [g drawFromCenter:p radius:0 toCenter:p radius:i.p[2] options:all];
  }
  std::map<std::string, NSImage *> &images_;
};

} // namespace
} // namespace td

@implementation TDDrawView
- (BOOL)isFlipped { return YES; }
- (BOOL)isOpaque { return NO; }
- (BOOL)acceptsFirstMouse:(NSEvent *)e { return YES; }
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (void)drawRect:(NSRect)dirty {
  if (!self.of) return;
  {
    td::Paint p(self.of->images);
    self.of->drawing.paint(p);
  }
  self.of->after();
}
- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  for (NSTrackingArea *a in [self.trackingAreas copy]) if (a.owner == self) [self removeTrackingArea:a];
  [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect options:NSTrackingMouseMoved | NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect owner:self userInfo:nil]];
}
- (void)moved:(NSEvent *)e held:(BOOL)held {
  if (!self.of) return;
  const NSPoint p = [self convertPoint:e.locationInWindow fromView:nil];
  self.of->drawing.move(p.x, p.y, held), self.of->after();
}
- (void)press:(NSEvent *)e down:(BOOL)down which:(int)which {
  if (!self.of) return;
  const NSPoint p = [self convertPoint:e.locationInWindow fromView:nil];
  self.of->drawing.button(down, which, p.x, p.y, down ? int(e.clickCount) : 1), self.of->after();
}
- (void)mouseEntered:(NSEvent *)e { [self moved:e held:NO]; }
- (void)mouseMoved:(NSEvent *)e { [self moved:e held:NO]; }
- (void)mouseDragged:(NSEvent *)e { [self moved:e held:YES]; }
- (void)rightMouseDragged:(NSEvent *)e { [self moved:e held:YES]; }
- (void)otherMouseDragged:(NSEvent *)e { [self moved:e held:YES]; }
- (void)mouseExited:(NSEvent *)e { if (self.of) self.of->drawing.leave(), self.of->after(); }
- (void)mouseDown:(NSEvent *)e { [self press:e down:YES which:e.modifierFlags & NSEventModifierFlagControl ? 2 : 0]; }
- (void)mouseUp:(NSEvent *)e { [self press:e down:NO which:e.modifierFlags & NSEventModifierFlagControl ? 2 : 0]; }
- (void)rightMouseDown:(NSEvent *)e { [self press:e down:YES which:2]; }
- (void)rightMouseUp:(NSEvent *)e { [self press:e down:NO which:2]; }
- (void)otherMouseDown:(NSEvent *)e { if (e.buttonNumber == 2) [self press:e down:YES which:1]; }
- (void)otherMouseUp:(NSEvent *)e { if (e.buttonNumber == 2) [self press:e down:NO which:1]; }
- (void)scrollWheel:(NSEvent *)e {
  if (!self.of) return;
  const NSPoint p = [self convertPoint:e.locationInWindow fromView:nil];
  const double k = e.hasPreciseScrollingDeltas ? 1 : 40;
  self.of->drawing.wheel(p.x, p.y, -e.scrollingDeltaX * k, -e.scrollingDeltaY * k);
}

// Files over it.
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)d { return [self draggingUpdated:d]; }
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)d {
  if (!self.of) return NSDragOperationNone;
  const NSPoint p = [self convertPoint:d.draggingLocation fromView:nil];
  self.of->drawing.over(p.x, p.y);
  return d.draggingSourceOperationMask & NSDragOperationCopy ? NSDragOperationCopy : d.draggingSourceOperationMask & NSDragOperationGeneric;
}
- (void)draggingExited:(id<NSDraggingInfo>)d { if (self.of) self.of->drawing.away(); }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)d {
  if (!self.of) return NO;
  td::Json l = td::Json::List{};
  for (NSURL *u in [d.draggingPasteboard readObjectsForClasses:@[ NSURL.class ] options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}]) l.push(td::str(u.path));
  return self.of->drawing.drop(std::move(l)), YES;
}
@end

namespace td {

struct Drawn::Data {
  DrawHand hand;
  TDDrawView *view = nil;
};

Drawn::Drawn(NSView *in, std::function<void(Json)> say) : d_(new Data) {
  TDDrawView *v = d_->view = [[TDDrawView alloc] initWithFrame:in.bounds];
  v.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  v.of = &d_->hand;
  d_->hand.drawing.redraw = [v] { v.needsDisplay = YES; };
  d_->hand.drawing.say = std::move(say);
  d_->hand.drawing.wide = [](const std::string &s, const DrawPaint::Font &f) { return double([ns(s) sizeWithAttributes:@{NSFontAttributeName : font(f)}].width); };
  [v registerForDraggedTypes:@[ NSPasteboardTypeFileURL ]];
  [in addSubview:v];
}
Drawn::~Drawn() {
  d_->view.of = nullptr;
  [d_->hand.timer invalidate], d_->hand.timer = nil;
  [d_->view unregisterDraggedTypes], [d_->view removeFromSuperview];
}

void Drawn::on(const std::string &op, const Json &m) {
  if (op == "win.draw") d_->hand.drawing.set(m["list"]);
  else if (op == "win.image") d_->hand.drawing.image(m["name"].s(), m["data"]);
  else if (op == "win.measure") d_->hand.drawing.measure(m["n"], m["list"]);
}
void Drawn::seen(bool on) { d_->hand.drawing.seen(on), d_->hand.after(); }

} // namespace td
