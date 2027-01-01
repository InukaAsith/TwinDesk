// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf's window (../shelf.h) on the Mac: AppKit's window and drags, drawn by its view.
#include "../shelf.h"
#include "shelfwindow.h"

namespace td {
struct ShelfHand { // what the view tells it; null once the window has gone
  Shelf shelf{true};
  std::function<void(const char *what)> say;
  NSEvent *pressed = nil;
  void after(); // the time it waits for
  NSTimer *timer = nil;
};
} // namespace td

@interface TDShelfView : NSView <NSDraggingSource, NSWindowDelegate>
@property(assign) td::ShelfHand *of;
@end

@interface TDShelfWindow : NSWindow
@end
@implementation TDShelfWindow
- (BOOL)canBecomeKeyWindow { return YES; }
@end

namespace td {
namespace {

NSRect rect(const ShelfBox &b) { return NSMakeRect(b.x, b.y, b.w, b.h); }
NSColor *colour(ShelfColour c) { return [NSColor colorWithSRGBRed:c.r green:c.g blue:c.b alpha:c.a]; }

class Paint final : public ShelfPaint {
public:
  void fill(const ShelfBox &b, double r, ShelfColour c) override { [colour(c) setFill], [round(b, r) fill]; }
  void stroke(const ShelfBox &b, double r, double w, ShelfColour c, bool dashed) override {
    NSBezierPath *p = round(b.in(w / 2), std::max(0.0, r - w / 2));
    const CGFloat d[] = {w * 3, w * 3};
    if (dashed) [p setLineDash:d count:2 phase:0];
    p.lineWidth = w, [colour(c) setStroke], [p stroke];
  }
  void text(const ShelfBox &b, const std::string &s, double size, int weight, ShelfColour c, Align a, bool wrap, double line) override {
    NSMutableDictionary *how = [style(size, weight, a, wrap, line) mutableCopy];
    how[NSForegroundColorAttributeName] = colour(c);
    if (wrap) { // its lines in the middle of theirs
      NSFont *f = how[NSFontAttributeName];
      how[NSBaselineOffsetAttributeName] = @((line - (f.ascender - f.descender)) / 2);
      return [ns(s) drawWithRect:rect(b) options:NSStringDrawingUsesLineFragmentOrigin attributes:how context:nil];
    }
    const double h = [ns(s) sizeWithAttributes:how].height;
    [ns(s) drawWithRect:NSMakeRect(b.x, b.y + (b.h - h) / 2, b.w, h) options:NSStringDrawingUsesLineFragmentOrigin | NSStringDrawingTruncatesLastVisibleLine attributes:how context:nil];
  }
  void path(const ShelfPath &p, const ShelfBox &b, ShelfColour c) override {
    NSBezierPath *o = [NSBezierPath bezierPath];
    for (const auto &s : p.steps) {
      if (s.k == 'M') [o moveToPoint:NSMakePoint(s.p[0], s.p[1])];
      else if (s.k == 'L') [o lineToPoint:NSMakePoint(s.p[0], s.p[1])];
      else if (s.k == 'C') [o curveToPoint:NSMakePoint(s.p[4], s.p[5]) controlPoint1:NSMakePoint(s.p[0], s.p[1]) controlPoint2:NSMakePoint(s.p[2], s.p[3])];
      else [o closePath];
    }
    NSAffineTransform *t = [NSAffineTransform transform];
    [t translateXBy:b.x yBy:b.y], [t scaleXBy:b.w / 24 yBy:b.h / 24];
    [o transformUsingAffineTransform:t], [colour(c) setFill], [o fill];
  }
  void clip(const ShelfBox &b, double r) override { [NSGraphicsContext saveGraphicsState], [round(b, r) addClip]; }
  void unclip() override { [NSGraphicsContext restoreGraphicsState]; }
  double width(const std::string &s, double size, int weight) override { return [ns(s) sizeWithAttributes:style(size, weight, Left, false, 0)].width; }
  int lines(const std::string &s, double size, int weight, double w) override {
    const double h = [ns(s) boundingRectWithSize:NSMakeSize(w, 1e4) options:NSStringDrawingUsesLineFragmentOrigin attributes:style(size, weight, Left, true, 100) context:nil].size.height;
    return std::max(1, int(std::lround(h / 100)));
  }

private:
  static NSBezierPath *round(const ShelfBox &b, double r) {
    r = std::max(0.0, std::min({r, b.w / 2, b.h / 2}));
    return [NSBezierPath bezierPathWithRoundedRect:rect(b) xRadius:r yRadius:r];
  }
  static NSDictionary *style(double size, int weight, Align a, bool wrap, double line) {
    NSMutableParagraphStyle *p = [NSMutableParagraphStyle new];
    p.alignment = a == Middle ? NSTextAlignmentCenter : NSTextAlignmentLeft;
    p.lineBreakMode = wrap ? NSLineBreakByWordWrapping : NSLineBreakByTruncatingTail;
    if (wrap) p.minimumLineHeight = p.maximumLineHeight = line;
    return @{NSFontAttributeName : [NSFont systemFontOfSize:size weight:weight > 600 ? NSFontWeightBold : weight > 550 ? NSFontWeightSemibold : weight > 400 ? NSFontWeightMedium : NSFontWeightRegular], NSParagraphStyleAttributeName : p};
  }
};

} // namespace

void ShelfHand::after() {
  [timer invalidate], timer = nil;
  const int ms = shelf.wait();
  if (ms < 0) return;
  ShelfHand *self = this;
  timer = [NSTimer timerWithTimeInterval:ms / 1000.0 repeats:NO block:^(NSTimer *) { self->timer = nil, self->shelf.tick(), self->after(); }];
  [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes]; // also while something is dragged
}
} // namespace td

