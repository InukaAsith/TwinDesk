// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// On a disposable runner only. Read the URLs back the way fileSource does.
#include "../board.h"
#import <Cocoa/Cocoa.h>
#include <cassert>

int main() {
  @autoreleasepool {
    td::Loop loop;
    auto board = td::systemBoard(loop, [](const td::Clip::Copy &) {});
    board->putFiles("file:///tmp/a%20b%23.txt\r\nfile:///tmp/%C3%A9\r\n", [&](bool ok) {
      assert(ok);
      board->putFiles("file:///tmp/other\r\nhttps://example.org/\r\n", [&](bool accepted) {
        assert(!accepted);
        NSArray *files = [NSPasteboard.generalPasteboard readObjectsForClasses:@[ NSURL.class ]
                                                                       options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
        assert(files.count == 2);
        assert([[files[0] path] isEqualToString:@"/tmp/a b#.txt"]);
        assert([[files[1] path] isEqualToString:@"/tmp/é"]);
        loop.stop();
      });
    });
    loop.run();
  }
}
