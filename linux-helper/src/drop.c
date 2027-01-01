// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drag files across the edge, this computer → the other one (X11; port of windows-helper's
// DropEdge.cs). While the left button is held at home with edge crossing on, an invisible strip
// covers the outer edge facing the other computer: an XDND drop target. A file drag that enters
// it is accepted as a copy and its paths are read at once (XDND lets a target ask for the data
// before the drop); then the drag crosses (capture.c, capture_drag_cross). X can't end another
// client's drag the way Windows' marked button-up does, so the file manager's drag stays parked
// on the strip (a pointer barrier holds the pointer there) while motion and the button go to the
// other computer; the real button-up drops it there, and here on the strip, which does nothing.
// While the other computer drives this one the strip covers the way back instead, for its button
// held in a file manager drag here: caught the same way, the input goes home with the files
// (capture_drag_return) and that button is let go on the strip.
// drop_flick_sides: sides whose device the mouse isn't shared with. Files pulled away from one and thrown onto the very
// border (thrown) find the strip there; any other drag never does (thrown at the side the mouse goes over, they cross as
// any drag and main hears `flick {do: thrown}` just before). The drag stays the file manager's: main hears
// where it is held (`flick {do, side, offset, paths}`), and dropped there the files are sent.
// The window and its XDND messages live on the injection connection (events from main.c).
#include "helper.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <X11/Xatom.h>

#define STRIP 2 // px

static int dragFiles = 1;
static Window strip;
static int shown, sx, sy, sw, sh;
static int stripSide, stripBack; // the side it covers, and whether as the way back (driven)
static Window source;   // the drag over the strip
static int hasUris, requested, taken;
static double takenAt;
static double dropAt; // let go before its files were read: they are on the way, and it is answered then
static double nudgeAt; static int nudges; // a drag that stands still on the strip
static int flickSides[4], nFlick, stripFlick, over; // over: a drag of files is held over such a side
static double told, upAt;
static struct { int on, d; double at; } throws[4]; // by side: the nearest so far, when pulled away; this drag's
static int pulling, stripThrown; // something is in throws; the drag on the strip was thrown at it, not carried there
static Atom A_AWARE, A_ENTER, A_POSITION, A_STATUS, A_LEAVE, A_DROP, A_FINISHED, A_SELECTION, A_TYPELIST, A_COPY, A_URIS, A_PROP;

void drop_config(const JObj *c) { dragFiles = jbool(c, "dragFiles", 1); }

void drop_flick_sides(const char *list) {
  char buf[64];
  snprintf(buf, sizeof buf, "%s", list);
  nFlick = 0;
  for (char *tok = strtok(buf, ","); tok && nFlick < 4; tok = strtok(NULL, ",")) if (side_of(tok) != SIDE_NONE) flickSides[nFlick++] = side_of(tok);
}

// Pulled 80 px away from the side, and not over 1.5 s ago: now going back to it.
static int thrown(int s, int x, int y) {
  int i = s, d = s == SIDE_LEFT ? x : s == SIDE_RIGHT ? -x : s == SIDE_TOP ? y : -y;
  pulling = 1;
  if (!throws[i].on) { throws[i].on = 1; throws[i].d = d; throws[i].at = -1e9; }
  if (d < throws[i].d) throws[i].d = d;
  else if (d > throws[i].d + 80) { throws[i].d = d; throws[i].at = now_ms(); }
  return now_ms() - throws[i].at < 1500;
}

static void tell(const char *what, int x, int y, const char *paths) {
  double at = screens_offset(x, y, stripSide);
  if (!strcmp(what, "at") && at == told) return;
  told = at;
  JOut o;
  jo_begin(&o);
  jo_str(&o, "event", "flick");
  jo_str(&o, "do", what);
  jo_str(&o, "side", side_name(stripSide));
  jo_num(&o, "offset", at);
  if (paths) jo_raw(&o, "paths", paths);
  emit(jo_end(&o));
}

static Atom atom(const char *n) { return XInternAtom(dpy_in, n, False); }