@implementation TDShelfView
- (BOOL)isFlipped { return YES; }
- (BOOL)isOpaque { return YES; }
- (BOOL)acceptsFirstResponder { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)e { return YES; }
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (void)drawRect:(NSRect)dirty {
  if (!self.of) return;
  td::Paint p;
  self.of->shelf.draw(p, NSWidth(self.bounds), NSHeight(self.bounds));
}
- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  for (NSTrackingArea *a in [self.trackingAreas copy]) if (a.owner == self) [self removeTrackingArea:a];
  [self addTrackingArea:[[NSTrackingArea alloc] initWithRect:NSZeroRect options:NSTrackingMouseMoved | NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect owner:self userInfo:nil]];
}
- (NSPoint)at:(NSEvent *)e { return [self convertPoint:e.locationInWindow fromView:nil]; }
- (void)hand:(NSPoint)p {
  switch (self.of->shelf.hand(p.x, p.y)) {
  case td::Shelf::Finger: [NSCursor.pointingHandCursor set]; break;
  case td::Shelf::Grab: [NSCursor.openHandCursor set]; break;
  case td::Shelf::Grabbing: [NSCursor.closedHandCursor set]; break;
  default: [NSCursor.arrowCursor set];
  }
}
- (void)mouseDown:(NSEvent *)e {
  if (!self.of) return;
  if (e.modifierFlags & NSEventModifierFlagControl) return [self rightMouseDown:e];
  const NSPoint p = [self at:e];
  self.of->pressed = e;
  if (self.of->shelf.down(p.x, p.y, e.clickCount == 2 ? 2 : 1) == td::Shelf::Move) return [self.window performWindowDragWithEvent:e];
  [self hand:p], self.of->after();
}
- (void)mouseDragged:(NSEvent *)e {
  if (!self.of) return;
  const NSPoint p = [self at:e];
  self.of->pressed = e, self.of->shelf.move(p.x, p.y, true), self.of->after();
}
- (void)mouseUp:(NSEvent *)e {
  if (!self.of) return;
  const NSPoint p = [self at:e];
  self.of->shelf.up(p.x, p.y), [self hand:p];
}
- (void)mouseMoved:(NSEvent *)e {
  if (!self.of) return;
  const NSPoint p = [self at:e];
  self.of->shelf.move(p.x, p.y, false), [self hand:p];
  NSString *tip = td::ns(self.of->shelf.tip(p.x, p.y));
  if (![tip isEqualToString:self.toolTip ?: @""]) self.toolTip = tip.length ? tip : nil;
}
- (void)mouseExited:(NSEvent *)e { if (self.of) self.of->shelf.left(); }
- (void)rightMouseDown:(NSEvent *)e {
  const NSPoint p = [self at:e];
  if (self.of) self.of->shelf.right(p.x, p.y);
}
- (void)scrollWheel:(NSEvent *)e { if (self.of) self.of->shelf.wheel(-e.scrollingDeltaY * (e.hasPreciseScrollingDeltas ? 1 : 40)); }
- (BOOL)performKeyEquivalent:(NSEvent *)e {
  if (!self.of || self.window.firstResponder != self || (e.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask & ~NSEventModifierFlagCapsLock) != NSEventModifierFlagCommand) return [super performKeyEquivalent:e];
  NSString *c = e.charactersIgnoringModifiers.lowercaseString;
  if ([c isEqualToString:@"v"]) return self.of->shelf.key(td::Shelf::Paste);
  if ([c isEqualToString:@"w"]) return [self.window performClose:nil], YES;
  return [super performKeyEquivalent:e];
}
- (void)keyDown:(NSEvent *)e {
  using K = td::Shelf;
  static const std::map<int, K::Key> keys{{48, K::Tab}, {36, K::Enter}, {76, K::Enter}, {49, K::Space}, {51, K::Delete}, {117, K::Delete}, {53, K::Escape}, {126, K::UpKey}, {125, K::DownKey}, {116, K::PageUp}, {121, K::PageDown}, {115, K::Home}, {119, K::End}};
  const auto k = keys.find(e.keyCode);
  if (!self.of || k == keys.end() || (e.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl)) || !self.of->shelf.key(k->second == K::Tab && (e.modifierFlags & NSEventModifierFlagShift) ? K::BackTab : k->second)) return [super keyDown:e];
  self.of->after();
}

