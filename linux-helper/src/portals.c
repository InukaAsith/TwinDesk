// TwinDesk — Copyright (C) 2026 inukaasith, pengusto. GPL-3.0, see LICENSE.
// Cursor portals (shared/cursor-portals.js), as the Mac helper has them (Capture.swift, PortalEdge.swift)
// and windows-helper/src/Portals.cs: a stretch of one monitor's edge that leads to a chosen stretch of
// another computer's monitor. Both backends: capture.c (X11) and wl.c (Wayland) ask here.
//
// Main names a monitor by where its middle is on the desktop, cx/cy: 0–1 of the bounding box of all
// monitors as Electron sees them; the monitor here whose middle is nearest is the one.
//
//   kvmConfig portalList "id,side,from,to,cx,cy,bits,key;…" (our JSON reader skips arrays; bits: 1 Super
//     (Command), 2 Ctrl, 4 Alt, 8 Shift; key: a DOM code or empty)
//   → event portal { id, offset }   (capture already started, as for edge)
//   placePortal { side, offset, cx, cy, deadlineMs }: the pointer on the portal's far side (driven)
//   armReturn portal { side, from, to, cx, cy }: the way back is that stretch only
//
// A stretch on an outer edge is pushed through like any edge. One on an edge another monitor here
// continues needs its key held: the pointer passing onto that monitor goes through, and comes back
// where it left (the pin).
#include "helper.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define MAX_PORTALS 32

typedef struct {
  char id[72];
  int side, bits, key; // key: evdev code, -1 for none
  double from, to, cx, cy;
  double push, last, since;
} Portal;

static Portal rules[MAX_PORTALS];
static int nrules;
static int hasRet;
static Portal ret;
static double retPush, retLast, retSince;
static int hasPrev, prevX, prevY;
static double prevAt;
static unsigned char keysDown[256];

static int vertical(int s) { return s == SIDE_LEFT || s == SIDE_RIGHT; }
static int in_range(double o, double from, double to) { return o >= from && (o < to || (to == 1 && o >= 1)); }

// The monitor whose middle is nearest cx/cy (0–1 of the desktop).
static int monitor_of(double cx, double cy, int *mx, int *my, int *mw, int *mh) {
  int bx, by, bw, bh, n = screens_count();
  screens_box(&bx, &by, &bw, &bh);
  if (bw <= 0 || bh <= 0 || n <= 0) return 0;
  double best = 1e18;
  int found = 0;
  for (int i = 0; i < n; i++) {
    int x, y, w, h;
    if (!screens_get(i, &x, &y, &w, &h) || w < 4 || h < 4) continue;
    double ux = (x + w / 2.0 - bx) / bw, uy = (y + h / 2.0 - by) / bh;
    double d = (ux - cx) * (ux - cx) + (uy - cy) * (uy - cy);
    if (d < best) { best = d; *mx = x; *my = y; *mw = w; *mh = h; found = 1; }
  }
  return found;
}

static double along(int side, int mx, int my, int mw, int mh, double x, double y) {
  return vertical(side) ? (y - my) / (double)(mh > 0 ? mh : 1) : (x - mx) / (double)(mw > 0 ? mw : 1);
}

static int contains(int mx, int my, int mw, int mh, int x, int y) { return x >= mx && x < mx + mw && y >= my && y < my + mh; }

static int on_edge(int side, int mx, int my, int mw, int mh, int x, int y) {
  if (!contains(mx, my, mw, mh, x, y)) return 0;
  switch (side) {
    case SIDE_LEFT: return x <= mx + 1;
    case SIDE_RIGHT: return x >= mx + mw - 2;
    case SIDE_TOP: return y <= my + 1;
    case SIDE_BOTTOM: return y >= my + mh - 2;
  }
  return 0;
}