static void make(void) {
  if (strip) return;
  A_AWARE = atom("XdndAware"); A_ENTER = atom("XdndEnter"); A_POSITION = atom("XdndPosition"); A_STATUS = atom("XdndStatus");
  A_LEAVE = atom("XdndLeave"); A_DROP = atom("XdndDrop"); A_FINISHED = atom("XdndFinished"); A_SELECTION = atom("XdndSelection");
  A_TYPELIST = atom("XdndTypeList"); A_COPY = atom("XdndActionCopy"); A_URIS = atom("text/uri-list"); A_PROP = atom("TWINDESK_DROP");
  XSetWindowAttributes a;
  memset(&a, 0, sizeof a);
  a.override_redirect = True;
  a.background_pixmap = None; // shows what's under it: invisible without a compositor too
  strip = XCreateWindow(dpy_in, root_in, 0, 0, 1, 1, 0, CopyFromParent, InputOutput, CopyFromParent, CWOverrideRedirect | CWBackPixmap, &a);
  long version = 5;
  XChangeProperty(dpy_in, strip, A_AWARE, XA_ATOM, 32, PropModeReplace, (unsigned char *)&version, 1);
  Atom type = atom("_NET_WM_WINDOW_TYPE_DND"); // no shadow from compositors
  XChangeProperty(dpy_in, strip, atom("_NET_WM_WINDOW_TYPE"), XA_ATOM, 32, PropModeReplace, (unsigned char *)&type, 1);
  XStoreName(dpy_in, strip, "TwinDesk drop edge");
}

static void hide(void) {
  if (!shown) return;
  XUnmapWindow(dpy_in, strip);
  XFlush(dpy_in);
  shown = 0;
}

static void reset(void) {
  source = 0;
  hasUris = requested = taken = over = 0;
  dropAt = 0;
}

static void reply(Window to, Atom type, long l1, long l4);

// The drag's drop on the strip answered: taken or not.
static void finish(int ok) {
  Window src = source;
  reply(src, A_FINISHED, ok ? 1 : 0, ok ? (long)A_COPY : 0);
  reset();
  hide();
}

// Shown only while the left button is held at home with edge crossing on, along the outer edge of
// the monitor under the pointer.
int drop_holding(void) { return source && stripBack && hasUris && dragFiles; }

