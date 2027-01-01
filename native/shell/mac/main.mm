// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-shell [--app=<folder>] [arguments]: the windows here, the app's engine in a process beside it.
#include "shelfwindow.h"
#include "window.h"
#include <csignal>
#include <mach-o/dyld.h>
#include <malloc/malloc.h>

namespace td {

Window *Shell::window(const Json &id) const {
  const auto x = windows.find(id.i());
  return x == windows.end() ? nullptr : x->second.get();
}
NSWindow *Shell::nswindow(const Json &id) const {
  if (const auto s = shelves.find(id.i()); s != shelves.end()) return s->second->ns();
  Window *w = window(id);
  return w && w->ns().visible ? w->ns() : nil;
}

// A source of the run loop, one job each time and the next one asked for first: a job that waits in a loop of its own
// (an open menu, a dialog) doesn't hold up those behind it, which the engine may be waiting for.
namespace {
std::mutex gJobsLock;
std::deque<std::function<void()>> gJobs;
CFRunLoopSourceRef gSource = nullptr;

void wake() { CFRunLoopSourceSignal(gSource), CFRunLoopWakeUp(CFRunLoopGetMain()); }
void work(void *) {
  std::function<void()> f;
  bool more;
  {
    std::lock_guard<std::mutex> l(gJobsLock);
    if (gJobs.empty()) return;
    f = std::move(gJobs.front());
    gJobs.pop_front();
    more = !gJobs.empty();
  }
  if (more) wake();
  @autoreleasepool {
    f();
  }
}
} // namespace

void Shell::post(std::function<void()> f) {
  {
    std::lock_guard<std::mutex> l(gJobsLock);
    gJobs.push_back(std::move(f));
  }
  wake();
}

void Shell::answer(const Json &m, Json v) {
  if (m["s"]) engine->answer(std::move(v));
  else if (m["i"]) engine->result(m["i"], std::move(v));
}

static System *gSystem;
static Shell *gShell;
static bool gEnding = false;

void Shell::on(const Json &m) {
  const std::string &op = m["op"].s();
  Json out;
  bool answered = false;
  if (op == "win.new") {
    Window &w = *(windows[m["id"].i()] = std::make_unique<Window>(*this, m));
    if (unseen) w.ns().sharingType = NSWindowSharingNone;
  } else if (op == "protect") { // Hide TwinDesk from screen shares
    unseen = m["on"].yes();
    for (const auto &x : windows) x.second->ns().sharingType = unseen ? NSWindowSharingNone : NSWindowSharingReadOnly;
  } else if (op == "win.gone") {
    drop(m["id"].i());
  } else if (op.rfind("win.", 0) == 0) {
    if (Window *w = window(m["id"])) {
      answered = op == "win.eval";
      w->on(op, m, out);
    } else if (m["i"]) answered = true, engine->failed(m["i"], "the window is gone");
  } else if (op == "shelf.new") shelves[m["id"].i()] = std::make_shared<ShelfWindow>(*this, m);
  else if (op == "shelf.gone") shelves.erase(m["id"].i());
  else if (op.rfind("shelf.", 0) == 0) {
    if (const auto x = shelves.find(m["id"].i()); x != shelves.end()) std::shared_ptr<ShelfWindow>(x->second)->on(op, m);
  } else if (op == "windows") {
    Json l = Json::List{};
    for (const auto &[id, w] : windows) l.push(w->told());
    out = Json{{"list", l}, {"blind", false}};
  } else if (op == "bye") {
    code = m["code"].i(), again = m["again"];
    clear(); // gone at once; the engine ends by itself
  } else if (!gSystem->on(op, m, out, answered) && getenv("TWINDESK_SHELL_LOG")) fprintf(stderr, "[shell] not here: %s\n", op.c_str());
  if (!answered) answer(m, std::move(out));
}

void Shell::drop(int id) {
  const auto x = windows.find(id);
  if (x == windows.end()) return;
  const auto w = std::move(x->second);
  windows.erase(x);
  if (windows.empty()) idle();
}
void Shell::idle() {
  static unsigned asked = 0;
  const unsigned mine = ++asked;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ // one often follows another
    if (mine != asked || !windows.empty()) return;
    forgetOwn();
    malloc_zone_pressure_relief(nullptr, 0); // what its windows were sent goes back to the system
  });
  // Later: one that ends more than a few times in half a minute is broken, for WebKit.
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
    if (mine == asked && windows.empty()) endGraphics();
  });
}
void Shell::clear() {
  shelves.clear();
  while (!windows.empty()) drop(windows.begin()->first); // one may take others with it
}

