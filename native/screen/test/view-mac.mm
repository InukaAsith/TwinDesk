// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../mac/view.mm"
#include "../../engine/screenlook.h"
#include "../screen.h"
#include <cassert>
#include <cmath>

@interface TestDrag : NSObject
@property(nonatomic,strong) NSPasteboard *draggingPasteboard;
@property(nonatomic) NSPoint draggingLocation;
@end
@implementation TestDrag
@end
using namespace td;
static void shot(int k, bool dark, bool live) {
  NSApp.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  auto font = Fonts::make();
  auto ink = font->text("Keep on top", 12*k, 1.5, false, 0, true);
  assert(ink.h == 18*k && *std::max_element(ink.a.begin(), ink.a.end()) > 100);
  assert(font->text("Keep on top", 12*k, 1.5, false, 30*k, true).w <= 30*k);
  assert(font->text("Keep on top", 12*k, 1.5, false, 30*k, false).h > ink.h);
  Overlay o;
  ScreenLook state;
  state.mac();
  state.opened("", Json());
  if (live) {
    state.remote(Json{{"on",true},{"remote",true},{"mode","extend"},{"modes",Json::List{"extend","mirror"}}});
    state.picture();
  }
  auto look = state.over([](const std::string &word, const Json &) { return word; }, {}, {});
  const auto &buttons = look["bar"]["buttons"];
  assert(buttons.at(live ? 0 : 1)["id"].is(live ? "extend" : "fg") && !buttons.at(live ? 2 : 0));
  if (live) assert(buttons.at(0)["on"].yes() && buttons.at(1)["id"].is("mirror") && !buttons.at(1)["off"].yes());
  o.state(true, false, true); // the toolbar over the picture is full screen's
  o.size(800*k, 450*k, k);
  o.set(look);
  assert(o.draw(0).size() == (live ? 0u : 1u));
  o.move(400*k, 0, false, 100);
  CALayer *root = [CALayer layer];
  root.frame = CGRectMake(0,0,800,450);
  root.backgroundColor = CGColorGetConstantColor(kCGColorBlack);
  sheets(root, o.draw(300), k);
  assert(root.sublayers.count == (live ? 1u : 2u));
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  CGContextRef c = CGBitmapContextCreate(nullptr,800*k,450*k,8,0,space,kCGImageAlphaPremultipliedLast);
  CGContextScaleCTM(c,k,k);
  [root renderInContext:c];
  CGImageRef img = CGBitmapContextCreateImage(c);
  NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:img];
  NSString *path = [NSString stringWithFormat:@"shots/native-%@-%dx-%@.png", live ? @"live" : @"waiting", k, dark ? @"dark" : @"light"];
  assert([[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:path atomically:YES]);
  CGImageRelease(img);
  CGContextRelease(c);
  CGColorSpaceRelease(space);
  if (live) {
    std::string sent;
    o.pressed = [&](const std::string &id) { sent += id + " "; };
    const auto &bar = o.draw(300).back();
    double x = bar.x + (24 + 4)*k; // outside shadow, inside padding
    for (const char *label : {"Extend", "Mirror"}) {
      int width = font->text(label,12*k,1.5,false,0,true).w + 40*k; // its icon too
      assert(o.button(0,true,x+width/2,24*k));
      assert(o.button(0,false,x+width/2,24*k));
      x += width + 4*k;
    }
    assert(sent == "extend mirror ");
  }
  assert(o.due(2101) && o.draw(2400).size() == (live ? 0u : 1u));
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    for (int k : {1,2}) for (bool dark : {false,true}) for (bool live : {false,true}) shot(k,dark,live);
    auto view = View::make(true, "Test viewer", true);
    NSWindow *window = nil;
    for (NSWindow *w in NSApp.windows) if ([w.title isEqual:@"Test viewer"]) window = w;
    assert(window);
    View::At last;
    int reports = 0;
    view->onAt([&](const View::At &a) { last = a; reports++; });
    assert(reports == 1 && !last.full && last.now == last.normal);
    NSRect area = NSScreen.screens.firstObject.visibleFrame;
    assert(last.now.w == std::round(area.size.width * .8));
    [window setFrame:NSMakeRect(30,70,500,350) display:YES];
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.1]];
    assert(reports > 1 && last.now.w == 500 && last.now.h == 350 && last.now.x == 30);
    view->cell(0,0,1,2);
    NSView *strip = window.titlebarAccessoryViewControllers.firstObject.view; // the toolbar
    assert(strip);
    assert(window.frame.size.width == std::floor(area.size.width / 2));
    assert(window.frame.origin.x == area.origin.x + std::floor(area.size.width / 2));
    NSView *picture = window.contentView;
    Json look;
    std::string pressed;
    view->onPress([&](const std::string &id) { pressed += id; });
    auto click = [&](NSString *button) {
      NSString *json = [NSString stringWithFormat:@"{\"bar\":{\"side\":\"top\",\"buttons\":[{\"id\":\"%@\",\"text\":\"Test\"}]}}",button];
      assert(Json::parse(json.UTF8String,look));
      view->over(look);
      NSPoint p = [strip convertPoint:NSMakePoint(20,NSMidY(strip.bounds)) toView:nil];
      for (auto type : {NSEventTypeMouseMoved,NSEventTypeLeftMouseDown,NSEventTypeLeftMouseUp}) {
        NSEvent *e = [NSEvent mouseEventWithType:type location:p modifierFlags:0 timestamp:1 windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
        if (type == NSEventTypeMouseMoved) [strip mouseMoved:e];
        else if (type == NSEventTypeLeftMouseDown) [strip mouseDown:e];
        else [strip mouseUp:e];
      }
    };
    click(@"mirror");
    click(@"pin");
    assert(window.level == NSFloatingWindowLevel && pressed == "mirror");
    click(@"pin");
    assert(window.level == NSNormalWindowLevel && pressed == "mirror");
    bool dropped = false;
    view->onDrop([&](const auto &paths, double x, double y) {
      assert(paths.size() == 2 && paths[0] == "/tmp/a b" && paths[1] == "/tmp/é" && x == -1 && y == -1);
      dropped = true;
    });
    TestDrag *drag = [TestDrag new];
    drag.draggingPasteboard = [NSPasteboard pasteboardWithUniqueName];
    [drag.draggingPasteboard writeObjects:@[[NSURL fileURLWithPath:@"/tmp/a b"], [NSURL fileURLWithPath:@"/tmp/é"]]];
    assert([picture performDragOperation:(id<NSDraggingInfo>)drag] && dropped);
    [drag.draggingPasteboard releaseGlobally];
    // A single black 128 x 128 Annex B key frame.
    NSData *data = [[NSData alloc] initWithBase64EncodedString:@"AAAAAWdkAAussgQI2AiAAAADAIAAABlHihUkAAAAAWjrw8siwAAAAWWIhASv/vet34FNwys1a7pXOLTLq5Q0Ph5D6WIhMZ8tv89BXtGgAKyBAAABZQQiIQEr//73rd+BTcMrNWu6Vzi0y6uUND4eQ+liITGfLb/PQV7RoACsgQ==" options:0];
    std::vector<uint8_t> frame{1,1,128,0,128,0,0,0};
    auto bytes = static_cast<const uint8_t *>(data.bytes);
    frame.insert(frame.end(),bytes,bytes+data.length);
    auto decoder = View::make(false,"");
    assert(decoder->how().ms == 0 && decoder->frame(frame.data(),frame.size(),1));
    assert(std::string(decoder->how().decoder) == "VideoToolbox" && decoder->how().ms > 0);
    assert(view->frame(frame.data(),frame.size(),2));
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.1]];
    assert(picture.bounds.size.width == 128 && picture.bounds.size.height == 128);
    { // A pen: what it says is a page's (shared/viewer-pen.js).
      std::vector<Hand> said;
      std::mutex m;
      view->onHand([&](const Hand &h) { std::lock_guard<std::mutex> l(m); if (h.pen) said.push_back(h); });
      view->input(true);
      const double top = NSScreen.screens.firstObject.frame.size.height;
      const auto pen = [&](CGEventType type, double x, double y, double pressure) {
        NSPoint p = [window convertPointToScreen:[picture convertPoint:NSMakePoint(x, y) toView:nil]];
        CGEventRef e = CGEventCreateMouseEvent(nullptr, type, CGPointMake(p.x, top - p.y), type == kCGEventRightMouseDown || type == kCGEventRightMouseUp ? kCGMouseButtonRight : kCGMouseButtonLeft);
        CGEventSetIntegerValueField(e, kCGMouseEventSubtype, kCGEventMouseSubtypeTabletPoint);
        CGEventSetDoubleValueField(e, kCGMouseEventPressure, pressure);
        CGEventSetDoubleValueField(e, kCGTabletEventPointPressure, pressure);
        CGEventSetDoubleValueField(e, kCGTabletEventTiltX, 30 / 90.0);
        CGEventSetDoubleValueField(e, kCGTabletEventTiltY, -20 / 90.0);
        CGEventSetDoubleValueField(e, kCGTabletEventRotation, 40);
        NSEvent *n = [NSEvent eventWithCGEvent:e];
        CFRelease(e);
        assert(n.subtype == NSEventSubtypeTabletPoint);
        switch (type) {
          case kCGEventMouseMoved: return [picture mouseMoved:n];
          case kCGEventLeftMouseDown: return [picture mouseDown:n];
          case kCGEventLeftMouseDragged: return [picture mouseDragged:n];
          case kCGEventLeftMouseUp: return [picture mouseUp:n];
          case kCGEventRightMouseDown: return [picture rightMouseDown:n];
          default: return [picture rightMouseUp:n];
        }
      };
      const auto near = [&](bool eraser, bool in) {
        CGEventRef e = CGEventCreate(nullptr);
        CGEventSetType(e, kCGEventTabletProximity);
        CGEventSetIntegerValueField(e, kCGTabletProximityEventPointerType, eraser ? NSPointingDeviceTypeEraser : NSPointingDeviceTypePen);
        CGEventSetIntegerValueField(e, kCGTabletProximityEventEnterProximity, in);
        [picture tabletProximity:[NSEvent eventWithCGEvent:e]];
        CFRelease(e);
      };
      const auto settle = [] { [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.1]]; };
      near(false, true);
      pen(kCGEventMouseMoved, 32, 96, 0);
      pen(kCGEventLeftMouseDown, 32, 96, .5);
      pen(kCGEventLeftMouseDragged, 64, 96, .25);
      settle();
      pen(kCGEventLeftMouseUp, 64, 112, 0);
      pen(kCGEventRightMouseDown, 64, 112, 0);
      pen(kCGEventRightMouseUp, 64, 112, 0);
      near(false, false);
      near(true, true);
      pen(kCGEventLeftMouseDown, 96, 96, 1);
      near(true, false); // it left with the eraser down: nothing stays held there
      settle();
      view->input(false), view->onHand(nullptr);
      std::lock_guard<std::mutex> l(m);
      std::string all;
      for (const Hand &h : said) {
        char t[200];
        snprintf(t, sizeof t, "%s %.2f %.2f %d p%.2f %d %d %d %s%s%s%s\n", h.what == Hand::Move ? "mm" : h.what == Hand::Down ? "md" : "mu", h.x, h.y, h.button, h.ink.p, h.ink.tx, h.ink.ty, h.ink.tw, h.ink.c ? "c" : "", h.ink.er ? "e" : "", h.ink.bar ? "b" : "", h.ink.out ? "o" : "");
        all += t;
      }
      fputs(all.c_str(), stdout);
      assert(all == "mm 0.25 0.75 0 p0.00 30 20 40 \n"
                    "md 0.25 0.75 0 p0.50 30 20 40 c\n"
                    "mm 0.50 0.75 0 p0.25 30 20 40 c\n"
                    "mu 0.50 0.88 0 p0.00 30 20 40 \n"
                    "md 0.50 0.88 1 p0.00 30 20 40 b\n"
                    "mu 0.50 0.88 1 p0.00 30 20 40 \n"
                    "mm 0.50 0.88 0 p0.00 30 20 40 o\n"
                    "md 0.75 0.75 0 p1.00 30 20 40 ce\n"
                    "mu 0.75 0.75 0 p0.00 30 20 40 e\n"
                    "mm 0.75 0.75 0 p0.00 30 20 40 eo\n");
    }
    if (auto device = MTLCreateSystemDefaultDevice()) {
      Generated check([CAMetalLayer layer],[device newCommandQueue],kShader);
      assert(check.ok());
      view->generate(true);
      for (int i = 0; i < 3; ++i) {
        assert(view->frame(frame.data(), frame.size(), i));
        [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.04]];
      }
      view->generate(false);
    } else puts("SKIPPED Metal generation needs a Metal device");
    decoder->clear();
    assert(decoder->how().ms == 0);

  }
}