// files over it, from here or elsewhere
- (NSArray<NSURL *> *)files:(id<NSDraggingInfo>)d { return [d.draggingPasteboard readObjectsForClasses:@[ NSURL.class ] options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}]; }
- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)d { return [self draggingUpdated:d]; }
- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)d {
  if (!self.of) return NSDragOperationNone;
  const NSPoint p = [self convertPoint:d.draggingLocation fromView:nil], s = [self.window convertPointToScreen:d.draggingLocation];
  self.of->shelf.dragOver(p.x, p.y, s.x, s.y), self.of->after();
  const NSDragOperation can = d.draggingSourceOperationMask;
  return can & NSDragOperationCopy ? NSDragOperationCopy : can & NSDragOperationGeneric ? NSDragOperationGeneric : can & NSDragOperationLink ? NSDragOperationLink : can & NSDragOperationMove;
}
- (void)draggingExited:(id<NSDraggingInfo>)d { if (self.of) self.of->shelf.dragLeave(), self.of->after(); }
- (BOOL)performDragOperation:(id<NSDraggingInfo>)d {
  if (!self.of) return NO;
  const NSPoint p = [self convertPoint:d.draggingLocation fromView:nil];
  td::Json l = td::Json::List{};
  for (NSURL *u in [self files:d]) if (u.path.length) l.push(td::str(u.filePathURL.path ?: u.path));
  return self.of->shelf.drop(p.x, p.y, l), self.of->after(), YES;
}
// files dragged from it
- (NSDragOperation)draggingSession:(NSDraggingSession *)s sourceOperationMaskForDraggingContext:(NSDraggingContext)c { return NSDragOperationEvery; }
- (void)draggingSession:(NSDraggingSession *)s endedAtPoint:(NSPoint)p operation:(NSDragOperation)o { if (self.of) self.of->shelf.dragEnded(), self.of->after(); }

- (void)windowDidBecomeKey:(NSNotification *)n { td::insetButtons(self.window); } // the system puts them back
- (void)windowDidResignKey:(NSNotification *)n { td::insetButtons(self.window); }
- (BOOL)windowShouldClose:(NSWindow *)w { return self.of ? (self.of->say("close"), NO) : YES; }
@end

namespace td {

struct ShelfWindow::Data {
  ShelfHand hand;
  NSWindow *win = nil;
  TDShelfView *view = nil;
  bool focus = true, shown = false;
  void front(bool take) const {
    if (take) [NSApp activateIgnoringOtherApps:YES], [win makeKeyAndOrderFront:nil];
    else [win orderFrontRegardless];
    insetButtons(win);
  }
  void themed(bool dark) const { win.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua]; } // its buttons
};

