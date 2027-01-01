// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../mac/sheets.h"
#include "../screen.h"
#include <cassert>

using namespace td;
static void shot(int k, bool dark) {
  NSApp.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  auto font = Fonts::make();
  auto ink = font->text("Keep on top", 12*k, 1.5, false, 0, true);
  assert(ink.h == 18*k && *std::max_element(ink.a.begin(), ink.a.end()) > 100);
  assert(font->text("Keep on top", 12*k, 1.5, false, 30*k, true).w <= 30*k);
  assert(font->text("Keep on top", 12*k, 1.5, false, 30*k, false).h > ink.h);
  Overlay o;
  Json look;
  assert(Json::parse(R"({"wait":{"text":"Waiting for the other computer…","close":"Close"},"bar":{"side":"top","buttons":[null,{"id":"fg","text":"Frame generation"},{"id":"pin","text":"Keep on top"},{"id":"full","text":"Full screen"},null]}})", look));
  o.size(800*k, 450*k, k);
  o.set(look);
  assert(o.draw(0).size() == 1);
  o.move(400*k, 0, false, 100);
  CALayer *root = [CALayer layer];
  root.frame = CGRectMake(0,0,800,450);
  root.backgroundColor = CGColorGetConstantColor(kCGColorBlack);
  sheets(root, o.draw(300), k);
  assert(root.sublayers.count == 2);
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  CGContextRef c = CGBitmapContextCreate(nullptr,800*k,450*k,8,0,space,kCGImageAlphaPremultipliedLast);
  CGContextScaleCTM(c,k,k);
  [root renderInContext:c];
  CGImageRef img = CGBitmapContextCreateImage(c);
  NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:img];
  NSString *path = [NSString stringWithFormat:@"shots/native-%dx-%@.png", k, dark ? @"dark" : @"light"];
  assert([[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:path atomically:YES]);
  CGImageRelease(img);
  CGContextRelease(c);
  CGColorSpaceRelease(space);
  assert(o.due(2101) && o.draw(2400).size() == 1);
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    for (int k : {1,2}) for (bool dark : {false,true}) shot(k,dark);
  }
}
