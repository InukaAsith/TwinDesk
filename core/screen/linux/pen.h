// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Pens on X11 (a tablet's or a touch screen's stylus, its eraser), for our windows: SDL 2 knows only the mouse the server makes of one. Over
// a connection of its own, and only from the pens themselves: what SDL hears stays as it is. All on the window's thread.
#pragma once
#include "../hands.h"
#include <X11/Xlib.h>
#include <X11/extensions/XInput2.h>
#include <map>
#include <memory>
#include <utility>

namespace td {

class Pens {
public:
  enum What { Move, Down, Up };
  // One thing a pen did over that window. Moves that came together are one, the newest last; which: 0 the tip, 5 the eraser, 2 the side button.
  using Said = std::function<void(Window, What, const std::vector<PenSample> &, int which)>;
  // any: tests have no tablet: this device's pointer is one.
  explicit Pens(Said said, std::string any = "") : said_(std::move(said)), any_(std::move(any)), d_(XOpenDisplay(nullptr)) {
    int event = 0, error = 0, major = 2, minor = 0;
    if (!d_) return;
    if (!XQueryExtension(d_, "XInputExtension", &op_, &event, &error) || XIQueryVersion(d_, &major, &minor) != Success) { close(); return; }
    unsigned char bits[XIMaskLen(XI_LASTEVENT)] = {};
    XISetMask(bits, XI_HierarchyChanged);
    XIEventMask m{XIAllDevices, sizeof bits, bits};
    XISelectEvents(d_, DefaultRootWindow(d_), &m, 1);
    look();
  }
  ~Pens() { close(); }
  Pens(const Pens &) = delete;
  Pens &operator=(const Pens &) = delete;

  void windows(const std::vector<Window> &l) { // ours now
    if (!d_ || l == windows_) return;
    std::vector<Window> fresh;
    for (const Window w : l) if (std::find(windows_.begin(), windows_.end(), w) == windows_.end()) fresh.push_back(w);
    windows_ = l;
    for (const Window w : fresh) hear(w);
    XFlush(d_);
  }
  bool some() const { return !pens_.empty(); }
  // What they did since. all: also what the server knew before now, for a mouse's event that may be a pen's.
  void run(bool all = false) {
    if (!d_ || (all && pens_.empty())) return;
    if (all) XSync(d_, False);
    bool again = false;
    sized_ = false;
    while (XPending(d_)) {
      XEvent e;
      XNextEvent(d_, &e);
      XGenericEventCookie &c = e.xcookie;
      if (c.type != GenericEvent || c.extension != op_ || !XGetEventData(d_, &c)) continue;
      if (c.evtype == XI_HierarchyChanged) again = true;
      else if (c.evtype == XI_Motion || c.evtype == XI_ButtonPress || c.evtype == XI_ButtonRelease) did(*static_cast<XIDeviceEvent *>(c.data), c.evtype);
      XFreeEventData(d_, &c);
    }
    flush();
    if (again) look();
  }

private:
  struct Axis { int number = -1; double low = 0, high = 1, now = 0; };
  struct Pen { Axis x, y, p, tx, ty; bool eraser = false; int buttons = 0; };