ShelfWindow::ShelfWindow(Shell &s, const Json &m) : d_(new Data) {
  Data &d = *d_;
  const int id = m["id"].i();
  const Json &b = m["bounds"];
  const double w = b["width"].num(280), h = b["height"].num(360);
  d.focus = m["focus"].yes();
  d.win = [[TDShelfWindow alloc] initWithContentRect:NSMakeRect(0, 0, w, h) styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskFullSizeContentView backing:NSBackingStoreBuffered defer:NO];
  d.win.releasedWhenClosed = NO;
  d.win.title = td::ns(m["title"].s()), d.win.titleVisibility = NSWindowTitleHidden, d.win.titlebarAppearsTransparent = YES;
  [d.win standardWindowButton:NSWindowZoomButton].enabled = NO, [d.win standardWindowButton:NSWindowMiniaturizeButton].enabled = NO;
  d.win.level = NSFloatingWindowLevel; // over a full-screen app too, on every desktop
  d.win.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorFullScreenAuxiliary;
  d.view = [[TDShelfView alloc] initWithFrame:NSMakeRect(0, 0, w, h)];
  d.view.of = &d.hand;
  d.win.contentView = d.view, d.win.delegate = d.view, d.win.initialFirstResponder = d.view;
  [d.win makeFirstResponder:d.view];
  [d.view registerForDraggedTypes:@[ NSPasteboardTypeFileURL ]];
  [d.win setFrame:frame(b["x"].num(), b["y"].num(), w, h) display:NO];
  d.themed(m["dark"].yes());
  Shell *shell = &s;
  d.hand.shelf.say = [shell, id](Json x) { if (shell->engine) x.set("e", "shelf"), x.set("id", id), shell->event(std::move(x)); };
  d.hand.say = [&d](const char *what) { d.hand.shelf.say(Json{{"do", what}}); };
  d.hand.shelf.redraw = [&d] { d.view.needsDisplay = YES; };
  d.hand.shelf.calm = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
}

ShelfWindow::~ShelfWindow() {
  Data &d = *d_;
  d.view.of = nullptr;
  [d.hand.timer invalidate], d.hand.timer = nil;
  if (d.win.attachedSheet) [d.win endSheet:d.win.attachedSheet returnCode:NSModalResponseCancel];
  d.win.delegate = nil;
  [d.view unregisterDraggedTypes], [d.win orderOut:nil], [d.win close];
}

NSWindow *ShelfWindow::ns() const { return d_->win; }

void ShelfWindow::on(const std::string &op, const Json &m) {
  Data &d = *d_;
  if (op == "shelf.state") {
    d.hand.shelf.state(m["state"]), d.themed(m["state"]["dark"].yes()), d.hand.after();
    if (!std::exchange(d.shown, true)) d.front(d.focus); // the first: it has something to show
  } else if (op == "shelf.show") {
    d.focus = true;
    if (d.shown) d.front(true);
  } else if (op == "shelf.drag") {
    NSMutableArray *l = [NSMutableArray array];
    if (d.hand.pressed && (NSEvent.pressedMouseButtons & 1)) {
      NSImage *icon = picture(m["icon"].s());
      if (icon) icon.size = NSMakeSize(48, 48);
      const NSSize size = icon ? icon.size : NSMakeSize(32, 32);
      const NSPoint at = [d.view convertPoint:d.win.mouseLocationOutsideOfEventStream fromView:nil];
      for (const Json &f : m["files"].list()) {
        NSString *path = td::ns(f.s());
        NSDraggingItem *i = [[NSDraggingItem alloc] initWithPasteboardWriter:[NSURL fileURLWithPath:path]];
        [i setDraggingFrame:NSMakeRect(at.x - size.width / 2, at.y - size.height / 2, size.width, size.height) contents:icon ?: [NSWorkspace.sharedWorkspace iconForFile:path]];
        [l addObject:i];
      }
    }
    if (l.count) [d.view beginDraggingSessionWithItems:l event:d.hand.pressed source:d.view];
    else d.hand.shelf.dragEnded(), d.hand.after();
  }
}

} // namespace td