// Another monitor here continues past that side at (x, y).
static int continues(int side, int mx, int my, int mw, int mh, int x, int y) {
  switch (side) {
    case SIDE_LEFT: return screens_contains(mx - 1, y);
    case SIDE_RIGHT: return screens_contains(mx + mw, y);
    case SIDE_TOP: return screens_contains(x, my - 1);
    default: return screens_contains(x, my + mh);
  }
}

void portals_config(const char *list) {
  nrules = 0;
  hasPrev = 0;
  for (const char *s = list; s && *s && nrules < MAX_PORTALS;) {
    const char *end = strchr(s, ';');
    size_t len = end ? (size_t)(end - s) : strlen(s);
    char buf[256];
    if (len < sizeof buf) {
      memcpy(buf, s, len);
      buf[len] = 0;
      char *f[8] = { 0 };
      int n = 0;
      for (char *p = buf; n < 8; n++) {
        f[n] = p;
        char *c = strchr(p, ',');
        if (!c) { n++; break; }
        *c = 0;
        p = c + 1;
      }
      Portal r;
      memset(&r, 0, sizeof r);
      if (n >= 7 && strlen(f[0]) > 0 && strlen(f[0]) < sizeof r.id) {
        snprintf(r.id, sizeof r.id, "%s", f[0]);
        r.side = side_of(f[1]);
        r.from = atof(f[2]); r.to = atof(f[3]); r.cx = atof(f[4]); r.cy = atof(f[5]);
        r.bits = atoi(f[6]) & 15;
        r.key = n >= 8 && f[7] && *f[7] ? key_evdev(f[7]) : -1;
        int keyOk = !(n >= 8 && f[7] && *f[7]) || r.key >= 0;
        if (r.side != SIDE_NONE && r.from >= 0 && r.to <= 1 && r.from < r.to && keyOk) rules[nrules++] = r;
      }
    }
    if (!end) break;
    s = end + 1;
  }
}

int portals_any(void) { return nrules > 0; }

void portals_return(const JObj *p) {
  hasRet = 0;
  retPush = 0;
  if (!p) return;
  memset(&ret, 0, sizeof ret);
  ret.side = side_of(jstr(p, "side", NULL));
  ret.from = jnum(p, "from", -1); ret.to = jnum(p, "to", -1);
  ret.cx = jnum(p, "cx", -1); ret.cy = jnum(p, "cy", -1);
  hasRet = ret.side != SIDE_NONE && ret.from >= 0 && ret.to <= 1 && ret.from < ret.to && ret.cx >= 0 && ret.cy >= 0;
}

int portals_returning(void) { return hasRet; }

void portals_key(int ev, int down) { if (ev >= 0 && ev < 256) keysDown[ev] = (unsigned char)(down != 0); }

static int held(const Portal *r) {
  return (crossing_bits() & r->bits) == r->bits && (r->key < 0 || (r->key < 256 && keysDown[r->key]));
}

int portals_covers(int x, int y, int side) {
  for (int i = 0; i < nrules; i++) {
    const Portal *r = &rules[i];
    int mx, my, mw, mh;
    if (r->side != side || !monitor_of(r->cx, r->cy, &mx, &my, &mw, &mh) || !contains(mx, my, mw, mh, x, y)) continue;
    if (in_range(along(side, mx, my, mw, mh, x, y), r->from, r->to)) return 1;
  }
  return 0;
}

