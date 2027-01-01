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
  if (live) {
    state.remote(Json{{"on",true},{"remote",true},{"mode","extend"},{"modes",Json::List{"extend","mirror"}}});
    state.picture();
  }
  auto look = state.over([](const std::string &word, const Json &) { return word; }, {}, {});
  const auto &buttons = look["bar"]["buttons"];
  assert(buttons.at(0)["id"].is(live ? "extend" : "fg"));
  if (live) assert(buttons.at(0)["on"].yes() && buttons.at(1)["id"].is("mirror") && !buttons.at(1)["off"].yes());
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
      int width = font->text(label,12*k,1.5,false,0,true).w + 20*k;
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
      NSPoint p = [picture convertPoint:NSMakePoint(NSMidX(picture.bounds),24) toView:nil];
      for (auto type : {NSEventTypeMouseMoved,NSEventTypeLeftMouseDown,NSEventTypeLeftMouseUp}) {
        NSEvent *e = [NSEvent mouseEventWithType:type location:p modifierFlags:0 timestamp:1 windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
        if (type == NSEventTypeMouseMoved) [picture mouseMoved:e];
        else if (type == NSEventTypeLeftMouseDown) [picture mouseDown:e];
        else [picture mouseUp:e];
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