// backSide: the way back while driven (the button is the driver's, injected), else SIDE_NONE.
void drop_tick(int capturing, int side, int driveOther, int leftDown, int backSide) {
  int back = !capturing && backSide != SIDE_NONE;
  if (!leftDown && !back && pulling) { memset(throws, 0, sizeof throws); pulling = 0; }
  if (!leftDown && !shown && !taken && !back) return;
  if (!leftDown) nudges = 0;
  Window rr, cr;
  int x = 0, y = 0, wx, wy, mx, my, mw, mh;
  unsigned mask = 0;
  XQueryPointer(dpy_in, root_in, &rr, &cr, &x, &y, &wx, &wy, &mask);
  if (dropAt && !taken) { // the files it was asked for never came: not taken
    if (now_ms() - dropAt > 1000) finish(0);
    return;
  }
  if (taken) {
    // A drag that never ended, or one that came back home and was dropped somewhere else.
    if (now_ms() - takenAt > 60000 || (!capturing && !(mask & Button1Mask) && now_ms() - takenAt > 500)) { reset(); hide(); }
    return;
  }
  if (over) { // until it's dropped or taken away; the drop comes a moment after the button
    if (mask & Button1Mask) { upAt = 0; tell("at", x, y, NULL); }
    else if (!upAt) upAt = now_ms();
    else if (now_ms() - upAt > 600) { tell("off", x, y, NULL); reset(); hide(); }
    return;
  }
  if (back) side = backSide;
  if (!(mask & Button1Mask) && pulling) { memset(throws, 0, sizeof throws); pulling = 0; }
  int threw = (mask & Button1Mask) && !capturing && side != SIDE_NONE && (back || (driveOther && leftDown)) ? thrown(side, x, y) : 0;
  int want = dragFiles && (back || driveOther) && side != SIDE_NONE && !capturing && (back || leftDown) && (mask & Button1Mask) && screens_monitor(x, y, &mx, &my, &mw, &mh);
  if (want) {
    int px = side == SIDE_LEFT ? mx : side == SIDE_RIGHT ? mx + mw - 1 : x;
    int py = side == SIDE_TOP ? my : side == SIDE_BOTTOM ? my + mh - 1 : y;
    want = screens_on_outer_edge(px, py, side);
  }
  int flick = 0;
  if (!want && !back && !capturing && leftDown && nFlick && (mask & Button1Mask) && screens_monitor(x, y, &mx, &my, &mw, &mh)) {
    int best = 1 << 30;
    for (int i = 0; i < nFlick; i++) {
      int s = flickSides[i], ex = s == SIDE_LEFT ? mx : s == SIDE_RIGHT ? mx + mw - 1 : x, ey = s == SIDE_TOP ? my : s == SIDE_BOTTOM ? my + mh - 1 : y;
      int d = abs(ex - x) + abs(ey - y);
      if (thrown(s, x, y) && d < best && screens_on_outer_edge(ex, ey, s)) { best = d; side = s; want = flick = 1; }
    }
  }
  if (!want) {
    if (!source) hide(); // a drag still over it keeps it until it leaves
    return;
  }
  make();
  int wide = flick ? 1 : STRIP; // a flick: the border itself
  int nx = side == SIDE_RIGHT ? mx + mw - wide : mx, ny = side == SIDE_BOTTOM ? my + mh - wide : my;
  int nw = side == SIDE_LEFT || side == SIDE_RIGHT ? wide : mw, nh = side == SIDE_TOP || side == SIDE_BOTTOM ? wide : mh;
  if (!shown || nx != sx || ny != sy || nw != sw || nh != sh) {
    sx = nx; sy = ny; sw = nw; sh = nh;
    XMoveResizeWindow(dpy_in, strip, sx, sy, (unsigned)sw, (unsigned)sh);
  }
  if (!shown) { XMapRaised(dpy_in, strip); shown = 1; }
  stripSide = side;
  stripBack = back;
  stripFlick = flick;
  stripThrown = !flick && threw;
  // The pointer got there before the strip, or before the drag began: pressed against the edge it no longer moves, and a
  // drag asks what is under it only when it does.
  if (source || x < sx || x >= sx + sw || y < sy || y >= sy + sh) nudges = 0;
  else if (now_ms() - nudgeAt > (nudges < 20 ? 30 : 150)) {
    int in = side == SIDE_LEFT || side == SIDE_TOP ? 1 : -1, across = side == SIDE_LEFT || side == SIDE_RIGHT;
    nudges++;
    nudgeAt = now_ms();
    XWarpPointer(dpy_in, None, root_in, 0, 0, 0, 0, across ? x + in : x, across ? y : y + in);
    XWarpPointer(dpy_in, None, root_in, 0, 0, 0, 0, x, y);
  }
  XFlush(dpy_in);
}

static void reply(Window to, Atom type, long l1, long l4) {
  XEvent e;
  memset(&e, 0, sizeof e);
  e.xclient.type = ClientMessage;
  e.xclient.display = dpy_in;
  e.xclient.window = to;
  e.xclient.message_type = type;
  e.xclient.format = 32;
  e.xclient.data.l[0] = (long)strip;
  e.xclient.data.l[1] = l1;
  if (type == A_FINISHED) e.xclient.data.l[2] = l4;
  else e.xclient.data.l[4] = l4;
  XSendEvent(dpy_in, to, False, NoEventMask, &e);
  XFlush(dpy_in);
}

// file:///a%20b → /a b (other schemes are skipped). Appends the JSON string to out.
static int put_path(char *out, size_t cap, size_t *len, const char *uri, size_t n, int first) {
  if (n < 8 || strncmp(uri, "file://", 7)) return 0;
  const char *p = memchr(uri + 7, '/', n - 7); // after the (usually empty) host
  if (!p) return 0;
  const char *end = uri + n;
  if (*len + (size_t)(end - p) * 6 + 8 > cap) return 0;
  char *o = out + *len;
  if (!first) *o++ = ',';
  *o++ = '"';
  for (; p < end; p++) {
    int c = (unsigned char)*p;
    if (c == '%' && end - p > 2) {
      char hex[3] = { p[1], p[2], 0 };
      c = (int)strtol(hex, NULL, 16);
      p += 2;
    }
    if (c == '"' || c == '\\') { *o++ = '\\'; *o++ = (char)c; }
    else if (c >= 0x20) *o++ = (char)c;
  }
  *o++ = '"';
  *len = (size_t)(o - out);
  return 1;
}