void Shell::finish(int status) {
  clear();
  if (WIFEXITED(status)) code = WEXITSTATUS(status);
  else code = 1, fprintf(stderr, "[shell] the engine stopped (signal %d)\n", WTERMSIG(status));
  if (gEnding) [NSApp replyToApplicationShouldTerminate:YES]; // the Mac is shutting down: this doesn't come back
  [NSApp stop:nil];
  // stop: is only seen after an event.
  [NSApp postEvent:[NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0] atStart:YES];
}

} // namespace td

@interface TDApp : NSObject <NSApplicationDelegate>
@end
@implementation TDApp
- (NSApplicationTerminateReply)applicationShouldTerminate:(NSApplication *)sender {
  // The Dock's Quit, or the Mac shutting down: the engine ends as it does for its own Quit, and we with it.
  if (!td::gShell || !td::gShell->engine) return NSTerminateNow;
  if (!td::gEnding) {
    td::gEnding = true;
    td::gShell->event({{"e", "quit"}});
    // It may say no (a window that stays open): then so do we.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      td::gEnding = false;
      [NSApp replyToApplicationShouldTerminate:NO];
    });
  }
  return NSTerminateLater;
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)any {
  if (td::gShell) td::gShell->event({{"e", "activate"}});
  return NO;
}
- (void)application:(NSApplication *)app openURLs:(NSArray<NSURL *> *)urls {
  for (NSURL *u in urls) if (td::gShell) td::gShell->event({{"e", "openurl"}, {"url", td::str(u.absoluteString)}});
}
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return NO; }
- (BOOL)applicationSupportsSecureRestorableState:(NSApplication *)app { return YES; }
@end

static bool there(const std::string &p, int how = F_OK) { return access(p.c_str(), how) == 0; }

