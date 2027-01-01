// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// dnd: a file manager's drag for edge-drag-test.js, as GTK's: the button held in our window, the pointer is grabbed, and
// only a move of it makes the drag look at what is under it. It starts START ms after the press and hands its files over
// ANSWER ms after it was asked. Says "enter", "drop", "finished 1|0", "nowhere" (let go over nothing).
// gcc -O2 -o dnd dnd.c -lX11
//   dnd X Y START_MS ANSWER_MS
#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static Display *d;
static Atom AWARE, ENTER, POSITION, STATUS, LEAVE, DROP, FINISHED, SEL, COPY, URIS;
static Window win, root, over;
static double ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
static void say(const char *s) { puts(s); fflush(stdout); }
static void tell(Window to, Atom type, long l1, long l2, long l3, long l4) {
  XEvent e;
  memset(&e, 0, sizeof e);
  e.xclient.type = ClientMessage; e.xclient.window = to; e.xclient.message_type = type; e.xclient.format = 32;
  long *l = e.xclient.data.l;
  l[0] = (long)win; l[1] = l1; l[2] = l2; l[3] = l3; l[4] = l4;
  XSendEvent(d, to, False, NoEventMask, &e);
  XFlush(d);
}
static Window aware(int x, int y) { // the one under the pointer that takes drags
  Window c = None, t;
  int a, b;
  if (!XTranslateCoordinates(d, root, root, x, y, &a, &b, &c) || !c) return None;
  for (Window w = c; w; w = t) {
    Atom type; int f; unsigned long n = 0, left; unsigned char *p = NULL;
    if (w != win && XGetWindowProperty(d, w, AWARE, 0, 1, False, XA_ATOM, &type, &f, &n, &left, &p) == Success && p) { XFree(p); if (n) return w; }
    if (!XTranslateCoordinates(d, root, w, x, y, &a, &b, &t)) return None;
  }
  return None;
}
static int gone(Display *x, XErrorEvent *e) { (void)x; (void)e; return 0; }

int main(int argc, char **argv) {
  if (argc < 5 || !(d = XOpenDisplay(NULL))) return 1;
  XSetErrorHandler(gone);
  int startMs = atoi(argv[3]), answerMs = atoi(argv[4]);
  root = DefaultRootWindow(d);
  AWARE = XInternAtom(d, "XdndAware", 0); ENTER = XInternAtom(d, "XdndEnter", 0); POSITION = XInternAtom(d, "XdndPosition", 0);
  STATUS = XInternAtom(d, "XdndStatus", 0); LEAVE = XInternAtom(d, "XdndLeave", 0); DROP = XInternAtom(d, "XdndDrop", 0);
  FINISHED = XInternAtom(d, "XdndFinished", 0); SEL = XInternAtom(d, "XdndSelection", 0); COPY = XInternAtom(d, "XdndActionCopy", 0); URIS = XInternAtom(d, "text/uri-list", 0);
  XSetWindowAttributes a;
  a.override_redirect = True;
  a.event_mask = ButtonPressMask | ButtonReleaseMask | PointerMotionMask;
  win = XCreateWindow(d, root, atoi(argv[1]), atoi(argv[2]), 60, 60, 0, CopyFromParent, InputOutput, CopyFromParent, CWOverrideRedirect | CWEventMask, &a);
  XMapRaised(d, win);
  XSync(d, False);
  say("up");
  double pressed = 0, answerAt = 0, until = ms() + 15000;
  int on = 0, status = 0, dropping = 0;
  XSelectionRequestEvent q;
  while (ms() < until) {
    if (pressed && !on && ms() - pressed >= startMs) {
      on = 1;
      XSetSelectionOwner(d, SEL, win, CurrentTime);
      XGrabPointer(d, win, False, ButtonReleaseMask | PointerMotionMask, GrabModeAsync, GrabModeAsync, None, None, CurrentTime);
      XFlush(d);
    }
    if (answerAt && ms() >= answerAt) {
      const char *u = "file:///tmp/a%20b.txt\r\nfile:///tmp/c.txt\r\n";
      answerAt = 0;
      XChangeProperty(d, q.requestor, q.property, URIS, 8, PropModeReplace, (const unsigned char *)u, (int)strlen(u));
      XEvent r;
      memset(&r, 0, sizeof r);
      r.xselection.type = SelectionNotify; r.xselection.requestor = q.requestor; r.xselection.selection = q.selection;
      r.xselection.target = q.target; r.xselection.property = q.property; r.xselection.time = q.time;
      XSendEvent(d, q.requestor, False, NoEventMask, &r);
      XFlush(d);
    }
    if (!XPending(d)) { struct pollfd p = { ConnectionNumber(d), POLLIN, 0 }; poll(&p, 1, 3); continue; }
    XEvent e;
    XNextEvent(d, &e);
    if (e.type == ButtonPress) pressed = ms();
    else if (e.type == MotionNotify && on && !dropping) {
      Window t = aware(e.xmotion.x_root, e.xmotion.y_root);
      if (t != over) { if (over) tell(over, LEAVE, 0, 0, 0, 0); over = t; status = 0; if (t) { tell(t, ENTER, 5L << 24, (long)URIS, 0, 0); say("enter"); } }
      if (over) tell(over, POSITION, 0, ((long)e.xmotion.x_root << 16) | e.xmotion.y_root, CurrentTime, (long)COPY);
    } else if (e.type == ButtonRelease) {
      XUngrabPointer(d, CurrentTime);
      XFlush(d);
      if (!on || !over) { say("nowhere"); return 0; }
      dropping = 1;
      if (status) { tell(over, DROP, 0, CurrentTime, 0, 0); say("drop"); dropping = 2; }
    } else if (e.type == SelectionRequest) { q = e.xselectionrequest; answerAt = ms() + answerMs; }
    else if (e.type == ClientMessage && e.xclient.message_type == STATUS) {
      status = (int)(e.xclient.data.l[1] & 1);
      if (dropping == 1 && status) { tell(over, DROP, 0, CurrentTime, 0, 0); say("drop"); dropping = 2; }
    } else if (e.type == ClientMessage && e.xclient.message_type == FINISHED) { printf("finished %ld\n", e.xclient.data.l[1] & 1); fflush(stdout); return 0; }
  }
  say("late");
  return 0;
}