// The segment prev → (x, y) leaves the monitor through r->side inside the stretch, onto another monitor.
static int shared_hit(const Portal *r, int mx, int my, int mw, int mh, int x, int y, double *offset, int *pinX, int *pinY) {
  double dx = x - prevX, dy = y - prevY, t;
  switch (r->side) {
    case SIDE_LEFT: if (dx >= 0 || x >= mx) return 0; t = (mx - prevX) / dx; break;
    case SIDE_RIGHT: if (dx <= 0 || x < mx + mw) return 0; t = (mx + mw - prevX) / dx; break;
    case SIDE_TOP: if (dy >= 0 || y >= my) return 0; t = (my - prevY) / dy; break;
    default: if (dy <= 0 || y < my + mh) return 0; t = (my + mh - prevY) / dy; break;
  }
  if (t < 0 || t > 1) return 0;
  double hx = prevX + dx * t, hy = prevY + dy * t;
  double o = along(r->side, mx, my, mw, mh, hx, hy);
  if (!in_range(o, r->from, r->to)) return 0;
  int px = (int)lround(fmin(fmax(hx, mx + 2), mx + mw - 3)), py = (int)lround(fmin(fmax(hy, my + 2), my + mh - 3));
  if (!continues(r->side, mx, my, mw, mh, px, py)) return 0;
  *offset = fmin(1, fmax(0, o));
  *pinX = px; *pinY = py;
  return 1;
}

// Every move at home, before the ordinary edges. 1: through portal *idx at *offset; the pointer comes
// home at (*pinX, *pinY). may(side, outward): the backend's cooldown and arrival guard.
int portals_step(int x, int y, double dx, double dy, double resistance, double dwellMs, int (*may)(int, double),
                 int *idx, double *offset, int *pinX, int *pinY) {
  double now = now_ms();
  int hp = hasPrev && now - prevAt <= 250;
  int result = 0;
  for (int i = 0; i < nrules && !result; i++) {
    Portal *r = &rules[i];
    int mx, my, mw, mh;
    if (!monitor_of(r->cx, r->cy, &mx, &my, &mw, &mh)) { r->push = 0; continue; }
    double outward = screens_outward(r->side, dx, dy);
    if (!held(r) || !may(r->side, outward)) { r->push = 0; continue; }
    if (hp && (r->bits || r->key >= 0) && contains(mx, my, mw, mh, prevX, prevY) && !contains(mx, my, mw, mh, x, y) &&
        shared_hit(r, mx, my, mw, mh, x, y, offset, pinX, pinY)) {
      r->push = 0;
      *idx = i;
      result = 1;
      break;
    }
    if (outward <= 0 || !on_edge(r->side, mx, my, mw, mh, x, y) || continues(r->side, mx, my, mw, mh, x, y)) { r->push = 0; continue; }
    double o = along(r->side, mx, my, mw, mh, x, y);
    if (!in_range(o, r->from, r->to)) { r->push = 0; continue; }
    if (now - r->last > 300) r->push = 0;
    r->last = now;
    if (r->push == 0) r->since = now;
    r->push += outward;
    if (r->push < resistance || !(resistance <= 0 || now - r->since >= dwellMs)) continue;
    r->push = 0;
    *idx = i;
    *offset = fmin(1, fmax(0, o));
    *pinX = x; *pinY = y;
    result = 1;
  }
  hasPrev = 1; prevX = x; prevY = y; prevAt = now;
  return result;
}

const char *portals_id(int idx) { return idx >= 0 && idx < nrules ? rules[idx].id : ""; }
int portals_side(int idx) { return idx >= 0 && idx < nrules ? rules[idx].side : SIDE_NONE; }

static double wall_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_REALTIME, &t);
  return t.tv_sec * 1000.0 + t.tv_nsec / 1e6;
}

// placePortal: where the pointer goes (2 px inside the far stretch's edge). 0: refused.
int portals_place(const JObj *c, int *x, int *y, int *side) {
  int s = side_of(jstr(c, "side", NULL));
  double offset = jnum(c, "offset", -1), cx = jnum(c, "cx", -1), cy = jnum(c, "cy", -1), deadline = jnum(c, "deadlineMs", 0);
  double now = wall_ms();
  // A queued placement must not move the pointer after main gave up on it.
  if (s == SIDE_NONE || offset < 0 || offset > 1 || cx < 0 || cy < 0 || deadline <= now || deadline - now > 1000) return 0;
  int mx, my, mw, mh;
  if (!monitor_of(cx, cy, &mx, &my, &mw, &mh)) return 0;
  int ax = (int)lround(fmin(fmax(mx + offset * mw, mx + 2), mx + mw - 3));
  int ay = (int)lround(fmin(fmax(my + offset * mh, my + 2), my + mh - 3));
  switch (s) {
    case SIDE_TOP: *x = ax; *y = my + 2; break;
    case SIDE_BOTTOM: *x = ax; *y = my + mh - 3; break;
    case SIDE_LEFT: *x = mx + 2; *y = ay; break;
    default: *x = mx + mw - 3; *y = ay; break;
  }
  *side = s;
  return 1;
}