  void close() {
    if (d_) XCloseDisplay(d_);
    d_ = nullptr;
  }
  static std::string lower(std::string s) {
    for (char &c : s) c = char(tolower(static_cast<unsigned char>(c)));
    return s;
  }
  void look() { // a tablet was put in; or a pen came near for the first time: libinput makes its device then
    const Atom pressure = XInternAtom(d_, "Abs Pressure", False), tiltX = XInternAtom(d_, "Abs Tilt X", False), tiltY = XInternAtom(d_, "Abs Tilt Y", False);
    std::map<int, Pen> was;
    was.swap(pens_);
    int n = 0;
    XIDeviceInfo *l = XIQueryDevice(d_, XIAllDevices, &n);
    for (int k = 0; l && k < n; k++) {
      const XIDeviceInfo &i = l[k];
      if (i.use != XISlavePointer && i.use != XIFloatingSlave) continue;
      const std::string name = lower(i.name);
      Pen p;
      bool finger = false, turns = false; // a touch pad has a pressure too, and moves the mouse along
      for (int c = 0; c < i.num_classes; c++) {
        if (i.classes[c]->type == XITouchClass) finger = true;
        if (i.classes[c]->type != XIValuatorClass) continue;
        const auto &v = *reinterpret_cast<XIValuatorClassInfo *>(i.classes[c]);
        if (v.number == 0 && v.mode != XIModeAbsolute) turns = true;
        if (v.number < 2) (v.number ? p.y : p.x) = {v.number, v.min, v.max, v.value};
        for (const auto &[atom, to] : {std::pair<Atom, Axis *>{pressure, &p.p}, {tiltX, &p.tx}, {tiltY, &p.ty}}) if (v.label == atom) *to = {v.number, v.min, v.max, v.value};
      }
      const bool is = any_.empty() ? p.p.number >= 0 && p.p.high > p.p.low && !finger && !turns && name.find("cursor") == name.npos : i.name == any_;
      if (!is) continue;
      p.eraser = name.find("eraser") != name.npos;
      if (const auto x = was.find(i.deviceid); x != was.end()) p.buttons = x->second.buttons;
      pens_[i.deviceid] = p;
    }
    if (l) XIFreeDeviceInfo(l);
    for (const Window w : windows_) hear(w);
    XFlush(d_);
  }
  void hear(Window w) {
    for (const auto &[id, p] : pens_) {
      unsigned char bits[XIMaskLen(XI_LASTEVENT)] = {};
      XISetMask(bits, XI_Motion), XISetMask(bits, XI_ButtonPress), XISetMask(bits, XI_ButtonRelease);
      XIEventMask m{id, sizeof bits, bits};
      // A window that went, or a pen: an error that would end the program.
      XSync(d_, False);
      const auto old = XSetErrorHandler([](Display *, XErrorEvent *) { return 0; });
      XISelectEvents(d_, w, &m, 1), XSync(d_, False);
      XSetErrorHandler(old);
    }
  }
  void did(const XIDeviceEvent &e, int type) {
    const auto x = pens_.find(e.deviceid);
    if (x == pens_.end()) return;
    Pen &p = x->second;
    const double *v = e.valuators.values;
    for (int k = 0; k < e.valuators.mask_len * 8; k++) {
      if (!XIMaskIsSet(e.valuators.mask, k)) continue;
      for (Axis *a : {&p.x, &p.y, &p.p, &p.tx, &p.ty}) if (a->number == k) a->now = *v;
      v++;
    }
    const int which = e.detail == 1 ? p.eraser ? 5 : 0 : e.detail == 3 ? 2 : -1, bit = which == 5 ? 32 : which == 0 ? 1 : 2;
    if (type != XI_Motion && which < 0) return; // as a page: its second button is the middle one, which a pen hasn't
    if (type == XI_ButtonPress) p.buttons |= bit;
    if (type == XI_ButtonRelease) p.buttons &= ~bit;
    PenSample s;
    s.ms = double(e.time), s.x = e.event_x, s.y = e.event_y, s.buttons = p.buttons;
    // Where the server says a pen is, is where the mouse was until then, one sample behind: its own numbers say it, scaled as the server does.
    if (!std::exchange(sized_, true)) {
      Window root;
      int x0, y0;
      unsigned border, depth;
      XGetGeometry(d_, DefaultRootWindow(d_), &root, &x0, &y0, &width_, &height_, &border, &depth);
    }
    const auto at = [](const Axis &a, double size) { return a.high > a.low ? (a.now - a.low) * (size - 1) / (a.high - a.low) : a.now; };
    if (p.x.number >= 0 && p.y.number >= 0 && width_ > 1 && height_ > 1) s.x = at(p.x, width_) - (e.root_x - e.event_x), s.y = at(p.y, height_) - (e.root_y - e.event_y);
    s.p = p.p.number >= 0 ? (p.p.now - p.p.low) / (p.p.high - p.p.low) : 0;
    s.tx = p.tx.number >= 0 ? p.tx.now : 0, s.ty = p.ty.number >= 0 ? p.ty.now : 0;
    if (type == XI_Motion) {
      if (e.event != moved_) flush();
      moved_ = e.event, moves_.push_back(s);
      return;
    }
    flush();
    said_(e.event, type == XI_ButtonPress ? Down : Up, {s}, which);
  }
  void flush() {
    if (!moves_.empty()) said_(moved_, Move, std::exchange(moves_, {}), -1);
  }

  Said said_;
  const std::string any_;
  Display *d_;
  int op_ = 0;
  unsigned width_ = 0, height_ = 0;
  bool sized_ = false;
  std::map<int, Pen> pens_; // by device
  std::vector<Window> windows_;
  Window moved_ = 0;
  std::vector<PenSample> moves_;
};

} // namespace td