static void got_uris(void) {
  Atom type;
  int fmt;
  unsigned long n = 0, after;
  unsigned char *data = NULL;
  if (XGetWindowProperty(dpy_in, strip, A_PROP, 0, 1 << 20, True, AnyPropertyType, &type, &fmt, &n, &after, &data) != Success || !data) return;
  if (fmt != 8 || type == atom("INCR")) { XFree(data); return; } // a list too big for one property: not taken
  size_t cap = n * 6 + 16, len = 0;
  char *out = malloc(cap);
  out[len++] = '[';
  int count = 0;
  const char *s = (const char *)data, *end = s + n;
  while (s < end) {
    const char *nl = memchr(s, '\n', (size_t)(end - s));
    const char *e = nl ? nl : end;
    size_t l = (size_t)(e - s);
    while (l && (s[l - 1] == '\r' || s[l - 1] == 0)) l--;
    if (l && s[0] != '#' && put_path(out, cap, &len, s, l, count == 0)) count++;
    s = nl ? nl + 1 : end;
  }
  out[len++] = ']';
  out[len] = 0;
  XFree(data);
  // A drag can come onto the strip, leave and come back within a millisecond: each time asks, so a list may come twice, or late.
  if (count && requested && !taken && !over && !capture_active()) {
    Window rr, cr;
    int x = 0, y = 0, wx, wy;
    unsigned m;
    XQueryPointer(dpy_in, root_in, &rr, &cr, &x, &y, &wx, &wy, &m);
    if (stripFlick) { over = 1; upAt = 0; tell("hold", x, y, out); free(out); if (dropAt) { tell("drop", x, y, NULL); finish(1); } return; }
    taken = 1;
    takenAt = now_ms();
    if (stripThrown) tell("thrown", x, y, NULL);
    if (stripBack) capture_drag_return(out, x, y, stripSide);
    else capture_drag_cross(out, x, y, stripSide, sx, sy, sw, sh);
    if (dropAt) { finish(1); capture_drag_dropped(); }
  }
  free(out);
}

void drop_xevent(XEvent *e) {
  if (!strip) return;
  if (e->type == SelectionNotify && e->xselection.requestor == strip) {
    if (e->xselection.property != None) got_uris();
    return;
  }
  if (e->type != ClientMessage || e->xclient.window != strip) return;
  Atom t = e->xclient.message_type;
  long *l = e->xclient.data.l;
  if (t == A_ENTER) {
    reset();
    source = (Window)l[0];
    if (l[1] & 1) { // more than three types: the list is on the source
      Atom type, *list = NULL;
      int fmt;
      unsigned long n = 0, after;
      if (XGetWindowProperty(dpy_in, source, A_TYPELIST, 0, 256, False, XA_ATOM, &type, &fmt, &n, &after, (unsigned char **)&list) == Success && list) {
        for (unsigned long i = 0; i < n; i++) if (list[i] == A_URIS) hasUris = 1;
        XFree(list);
      }
    } else {
      for (int i = 2; i < 5; i++) if ((Atom)l[i] == A_URIS) hasUris = 1;
    }
  } else if (t == A_POSITION) {
    if ((Window)l[0] != source) return;
    int ok = hasUris && (dragFiles || stripFlick);
    if (ok && !requested && !taken) {
      XConvertSelection(dpy_in, A_SELECTION, A_URIS, A_PROP, strip, (Time)l[3]);
      requested = 1;
    }
    reply(source, A_STATUS, ok ? 1 : 0, ok ? (long)A_COPY : 0); // never Move: the source would delete the files
  } else if (t == A_LEAVE) {
    if (over) tell("off", 0, 0, NULL);
    if (!taken) { reset(); hide(); }
  } else if (t == A_DROP) {
    Window src = (Window)l[0];
    int was = taken, ok = was || over;
    if (!ok && requested && src == source) { dropAt = now_ms(); return; } // thrown: its files are still on the way (got_uris)
    reply(src, A_FINISHED, ok ? 1 : 0, ok ? (long)A_COPY : 0);
    if (over) tell("drop", 0, 0, NULL);
    reset();
    hide();
    if (was) capture_drag_dropped(); // the file manager let go: capture can take its grabs now
  }
}

void drop_shutdown(void) {
  if (strip) { XDestroyWindow(dpy_in, strip); strip = 0; shown = 0; XFlush(dpy_in); }
}