int main(int argc, char **argv) {
  using namespace td;
  std::string exe(4096, 0);
  uint32_t n = uint32_t(exe.size());
  _NSGetExecutablePath(exe.data(), &n);
  if (char *real = realpath(exe.c_str(), nullptr)) exe = real, free(real);
  const std::string here = exe.substr(0, exe.rfind('/'));
  std::string app, node, own;
  std::vector<std::string> rest;
  for (int k = 1; k < argc; k++) {
    const std::string a = argv[k];
    if (a.rfind("--app=", 0) == 0) app = a.substr(6);
    else if (a.rfind("--engine=", 0) == 0) own = a.substr(9); // TwinDesk without Node.js (native/engine/app.cpp)
    else if (a.rfind("-psn_", 0) != 0) rest.push_back(a); // an old Finder's
  }
  // A TwinDesk.app: Contents/MacOS has this program and node, Contents/Resources/app what's there today. A checkout: node/ here, any Node.js.
  const std::string inside = here + "/../Resources/app";
  const bool packaged = app.empty() && there(inside + "/package.json");
  std::string js = here + "/../node";
  for (std::string up = here; !packaged && !there(js + "/start.js") && up.size() > 1; up = up.substr(0, up.rfind('/'))) js = up + "/node"; // from inside out/….app
  if (packaged) js = inside + "/native/shell/node";
  node = there(here + "/node", X_OK) ? here + "/node" : getenv("TWINDESK_NODE") ? getenv("TWINDESK_NODE") : "node";
  // As Electron with ELECTRON_RUN_AS_NODE: what TwinDesk starts of itself.
  if (getenv("ELECTRON_RUN_AS_NODE")) {
    unsetenv("ELECTRON_RUN_AS_NODE");
    argv[0] = node.data();
    execvp(node.c_str(), argv);
    return 127;
  }
  if (packaged) {
    char *real = realpath(inside.c_str(), nullptr);
    app = real ? real : inside;
    free(real);
  } else if (app.empty() && !rest.empty() && rest[0][0] != '-') app = rest[0], rest.erase(rest.begin());
  if (app.empty()) return fprintf(stderr, "twindesk-shell --app=<folder>\n"), 2;

  int code;
  Json again;
  @autoreleasepool {
    CFRunLoopSourceContext c{};
    c.perform = work;
    gSource = CFRunLoopSourceCreate(nullptr, 0, &c);
    CFRunLoopAddSource(CFRunLoopGetMain(), gSource, kCFRunLoopCommonModes);

    [NSApplication sharedApplication];
    static TDApp *delegate; // NSApp doesn't hold it
    delegate = [TDApp new];
    NSApp.delegate = delegate;
    NSWindow.allowsAutomaticWindowTabbing = NO;
    [NSUserDefaults.standardUserDefaults registerDefaults:@{@"NSApplicationCrashOnExceptions" : @NO, @"ApplePressAndHoldEnabled" : @NO}];
    if (NSApp.activationPolicy == NSApplicationActivationPolicyProhibited) [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular]; // not from a .app
    // What the engine asks is answered at once, also with no window open.
    id<NSObject> busy = [NSProcessInfo.processInfo beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"TwinDesk is connected"];

    Shell shell;
    System system(shell);
    gSystem = &system;
    std::vector<std::string> run = own.empty() ? std::vector<std::string>{node, js + "/start.js", app} : std::vector<std::string>{own, app};
    run.insert(run.end(), rest.begin(), rest.end());
    std::vector<std::string> env{"TWINDESK_SHELL=" + exe};
    if (packaged) env.push_back("TWINDESK_PACKAGED=1");
    else env.push_back("TWINDESK_SHELL_APP=" + app); // what we were started with, for when it starts us again
    if (!own.empty()) env.push_back("TWINDESK_SHELL_ENGINE=" + own);
    {
      Engine engine(run, env, Shell::post);
      if (!engine.ok()) return fprintf(stderr, "TwinDesk: %s didn't start\n", node.c_str()), 1;
      shell.engine = &engine;
      gShell = &shell;
      engine.on = [&](Json m) { shell.on(m); };
      engine.ended = [&](int s) { shell.finish(s); };
      // Asked to end (kill, a terminal closed): quit, as from the menu. A handler and not SIG_IGN, which our programs would inherit.
      NSMutableArray<dispatch_source_t> *asked = [NSMutableArray array];
      for (const int sig : {SIGTERM, SIGINT, SIGHUP}) {
        signal(sig, [](int) {});
        dispatch_source_t d = dispatch_source_create(DISPATCH_SOURCE_TYPE_SIGNAL, uintptr_t(sig), 0, dispatch_get_main_queue());
        dispatch_source_set_event_handler(d, ^{ if (gShell) gShell->event({{"e", "quit"}}); });
        dispatch_resume(d);
        [asked addObject:d];
      }
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
        if (gShell && gShell->windows.empty()) malloc_zone_pressure_relief(nullptr, 0); // what starting took
      });
      [NSApp run];
      for (dispatch_source_t d in asked) dispatch_source_cancel(d);
      code = shell.code, again = shell.again;
      gSystem = nullptr, gShell = nullptr;
      shell.clear();
    }
    shell.engine = nullptr;
    [NSProcessInfo.processInfo endActivity:busy];
  }
  if (again) {
    std::vector<std::string> a{again["exe"].s()};
    for (const Json &x : again["args"].list()) a.push_back(x.s());
    std::vector<char *> v;
    for (auto &x : a) v.push_back(x.data());
    v.push_back(nullptr);
    // A process of its own, as Electron's relaunch: one that has had windows can't become another.
    pid_t pid;
    if (const int e = posix_spawnp(&pid, v[0], nullptr, nullptr, v.data(), environ)) fprintf(stderr, "[shell] %s didn't start again: %s\n", v[0], strerror(e));
  }
  return code;
}