// Driven through a portal: an injected move stops on the portal's edge, whether or not another monitor
// continues there. 0: no portal way back.
int portals_stop(int *mx, int *my, int *mw, int *mh, int *side, double *from, double *to) {
  if (!hasRet || !monitor_of(ret.cx, ret.cy, mx, my, mw, mh)) return 0;
  *side = ret.side; *from = ret.from; *to = ret.to;
  return 1;
}

// The way back through the portal (driven). 0: no portal way back (the ordinary one applies);
// 1: handled, nothing yet; 2: it crossed, *side and *offset say where.
int portals_return_step(int x, int y, double dx, double dy, double resistance, double dwellMs, int (*may)(int, double),
                        int *side, double *offset) {
  if (!hasRet) return 0;
  int mx, my, mw, mh;
  double outward = screens_outward(ret.side, dx, dy);
  if (!monitor_of(ret.cx, ret.cy, &mx, &my, &mw, &mh) || !may(ret.side, outward) || outward <= 0 ||
      !on_edge(ret.side, mx, my, mw, mh, x, y) || !in_range(along(ret.side, mx, my, mw, mh, x, y), ret.from, ret.to)) {
    retPush = 0;
    return 1;
  }
  double now = now_ms();
  if (now - retLast > 300) retPush = 0;
  retLast = now;
  if (retPush == 0) retSince = now;
  retPush += outward;
  if (retPush < resistance || !(resistance <= 0 || now - retSince >= dwellMs)) return 1;
  retPush = 0;
  hasRet = 0;
  *side = ret.side;
  *offset = fmin(1, fmax(0, along(ret.side, mx, my, mw, mh, x, y)));
  return 2;
}

// screens_walk's portal stop: the path from (px, py) to (x, y) meets the portal's stretch.
int portals_walk_stop(int fromX, int fromY, int x, int y, int *ox, int *oy) {
  int mx, my, mw, mh, s;
  double from, to;
  if (!portals_stop(&mx, &my, &mw, &mh, &s, &from, &to) || !contains(mx, my, mw, mh, fromX, fromY) || contains(mx, my, mw, mh, x, y)) return 0;
  double vx = x - fromX, vy = y - fromY, t;
  switch (s) {
    case SIDE_LEFT: if (vx >= 0 || x >= mx) return 0; t = (mx - fromX) / vx; break;
    case SIDE_RIGHT: if (vx <= 0 || x < mx + mw) return 0; t = (mx + mw - 1 - fromX) / vx; break;
    case SIDE_TOP: if (vy >= 0 || y >= my) return 0; t = (my - fromY) / vy; break;
    default: if (vy <= 0 || y < my + mh) return 0; t = (my + mh - 1 - fromY) / vy; break;
  }
  if (t < 0 || t > 1) return 0;
  int ex = (int)lround(fromX + vx * t), ey = (int)lround(fromY + vy * t);
  ex = ex < mx ? mx : ex > mx + mw - 1 ? mx + mw - 1 : ex;
  ey = ey < my ? my : ey > my + mh - 1 ? my + mh - 1 : ey;
  if (!in_range(along(s, mx, my, mw, mh, ex, ey), from, to)) return 0;
  *ox = ex; *oy = ey;
  return 1;
}
