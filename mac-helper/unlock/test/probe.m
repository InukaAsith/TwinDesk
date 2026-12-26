// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What test/lockscreen.sh needs from the Mac under test: probe lock | locked | wake | type | authorize <right> [user]
#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <dlfcn.h>
#include <time.h>

static void key(int k) {
  for (int d = 1; d >= 0; d--) { CGEventRef e = CGEventCreateKeyboardEvent(NULL, k, d); CGEventPost(kCGHIDEventTap, e); CFRelease(e); usleep(30000); }
}
int main(int n, char **a) {
  NSString *c = n > 1 ? @(a[1]) : @"";
  if ([c isEqual:@"lock"]) {
    void *h = dlopen("/System/Library/PrivateFrameworks/login.framework/login", RTLD_NOW);
    int (*f)(void) = h ? dlsym(h, "SACLockScreenImmediate") : NULL;
    return f ? f() : 1;
  }
  if ([c isEqual:@"locked"]) {
    NSDictionary *d = CFBridgingRelease(CGSessionCopyCurrentDictionary());
    puts(!d ? "no-session" : [d[@"CGSSessionScreenIsLocked"] boolValue] ? "LOCKED" : "UNLOCKED");
    return 0;
  }
  if ([c isEqual:@"wake"]) { // moves the pointer: Escape would close the password box
    for (int i = 0; i < 6; i++) { CGEventRef e = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, CGPointMake(300 + 20 * i, 300), 0); CGEventPost(kCGHIDEventTap, e); CFRelease(e); usleep(50000); }
    return 0;
  }
  if ([c isEqual:@"type"]) { key(18); key(36); return 0; } // "1" and Return: a wrong password
  if ([c isEqual:@"authorize"] && n > 2) { // the rule asked directly; the password for [user] on stdin
    char pw[256] = "";
    AuthorizationItem env[2]; AuthorizationEnvironment es = { 0, env };
    if (n > 3) {
      if (!fgets(pw, sizeof pw, stdin)) return 2;
      pw[strcspn(pw, "\n")] = 0;
      env[0] = (AuthorizationItem){ kAuthorizationEnvironmentUsername, strlen(a[3]), a[3], 0 };
      env[1] = (AuthorizationItem){ kAuthorizationEnvironmentPassword, strlen(pw), pw, 0 };
      es.count = 2;
    }
    AuthorizationRef r;
    if (AuthorizationCreate(NULL, NULL, 0, &r)) return 2;
    AuthorizationItem i = { a[2], 0, NULL, 0 }; AuthorizationRights rs = { 1, &i };
    unsigned long long t = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW);
    OSStatus s = AuthorizationCopyRights(r, &rs, &es, kAuthorizationFlagExtendRights, NULL); // no interaction: never a dialog
    printf("%s %llu\n", s ? "refused" : "ALLOWED", (clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) - t) / 1000000);
    AuthorizationFree(r, kAuthorizationFlagDestroyRights);
    return 0;
  }
  return 2;
}
