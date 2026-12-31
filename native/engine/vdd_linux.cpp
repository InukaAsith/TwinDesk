// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#ifdef __linux__
#include "vdd_linux.h"
#include "js.h"
#include "jstext.h"
#include "kdemoves.h"
#include "places.h"
#include "program.h"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <regex>
#include <unistd.h>

namespace td {

namespace {

// ---- today's own scripts, to the letter ----

const char *const kHelper = R"py(#!/bin/sh
# TwinDesk: makes a spare display output count as connected while Extend is on, and gives it back
# to the driver's detection after (the DRM connector's status). Run through pkexec: the polkit
# action org.twindesk.linux.connector lets the person at the computer do it without a password.
# Usage: twindesk-connector on|detect <connector, e.g. HDMI-A-2 or Virtual-2>
case "$1" in on|detect) ;; *) echo "usage: twindesk-connector on|detect <connector>" >&2; exit 2 ;; esac
case "$2" in ''|*[!A-Za-z0-9-]*) echo "bad connector name: $2" >&2; exit 2 ;; esac
for f in /sys/class/drm/card[0-9]-"$2"/status /sys/class/drm/card[0-9][0-9]-"$2"/status; do
  [ -f "$f" ] && { echo "$1" > "$f"; exit; }
done
echo "no connector $2" >&2
exit 1
)py";

const char *const kCheck = R"py(
import json, gi
r = {'mutter': False, 'displayconfig': False, 'pipewiresrc': False}
try:
    from gi.repository import Gio
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    has = lambda name: bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner',
        gi.repository.GLib.Variant('(s)', (name,)), None, 0, 3000, None).unpack()[0]
    r['mutter'] = has('org.gnome.Mutter.ScreenCast')
    r['displayconfig'] = has('org.gnome.Mutter.DisplayConfig')
    gi.require_version('Gst', '1.0')
    from gi.repository import Gst
    Gst.init(None)
    r['pipewiresrc'] = Gst.ElementFactory.find('pipewiresrc') is not None
except Exception:
    pass
print(json.dumps(r))
)py";

const char *const kKeep = R"py(
def kept(before, now):
    def real(state):
        ours = {m[0][0] for m in state[1] if m[0][1] == 'MetaVendor' or m[0][0].startswith('Meta-')}
        found = {}
        for (x, y, s, transform, primary, mons, p) in state[2]:
            conns = tuple(sorted(m[0] for m in mons if m[0] not in ours))
            if conns:
                found[conns] = (x, y, s, transform, bool(primary))
        return found, ours
    def modes(state):
        return {spec[0]: next((m for m in ms if m[6].get('is-current')), None) for (spec, ms, p) in state[1]}
    was, old = real(before)
    has, ours = real(now)
    # Everything moves together when the new one is put on the left: only then is there nothing to do.
    if not was or set(was) != set(has) or was == has or not (ours - old):
        return None
    wasmodes, hasmodes = modes(before), modes(now)
    physical = now[3].get('layout-mode', 1) == 2
    lms, right, top, scale = [], 0, 0, 1.0
    for conns, (x, y, s, transform, primary) in was.items():
        if any(not wasmodes.get(c) for c in conns):
            return None
        w, h = wasmodes[conns[0]][1], wasmodes[conns[0]][2]
        if transform in (1, 3, 5, 7):
            w, h = h, w
        right = max(right, x + (w if physical else int(round(w / s))))
        if primary:
            top, scale = y, s
        lms.append((x, y, s, transform, primary, [(c, wasmodes[c][0], {}) for c in conns]))
    for (x, y, s, transform, primary, mons, p) in now[2]:
        mine = [m[0] for m in mons if m[0] in ours and hasmodes.get(m[0])]
        if mine:
            w = hasmodes[mine[0]][1]
            same = physical or now[3].get('global-scale-required')
            use = scale if same else s
            lms.append((right, top, use, transform, False, [(c, hasmodes[c][0], {}) for c in mine]))
            right += w if physical else int(round(w / use))
    return lms
)py";

const char *const kVirtualA = R"py(
import json, sys, time
import gi
gi.require_version('Gst', '1.0')
from gi.repository import Gio, GLib, Gst
Gst.init(None)
w, h = int(sys.argv[1]), int(sys.argv[2])
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
def out(**k):
    print(json.dumps(k), flush=True)
def call(path, iface, method, args, ret=None):
    return bus.call_sync('org.gnome.Mutter.ScreenCast', path, iface, method, args, GLib.VariantType(ret) if ret else None, 0, 10000, None)
D = ('org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig', 'org.gnome.Mutter.DisplayConfig')
def layout():
    return bus.call_sync(*D, 'GetCurrentState', None, None, 0, 5000, None).unpack()
)py", *const kVirtualB = R"py(
def keep():
    # Not saved as the person's layout (method 1), and never a reason for Extend to fail.
    for i in range(5):
        try:
            now = layout()
            lms = kept(start, now)
            if not lms:
                return
            bus.call_sync(*D, 'ApplyMonitorsConfig', GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', (now[0], 1, lms, {})), None, 0, 10000, None)
            return
        except GLib.Error as e:
            if 'stale' not in e.message:
                sys.stderr.write('monitor layout: %s\n' % e.message)
                return
            time.sleep(0.3)
        except Exception as e:
            sys.stderr.write('monitor layout: %s\n' % e)
            return
def virtual_connectors():
    r = layout()
    found = {}
    for (x, y, scale, transform, primary, mons, props) in r[2]:
        for (conn, vendor, product, serial) in mons:
            if vendor == 'MetaVendor' or conn.startswith('Meta-'):
                found[conn] = {'name': conn, 'x': x, 'y': y, 'scale': scale}
    return found
try:
    start = layout()
    before = set(virtual_connectors())
    sess = call('/org/gnome/Mutter/ScreenCast', 'org.gnome.Mutter.ScreenCast', 'CreateSession', GLib.Variant('(a{sv})', ({},)), '(o)')[0]
    stream = call(sess, 'org.gnome.Mutter.ScreenCast.Session', 'RecordVirtual',
                  GLib.Variant('(a{sv})', ({'cursor-mode': GLib.Variant('u', 1), 'is-platform': GLib.Variant('b', True)},)), '(o)')[0]
except GLib.Error as e:
    out(error=e.message.split(': ')[-1])
    sys.exit(1)
loop = GLib.MainLoop()
state = {'pipe': None, 'tries': 0}
def fail(text):
    out(error=text)
    loop.quit()
def find():
    try:
        new = [m for c, m in virtual_connectors().items() if c not in before]
    except GLib.Error:
        new = []
    if new:
        keep()
        try:
            new = [m for c, m in virtual_connectors().items() if c not in before] or new
        except GLib.Error:
            pass
        out(monitor=new[0])
        return False
    state['tries'] += 1
    if state['tries'] > 40:
        fail('The virtual monitor didn’t appear')
        return False
    return True
def added(conn, sender, path, iface, sig, params):
    pipe = Gst.parse_launch('pipewiresrc path=%d always-copy=false ! video/x-raw,width=%d,height=%d,max-framerate=60/1 ! fakesink sync=false' % (params[0], w, h))
    b = pipe.get_bus()
    b.add_signal_watch()
    b.connect('message::error', lambda b, m: fail(m.parse_error()[0].message))
    pipe.set_state(Gst.State.PLAYING)
    state['pipe'] = pipe
    GLib.timeout_add(250, find)
bus.signal_subscribe('org.gnome.Mutter.ScreenCast', 'org.gnome.Mutter.ScreenCast.Stream', 'PipeWireStreamAdded', stream, None, 0, added)
bus.signal_subscribe('org.gnome.Mutter.ScreenCast', 'org.gnome.Mutter.ScreenCast.Session', 'Closed', sess, None, 0, lambda *a: (out(closed=True), loop.quit()))
GLib.io_add_watch(GLib.IOChannel.unix_new(0), GLib.PRIORITY_DEFAULT, GLib.IO_HUP | GLib.IO_ERR, lambda *a: loop.quit() or False)
call(sess, 'org.gnome.Mutter.ScreenCast.Session', 'Start', None)
loop.run()
if state['pipe']:
    state['pipe'].set_state(Gst.State.NULL)
try:
    call(sess, 'org.gnome.Mutter.ScreenCast.Session', 'Stop', None)
except GLib.Error:
    pass
)py";

const char *const kLayout = R"py(
import json, sys, time
from gi.repository import Gio, GLib
name, w, h = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
D = ('org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig', 'org.gnome.Mutter.DisplayConfig')
def current(monitors, conn):
    for (spec, modes, props) in monitors:
        if spec[0] == conn:
            return next((m for m in modes if m[6].get('is-current')), None)
def wanted(monitors):
    for (spec, modes, props) in monitors:
        if spec[0] == name:
            fits = [m for m in modes if m[1] == w and m[2] == h]
            return min(fits, key=lambda m: abs(m[3] - 60)) if fits else None
def apply():
    for i in range(30): # a monitor just connected reaches Mutter with the next screen change
        serial, monitors, logical, props = bus.call_sync(*D, 'GetCurrentState', None, None, 0, 5000, None).unpack()
        mode = wanted(monitors) if w else None
        if mode or not w:
            break
        time.sleep(0.1)
    if w and not mode:
        raise Exception('the desktop has no %d × %d mode for %s' % (w, h, name))
    physical = props.get('layout-mode', 1) == 2
    lms, right, top, scale = [], 0, 0, None
    for (x, y, s, transform, primary, mons, p) in logical:
        specs = [(m[0], current(monitors, m[0])) for m in mons if m[0] != name]
        specs = [(c, m) for (c, m) in specs if m]
        if not specs:
            continue
        cw, ch = specs[0][1][1], specs[0][1][2]
        if transform in (1, 3, 5, 7):
            cw, ch = ch, cw
        right = max(right, x + (cw if physical else int(round(cw / s))))
        if primary or scale is None:
            top, scale = y, s
        lms.append((x, y, s, transform, primary, [(c, m[0], {}) for (c, m) in specs]))
    if w:
        lms.append((right, top, scale or 1.0, 0, False, [(name, mode[0], {})]))
    bus.call_sync(*D, 'ApplyMonitorsConfig', GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', (serial, 1, lms, {})), None, 0, 10000, None)
try:
    for i in range(5): # the layout changed between reading and applying (Mutter's own hotplug layout): again
        try:
            apply()
            break
        except GLib.Error as e:
            if 'stale' not in e.message or i == 4:
                raise
            time.sleep(0.3)
    print(json.dumps({'ok': True}))
except Exception as e:
    print(json.dumps({'error': str(e).split(': ')[-1]}))
)py";

const char *const kPolicyA = R"xml(<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE policyconfig PUBLIC "-//freedesktop//DTD PolicyKit Policy Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/PolicyKit/1/policyconfig.dtd">
<policyconfig>
  <vendor>TwinDesk</vendor>
  <vendor_url>https://github.com/InukaAsith/TwinDesk</vendor_url>
  <action id="org.twindesk.linux.connector">
    <description>Switch a spare display output on for TwinDesk's Extend</description>
    <message>TwinDesk wants to switch a spare display output on or off</message>
    <defaults>
      <allow_any>auth_admin</allow_any>
      <allow_inactive>auth_admin</allow_inactive>
      <allow_active>yes</allow_active>
    </defaults>
    <annotate key="org.freedesktop.policykit.exec.path">)xml", *const kPolicyB = R"xml(</annotate>
  </action>
</policyconfig>
)xml";
const char *const kNvConf = "/etc/X11/xorg.conf.d/20-twindesk-nvidia.conf", *const kNvEdid = "/etc/X11/twindesk-virtual.edid", *const kDrm = "/sys/class/drm";
const char *const kSwitchedOff = "something on this computer switched it off again (in a virtual machine, its guest tools do that)";

std::string hex(const std::string &s) {
  std::string o;
  for (const unsigned char c : s) o += "0123456789abcdef"[c >> 4], o += "0123456789abcdef"[c & 15];
  return o;
}
std::string base64(const std::string &s) {
  static const char *const k = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string o;
  for (size_t i = 0; i < s.size(); i += 3) {
    uint32_t v = 0;
    for (size_t j = 0; j < 3; j++) v = v << 8 | (i + j < s.size() ? uint8_t(s[i + j]) : 0);
    for (int j = 0; j < 4; j++) o += i + size_t(j) > s.size() ? '=' : k[v >> (18 - 6 * j) & 63];
  }
  return o;
}
std::vector<std::string> linesOf(const std::string &t) {
  std::vector<std::string> l;
  size_t at = 0;
  for (size_t e; (e = t.find('\n', at)) != std::string::npos; at = e + 1) l.push_back(t.substr(at, e - at));
  l.push_back(t.substr(at));
  return l;
}
std::string dirOf(const std::string &p) { return p.substr(0, p.rfind('/')); }
double roundJs(double v) { return std::floor(v + 0.5); }
std::string num(double v) { return js::str(Json(v)); }
bool headless(const std::string &n) {
  static const std::string is = "HEADLESS-";
  return n.size() > is.size() && n.compare(0, is.size(), is) == 0 && std::all_of(n.begin() + long(is.size()), n.end(), [](unsigned char c) { return isalnum(c) || c == '-'; });
}
std::string afterCard(const std::string &n) { // "card1-HDMI-A-2" → "HDMI-A-2"; "": not one
  size_t k = 4;
  if (n.compare(0, 4, "card")) return "";
  while (k < n.size() && isdigit(uint8_t(n[k]))) k++;
  return k > 4 && k < n.size() && n[k] == '-' ? n.substr(k + 1) : "";
}

// VESA CVT reduced-blanking timings (what `cvt -r` prints) for an X mode of w × h at 60 Hz.
struct Cvt {
  double clock;
  int hd, hss, hse, ht, vd, vss, vse, vt;
};
Cvt cvtRB(int w, int h) {
  const int hd = w / 8 * 8;
  const double r = double(hd) / h;
  const auto near = [r](double a) { return std::fabs(r - a) < 0.02; };
  const int vSync = near(4.0 / 3) ? 4 : near(16.0 / 9) ? 5 : near(16.0 / 10) ? 6 : near(5.0 / 4) || near(15.0 / 9) ? 7 : 10;
  const double hPeriod = (1e6 / 60 - 460) / h; // µs, 460 µs minimum vertical blank
  const int vt = h + std::max(int(std::floor(460 / hPeriod)) + 1, 3 + vSync + 6), ht = hd + 160;
  return {std::floor(60.0 * ht * vt / 1e6 / 0.25) * 0.25, hd, hd + 48, hd + 80, ht, h, h + 3, h + 3 + vSync, vt};
}
std::string modeName(int w, int h) { return "TwinDesk_" + std::to_string(cvtRB(w, h).hd) + "x" + std::to_string(h); }

// A detailed timing descriptor (18 bytes) for w × h at 60 Hz.
std::string dtd(int w, int h) {
  const Cvt c = cvtRB(w, h);
  const int hb = c.ht - c.hd, vb = c.vt - c.vd, hso = c.hss - c.hd, hsw = c.hse - c.hss, vso = c.vss - c.vd, vsw = c.vse - c.vss, clk = int(roundJs(c.clock * 100));
  const int d[18] = {clk & 255, clk >> 8, c.hd & 255, hb & 255, (c.hd >> 8) << 4 | hb >> 8, c.vd & 255, vb & 255, (c.vd >> 8) << 4 | vb >> 8, hso & 255, hsw & 255, (vso & 15) << 4 | (vsw & 15),
    (hso >> 8) << 6 | (hsw >> 8) << 4 | (vso >> 4) << 2 | vsw >> 4, 530 & 255, 300 & 255, (530 >> 8) << 4 | 300 >> 8 /* 53 × 30 cm */, 0, 0, 0x1a /* digital separate sync, +hsync -vsync */};
  std::string o;
  for (const int b : d) o += char(b);
  return o;
}
std::string whole(std::string b) { // with its checksum
  int sum = 0;
  for (size_t k = 0; k < 127; k++) sum += uint8_t(b[k]);
  b[127] = char((256 - sum % 256) % 256);
  return b;
}
// TwinDesk's virtual screen as NVIDIA reads it (CustomEDID): EDID 1.4 with 1920 × 1080 preferred, 2560 × 1440, and a CTA
// extension with the 16:10 and Mac shapes.
std::string edid() {
  static const int sizes[][2] = {{1920, 1080}, {2560, 1440}, {1920, 1200}, {2560, 1600}, {1680, 1050}, {1440, 900}, {2560, 1664}, {1280, 720}};
  std::string b(128, '\0'), x(128, '\0');
  const auto put = [](std::string &to, size_t at, const std::string &s) { to.replace(at, s.size(), s); };
  put(b, 0, std::string("\x00\xff\xff\xff\xff\xff\xff\x00", 8));
  const int maker = 20 << 10 | 23 << 5 | 4; // "TWD"
  b[8] = char(maker >> 8), b[9] = char(maker & 255), b[10] = 1, b[12] = 1, b[16] = 1, b[17] = 36; // week 1 of 2026
  b[18] = 1, b[19] = 4, b[20] = char(0x80), b[21] = 53, b[22] = 30, b[23] = 120, b[24] = 2;
  put(b, 25, "\xee\x91\xa3\x54\x4c\x99\x26\x0f\x50\x54"); // sRGB
  put(b, 38, std::string(16, '\1')); // no standard timings
  put(b, 54, dtd(sizes[0][0], sizes[0][1])), put(b, 72, dtd(sizes[1][0], sizes[1][1]));
  put(b, 90, std::string("\0\0\0\xfc\0TwinDesk\n    ", 18));
  put(b, 108, std::string("\0\0\0\xfd\0\x32\x4b\x1e\xa0\x1e\x01\x0a\x20\x20\x20\x20\x20\x20", 18)); // ranges: 50–75 Hz, ≤ 300 MHz
  b[126] = 1;
  x[0] = 2, x[1] = 3, x[2] = 4;
  for (size_t k = 2; k < 8; k++) put(x, 4 + (k - 2) * 18, dtd(sizes[k][0], sizes[k][1]));
  return whole(b) + whole(x);
}
bool ours(const std::string &e) { static const std::string name = hex("TwinDesk"); return e.find(name) != std::string::npos; }

} // namespace

std::vector<Vdd::File> Vdd::files(const Here &h) { return {{h.helper, 0755, kHelper}, {h.policy, 0644, kPolicyA + h.helper + kPolicyB}}; }
std::map<std::string, std::string> Vdd::scripts() { return {{"KEEP", kKeep}, {"VIRTUAL", std::string(kVirtualA) + kKeep + kVirtualB}}; }

Vdd::Vdd(Clock &clock, Here here, Hooks hooks) : clock_(clock), here_(std::move(here)), on_(std::move(hooks)),
  // setup: X11 with a spare output, the helper missing (Install); removable: Install put it there
  state_({{"checked", false}, {"installed", false}, {"on", false}, {"busy", ""}, {"message", ""}, {"kind", ""}, {"setup", false}, {"removable", false}}) {}
Vdd::~Vdd() {
  *alive_ = false;
  if (proc_) proc_->end();
}

void Vdd::set(std::initializer_list<std::pair<const char *, Json>> l) {
  for (const auto &[k, v] : l) state_.set(k, v);
  if (on_.change) on_.change();
}

void Vdd::join(PcScreen::Hooks &h) {
  h.virtualState = [this] { return PcScreen::Virtual{state_["installed"].yes(), state_["checked"].yes(), kind(), on(), mon_}; };
  h.addMode = [this](int w, int ht) { return addMode(w, ht); };
  h.virtualOn = [this](bool on, Found fn) { setOn(on, [fn](bool, std::optional<Monitor> m) { fn(std::move(m)); }); };
  h.virtualFind = [this](Found fn) { find(std::move(fn)); };
  h.virtualSize = [this](const Monitor &, int w, int ht, Next fn) { setMode(w, ht, [fn](std::optional<Monitor>) { fn(); }); };
}

// ---- asking ----

// An X error's own line (BadMatch, BadName…) says more than xrandr's last line (the serial number).
void Vdd::run(std::vector<std::string> command, std::function<void(const std::string &)> ok, Wrong wrong, int ms) {
  on_.run(command, ms, safe([ok, wrong](const Answer &a) {
    if (a.ok) return ok(a.out);
    const auto l = linesOf(js::trim(a.err));
    const auto x = std::find_if(l.begin(), l.end(), [](const std::string &s) { return s.compare(0, 7, "X Error") == 0; });
    wrong({js::trim(x == l.end() ? l.back() : *x), a.code});
  }));
}
void Vdd::trying(std::vector<std::string> command, Next then) {
  run(std::move(command), [then](const std::string &) { then(); }, [then](const Fault &) { then(); });
}

// `xrandr --verbose`: outputs with their state, geometry (physical px), DRM connector id and how many CRTCs could drive them
// (none: the output can't come on at all). probe: X looks at every port again first; without it, what X last saw. A probe
// at start blanked every monitor for a moment on NVIDIA, and the desktop, told the screens changed, applied its saved layout.
void Vdd::outputs(bool probe, std::function<void(const Outputs &)> ok, Wrong wrong) {
  run(probe ? std::vector<std::string>{"xrandr", "--verbose"} : std::vector<std::string>{"xrandr", "--current", "--verbose"}, [ok](const std::string &text) {
    static const std::regex head("^(\\S+) (connected|disconnected)( primary)?(?: (\\d+)x(\\d+)\\+(-?\\d+)\\+(-?\\d+))?"), mode("^  (\\d+)x(\\d+)i? \\(0x[0-9a-f]+\\)"), id("^\\s+CONNECTOR_ID:\\s*(\\d+)"), crtcs("^\\s+CRTCs:(.*)$");
    Outputs list;
    const auto digits = [](const std::string &s) { return s.size() == 34 && s[0] == '\t' && s[1] == '\t' && s.find_first_not_of("0123456789abcdef", 2) == std::string::npos; };
    for (const std::string &line : linesOf(text)) {
      std::smatch m;
      if (!line.empty() && !isspace(uint8_t(line[0])) && std::regex_search(line, m, head)) {
        Output o;
        const auto n = [&](size_t k) { return m[k].matched ? strtod(m[k].str().c_str(), nullptr) : 0.0; };
        o.name = m[1], o.connected = m[2] == "connected", o.primary = m[3].matched, o.active = m[4].matched;
        o.width = n(4), o.height = n(5), o.x = n(6), o.y = n(7);
        list.push_back(std::move(o));
      }
      if (list.empty()) continue;
      Output &o = list.back();
      const bool is = digits(line);
      if (is && o.inEdid) o.edid += js::trim(line);
      o.inEdid = line.compare(0, 6, "\tEDID:") == 0 || (o.inEdid && is);
      if (std::regex_search(line, m, mode)) o.modes.emplace_back(atoi(m[1].str().c_str()), atoi(m[2].str().c_str()));
      if (line.find("CONNECTOR_ID:") != std::string::npos && std::regex_search(line, m, id)) o.id = atoi(m[1].str().c_str());
      if (line.find("CRTCs:") != std::string::npos && std::regex_search(line, m, crtcs)) {
        const std::string all = m[1];
        o.crtcs = 0;
        for (size_t k = 0; k < all.size(); k++) o.crtcs += !isspace(uint8_t(all[k])) && (!k || isspace(uint8_t(all[k - 1])));
      }
    }
    ok(list);
  }, std::move(wrong));
}

// Sway's outputs in the same shape.
void Vdd::swayOutputs(std::function<void(const Outputs &)> ok, Wrong wrong) {
  run({"swaymsg", "-t", "get_outputs", "-r"}, [ok, wrong](const std::string &text) {
    Json list;
    if (!Json::parse(text, list)) return wrong({"swaymsg didn’t answer"});
    Outputs all;
    for (const Json &o : list.list()) {
      const Json &r = o["rect"], &m = o["current_mode"];
      Output x;
      x.name = o["name"].s(), x.active = js::truthy(o["active"]), x.x = r["x"].num(), x.y = r["y"].num(), x.width = r["width"].num(), x.height = r["height"].num();
      x.modeWidth = m["width"].num(), x.modeHeight = m["height"].num();
      if (x.modeWidth == 0) x.modeWidth = x.width;
      if (x.modeHeight == 0) x.modeHeight = x.height;
      all.push_back(std::move(x));
    }
    ok(all);
  }, wrong);
}

void Vdd::waitFor(std::function<void(std::function<void(bool)>)> look, int ms, std::function<void(bool)> then) {
  const int64_t end = clock_.now() + ms;
  const auto again = std::make_shared<Next>();
  *again = [this, look, end, then, weak = std::weak_ptr<Next>(again)] {
    look([this, end, then, me = weak.lock()](bool yes) {
      if (yes || clock_.now() > end) return then(yes);
      clock_.after(150, safe([me] { (*me)(); }));
    });
  };
  (*again)();
}
void Vdd::waitFound(int ms, Found then) {
  const auto got = std::make_shared<std::optional<Monitor>>();
  waitFor([this, got](std::function<void(bool)> say) { find([got, say](std::optional<Monitor> m) { *got = std::move(m), say(got->has_value()); }); }, ms, [got, then](bool) { then(*got); });
}

// Our screen must never be the main monitor (#22): the desktop (KDE's KScreen, the login layout with NVIDIA's forced output)
// can make a new monitor primary, which moves the panel and new windows onto a screen only the other device shows. Primary
// back on the monitor that was, else the leftmost other one that's on. Not on GNOME: Mutter's layout keeps its own.
void Vdd::keepPrimary(const std::string &mine, const std::string &was, Next then) {
  outputs(false, [=](const Outputs &outs) {
    if (std::none_of(outs.begin(), outs.end(), [&](const Output &o) { return o.name == mine && o.primary; })) return then();
    const Output *back = nullptr;
    for (const Output &o : outs) if (!back && o.active && o.name != mine && o.name == was) back = &o;
    if (!back) for (const Output &o : outs) if (o.active && o.name != mine && (!back || o.x < back->x || (o.x == back->x && o.y < back->y))) back = &o;
    if (!back) return then();
    run({"xrandr", "--output", back->name, "--primary"}, [then](const std::string &) { then(); }, [this, then](const Fault &f) { say("primary " + f.message), then(); });
  }, [then](const Fault &) { then(); });
}

// ---- what's here ----

// The helper's files are there, and the same as this version's.
bool Vdd::helperReady() const {
  if (!on_.there(here_.helper) || !on_.there(here_.policy)) return false;
  const auto has = on_.read(here_.helper);
  if (!has) return false;
  const auto norm = [](const std::string &s) {
    std::string t, o;
    bool cut = false;
    for (const std::string &l : linesOf(s)) { // the first line of the "#!…sh" kind goes
      const size_t sh = l.compare(0, 2, "#!") ? std::string::npos : l.rfind("sh");
      const bool now = !cut && sh != std::string::npos && sh >= 2;
      t += (now ? l.substr(sh + 2) : l) + "\n", cut |= now;
    }
    for (const char c : t) {
      if (isspace(uint8_t(c))) { if (o.empty() || o.back() != ' ') o += ' '; }
      else o += c == '"' ? '\'' : c;
    }
    return js::trim(o);
  };
  return norm(*has) == norm(kHelper);
}

// The kernel's name for an X output (what the helper takes): the connector with its CONNECTOR_ID, else the same name
// (kernels without connector_id in sysfs).
std::string Vdd::connectorName(const Output &o) const {
  for (const std::string &n : on_.names(kDrm)) {
    const std::string name = afterCard(n);
    if (name.empty() || !o.id) continue;
    const auto id = on_.read(std::string(kDrm) + "/" + n + "/connector_id");
    if (!id) break; // no ids
    if (js::trim(*id) == std::to_string(o.id)) return name;
  }
  return o.name;
}

// The output has a kernel connector the helper can switch: one X knows by its CONNECTOR_ID. NVIDIA's own driver names its
// X outputs itself, gives them none and does its own detection, so a name that happens to match is another port.
bool Vdd::hasConnector(const Output &o) const {
  if (!o.id) return false;
  const std::string name = connectorName(o);
  for (const std::string &n : on_.names(kDrm)) {
    const std::string after = afterCard(n);
    if ((after.empty() ? n : after) == name && on_.there(std::string(kDrm) + "/" + n + "/status")) return true;
  }
  return false;
}
Vdd::Outputs Vdd::spareOf(const Outputs &all) const {
  Outputs l;
  for (const Output &o : all) if (!o.connected && o.crtcs > 0 && hasConnector(o)) l.push_back(o);
  return l;
}

// NVIDIA's ports from the X server's log: which are connected, and a free DisplayPort one for us (each DisplayPort connector
// also shows as the TMDS port after it, too slow for big screens: neither of the pair may be in use).
Vdd::Ports Vdd::nvPorts() const {
  static const std::regex port("NVIDIA\\(GPU-\\d+\\): (?:.*\\()?(DFP-\\d+)\\)?: (connected|disconnected|Internal (\\w+))");
  std::string text;
  for (const std::string &f : {here_.home + "/.local/share/xorg/Xorg.0.log", std::string("/var/log/Xorg.0.log")}) {
    const auto t = on_.read(f);
    if (t && t->find("NVIDIA(") != std::string::npos) { text = *t; break; }
  }
  std::vector<std::pair<std::string, std::string>> state, kind; // in the log's order
  const auto put = [](auto &l, const std::string &k, const std::string &v) {
    for (auto &x : l) if (x.first == k) return void(x.second = v);
    l.emplace_back(k, v);
  };
  const auto get = [](const auto &l, const std::string &k) { for (const auto &x : l) if (x.first == k) return x.second; return std::string(); };
  for (const std::string &line : linesOf(text)) {
    std::smatch m;
    if (line.find("NVIDIA(GPU-") == std::string::npos || line.size() > 2000 || !std::regex_search(line, m, port)) continue;
    if (m[3].matched) put(kind, m[1], m[3]);
    else put(state, m[1], m[2]);
  }
  Ports p;
  for (const auto &[k, v] : state) if (v == "connected") p.connected.push_back(k);
  int best = -1;
  for (const auto &[k, v] : kind) {
    const int n = atoi(k.c_str() + 4);
    if (v == "DisplayPort" && get(state, k) != "connected" && get(state, "DFP-" + std::to_string(n + 1)) != "connected" && n > best) best = n, p.pick = k;
  }
  return p;
}

// Can this desktop make a virtual monitor? Checked at start (and gives back an output a crash left on), after Install and Remove.
void Vdd::check(Next then) {
  const Next done = then ? then : [] {};
  if (!here_.wayland) return checkX(done);
  // Sway can add a headless output at runtime; its screen is then picked through the portal like any other. No
  // Python/GStreamer needed for the monitor itself.
  if (here_.swaySock.empty()) return checkMutter(done);
  run({"swaymsg", "-t", "get_version"}, [this, done](const std::string &) {
    const auto set = [this, done] { this->set({{"checked", true}, {"kind", "sway"}, {"hint", ""}, {"installed", true}, {"message", ""}}), done(); };
    if (!on()) swayLeftover(set);
    else set();
  }, [this, done](const Fault &f) { say("swaymsg probe failed: " + f.message), checkMutter(done); });
}
void Vdd::checkMutter(Next done) {
  const auto none = [this, done] { set({{"checked", true}, {"installed", false}, {"message", "Extend needs Python 3 with GObject (python3-gi)"}}), done(); };
  run({"python3", "-c", kCheck}, [this, done, none](const std::string &text) {
    Json r;
    if (!Json::parse(text, r)) return none();
    const bool mutter = js::truthy(r["mutter"]), src = js::truthy(r["pipewiresrc"]);
    set({{"checked", true}, {"kind", "mutter"}, {"hint", ""}, {"installed", mutter && src},
      {"message", !mutter ? "Extend on Wayland needs GNOME (its virtual monitors)" : !src ? "Extend needs GStreamer’s PipeWire plugin (gstreamer1.0-pipewire)" : ""}});
    done();
  }, [none](const Fault &) { none(); });
}
void Vdd::checkX(Next done) {
  const auto then = [this, done](bool gnome) {
    gnome_ = gnome;
    const Next look = [this, done] {
      outputs(false, [this, done](const Outputs &outs) { // at start: no probe (X saw the ports at login)
        std::vector<std::string> left; // older versions' mode on a spare output
        for (const Output &o : outs) if (o.active && !o.connected) left.push_back(o.name);
        offAsked(left);
        const bool spare = !spareOf(outs).empty() || (on() && !output_.empty()), nvidia = on_.there("/sys/module/nvidia_drm");
        if (!spare && nvidia && std::none_of(outs.begin(), outs.end(), [](const Output &o) { return o.id != 0; })) return nvCheck(outs, done);
        const bool ready = helperReady();
        set({{"checked", true}, {"kind", "xrandr"}, {"hint", ""}, {"installed", spare && ready}, {"setup", spare && !ready}, {"removable", ready && !here_.packaged}, // the .deb's own files stay
          {"message", spare ? "" : nvidia ? "NVIDIA’s driver doesn’t let TwinDesk add a monitor on X11. Extend works on GNOME with Wayland, or with the open-source driver" : "Your graphics driver has no spare output for a virtual monitor"}});
        done();
      }, [this, done](const Fault &f) { set({{"checked", true}, {"installed", false}, {"message", "Couldn’t check the monitors: " + f.message}}), done(); });
    };
    if (!on()) xLeftover(look);
    else look();
  };
  run({"python3", "-c", kCheck}, [then](const std::string &t) { Json r; then(Json::parse(t, r) && r["displayconfig"].yes()); }, [then](const Fault &) { then(false); });
}

// Our screens found on at start (the desktop's login layout, an older version's mode), to switch off: asked first, not done by
// itself (each is a mode change, and on NVIDIA that blanks every monitor for a moment). Leave it on: not asked again until
// TwinDesk starts again. Off only if Extend didn't take it meanwhile.
void Vdd::offAsked(std::vector<std::string> names) {
  names.erase(std::remove_if(names.begin(), names.end(), [this](const std::string &n) { return declined_.count(n) != 0; }), names.end());
  if (names.empty() || asking_) return;
  asking_ = true;
  std::string all;
  for (const std::string &n : names) all += (all.empty() ? "" : ", ") + n;
  on_.ask("Switch off TwinDesk’s extra screen?",
    "TwinDesk’s extra screen for Extend is on (" + all + "), so windows can end up on a screen nobody sees until Extend is on. Switching it off makes your monitors go black for a moment.",
    safe([this, names](bool off) {
      if (off) return offEach(std::make_shared<std::vector<std::string>>(names), 0);
      declined_.insert(names.begin(), names.end());
      asking_ = false;
    }));
}
void Vdd::offEach(std::shared_ptr<std::vector<std::string>> names, size_t k) {
  while (k < names->size() && on() && (*names)[k] == output_) k++;
  if (k >= names->size()) return void(asking_ = false);
  trying({"xrandr", "--output", (*names)[k], "--off"}, [this, names, k] { offEach(names, k + 1); });
}

// Mutter reads an output's modes as it comes on: on GNOME a new size means off and on again. Sway's change in place (setMode).
bool Vdd::addMode(int w, int h) {
  const bool changed = w_ != w || h_ != h;
  w_ = w, h_ = h;
  return changed && on() && (kind() == "mutter" || gnome_);
}

// NVIDIA (X11): our screen in its configuration (Install), live once X read it (after logging in).
void Vdd::nvCheck(const Outputs &outs, Next done) {
  const auto o = std::find_if(outs.begin(), outs.end(), [](const Output &x) { return x.connected && ours(x.edid); });
  const bool has = o != outs.end(), conf = on_.there(kNvConf);
  const Next then = [this, has, conf, done] {
    const bool pick = !conf && !has && !nvPorts().pick.empty();
    set({{"checked", true}, {"kind", "nvidia"}, {"installed", has}, {"setup", pick}, {"removable", conf},
      {"hint", has ? (conf ? "Installed. Adds the extra screen for Extend." : "Removed. Log out and back in to finish.") : conf ? "Log out and back in once to finish installing."
        : "NVIDIA’s driver needs the extra screen in its settings. Install asks for your password once, then log out and back in. If you later plug a monitor into another port, install again."},
      {"message", has ? (conf ? "" : "Removed: log out and back in to finish") : conf ? "Log out and back in once to finish adding the extra screen for Extend"
        : pick ? "" : "NVIDIA’s driver doesn’t let TwinDesk add a monitor on X11, and this card has no free DisplayPort port for one"}});
    done();
  };
  if (!has || !o->active || on()) return then();
  // The desktop's login layout may have made it the main monitor.
  keepPrimary(o->name, "", [this, name = o->name, then] { offAsked({name}), then(); });
}

// ---- on and off ----

// One at a time: Extend switched off and straight back on (a viewer restarting it) must not meet halfway.
void Vdd::setOn(bool on, std::function<void(bool, std::optional<Monitor>)> done) {
  turns_.push_back([this, on, done] {
    turn(on, [this, done](bool ok, std::optional<Monitor> m) {
      turning_ = false;
      const auto alive = alive_;
      done(ok, std::move(m));
      if (*alive) next();
    });
  });
  next();
}
void Vdd::next() {
  if (turning_ || turns_.empty()) return;
  turning_ = true;
  const Next f = std::move(turns_.front());
  turns_.pop_front();
  f();
}
void Vdd::turn(bool to, std::function<void(bool, std::optional<Monitor>)> done) {
  if (!state_["installed"].yes()) return done(false, {});
  const Wrong wrong = [this, to, done](const Fault &f) {
    mon_.reset();
    set({{"on", false}, {"message", (to ? "Couldn’t add the virtual monitor: " : "Couldn’t remove the virtual monitor: ") + f.message}});
    done(false, {});
  };
  const std::string k = kind();
  if (to) {
    const Found ok = [this, done](std::optional<Monitor> m) { set({{"on", true}, {"message", ""}}), done(true, std::move(m)); };
    return k == "mutter" ? mutterOn(ok, wrong) : k == "sway" ? swayOn(ok, wrong) : k == "nvidia" ? nvOn(ok, wrong) : xOn(ok, wrong);
  }
  const Next off = [this, done] { mon_.reset(), set({{"on", false}}), done(true, {}); };
  if (k == "mutter") mutterOff(), off();
  else if (k == "sway") swayOff(off);
  else if (k == "nvidia") trying({"xrandr", "--output", output_, "--off"}, off);
  else xOff(off, wrong);
}

// Our NVIDIA screen on, at the size nearest the other screen's shape, right of the others.
void Vdd::nvOn(Found ok, Wrong wrong) {
  outputs(true, [=](const Outputs &outs) {
    const auto o = std::find_if(outs.begin(), outs.end(), [](const Output &x) { return x.connected && ours(x.edid); });
    if (o == outs.end()) return wrong({"log out and back in once to finish installing"});
    const double want = double(w_) / h_;
    auto modes = o->modes;
    std::stable_sort(modes.begin(), modes.end(), [&](const auto &a, const auto &b) {
      const double x = std::fabs(double(a.first) / a.second - want), y = std::fabs(double(b.first) / b.second - want);
      return x != y ? x < y : std::abs(a.first - w_) < std::abs(b.first - w_);
    });
    if (modes.empty()) return wrong({"the extra screen has no sizes"});
    output_ = o->name;
    const Output *main = nullptr;
    for (const Output &x : outs) if (!main && x.primary && x.active && x.name != o->name) main = &x;
    if (!main) for (const Output &x : outs) if (x.active && x.name != o->name && (!main || x.x + x.width > main->x + main->width)) main = &x;
    std::vector<std::string> c{"xrandr", "--output", o->name, "--mode", std::to_string(modes[0].first) + "x" + std::to_string(modes[0].second)};
    if (main) c.insert(c.end(), {"--right-of", main->name});
    run(c, [=, name = o->name, was = main ? main->name : ""](const std::string &) {
      waitFound(5000, [=](std::optional<Monitor> m) {
        if (!m) return wrong({"the desktop didn’t switch it on"});
        keepPrimary(name, was, [ok, m] { ok(m); });
      });
    }, wrong);
  }, wrong);
}

void Vdd::mutterOn(Found ok, Wrong wrong) {
  mutterOff();
  struct Wait {
    bool settled = false;
    int timer = 0;
  };
  const auto w = std::make_shared<Wait>();
  const auto fail = [=](const std::string &why) {
    if (std::exchange(w->settled, true)) return;
    clock_.cancel(w->timer);
    mutterOff();
    wrong({why});
  };
  w->timer = clock_.after(20000, safe([fail] { fail("it took too long"); }));
  const auto mine = std::make_shared<std::weak_ptr<Process>>();
  proc_ = on_.start({"python3", "-c", std::string(kVirtualA) + kKeep + kVirtualB, std::to_string(w_), std::to_string(h_)}, safe([=, w0 = w_, h0 = h_](const std::string &line) {
    Json m;
    if (!Json::parse(line, m)) return;
    if (js::truthy(m["monitor"])) {
      const Json &x = m["monitor"];
      const double s = x["scale"].num() == 0 ? 1 : x["scale"].num();
      mon_ = Monitor{x["name"].s(), x["x"].num(), x["y"].num(), roundJs(w0 / s), roundJs(h0 / s)};
      if (std::exchange(w->settled, true)) return;
      clock_.cancel(w->timer);
      ok(mon_);
    } else if (js::truthy(m["error"])) fail(js::str(m["error"]));
  }), safe([=] {
    const auto p = mine->lock();
    if (!p || proc_ != p) return;
    proc_.reset();
    if (on()) mon_.reset(), set({{"on", false}, {"message", "The virtual monitor went away"}});
    fail("the virtual monitor stopped"); // while one was asked for
  }));
  *mine = proc_;
}
void Vdd::mutterOff() {
  if (const auto p = std::exchange(proc_, nullptr)) p->end(), clock_.after(3000, [p] { p->kill(); });
}

// Sway: a headless output at the wanted size, right of the others; removed when Extend is off.
void Vdd::swayOn(Found ok, Wrong wrong) {
  swayOff([=] { swayOutputs([=](const Outputs &had) {
    std::set<std::string> before;
    double right = 0;
    for (const Output &o : had) {
      before.insert(o.name);
      if (o.active) right = std::max(right, o.x + o.width);
    }
    run({"swaymsg", "create_output"}, [=](const std::string &) {
      const auto name = std::make_shared<std::string>();
      waitFor([=](std::function<void(bool)> say) {
        swayOutputs([=](const Outputs &l) {
          for (const Output &o : l) if (name->empty() && !before.count(o.name) && headless(o.name)) *name = o.name;
          say(!name->empty());
        }, [say](const Fault &) { say(false); });
      }, 5000, [=](bool) {
        if (name->empty()) return wrong({"the virtual monitor didn’t appear"});
        output_ = *name;
        const Wrong undo = [=](const Fault &f) { swayOff([wrong, f] { wrong(f); }); };
        on_.write(swayMarkFile(), Json({{"output", *name}, {"swaySock", here_.swaySock}}).text());
        run({"swaymsg", "output " + *name + " mode --custom " + std::to_string(w_) + "x" + std::to_string(h_)}, [=](const std::string &) {
          trying({"swaymsg", "output " + *name + " pos " + num(right) + " 0"}, [=] {
            waitFound(5000, [=](std::optional<Monitor> m) {
              if (!m) return undo({"the virtual monitor didn’t appear"});
              ok(m);
            });
          });
        }, undo);
      });
    }, wrong);
  }, wrong); });
}
void Vdd::swayOff(Next then) {
  const std::string out = output_;
  const auto over = [this, then](bool cleared) {
    output_.clear();
    if (cleared) on_.remove(swayMarkFile());
    then();
  };
  if (out.empty()) return over(true);
  run({"swaymsg", "output " + out + " unplug"}, [over](const std::string &) { over(true); }, [=](const Fault &f) {
    // The mark goes only if the output is genuinely gone; otherwise it's kept for the next start.
    const auto look = [=](bool cleared) {
      if (!cleared) say("sway unplug " + f.message);
      over(cleared);
    };
    swayOutputs([=](const Outputs &l) { look(std::none_of(l.begin(), l.end(), [&](const Output &o) { return o.name == out; })); }, [look](const Fault &) { look(false); });
  });
}
// A headless output an earlier crash left on (only the one marked by us in this Sway session).
void Vdd::swayLeftover(Next then) {
  Json m;
  const auto t = on_.read(swayMarkFile());
  if (!t || !Json::parse(*t, m) || m["output"].kind() != Json::String || !headless(m["output"].s())) return then();
  if (js::truthy(m["swaySock"]) && !here_.swaySock.empty() && !m["swaySock"].is(here_.swaySock.c_str())) return on_.remove(swayMarkFile()), then(); // from a previous session
  output_ = m["output"].s();
  swayOff(then);
}

// X11: a spare output given our mode, forced connected and placed right of the others.
void Vdd::xOn(Found ok, Wrong wrong) {
  outputs(true, [=](const Outputs &outs) {
    const Outputs spare = spareOf(outs);
    if (spare.empty()) return wrong({"no spare output"});
    const auto was = std::find_if(spare.begin(), spare.end(), [this](const Output &o) { return o.name == output_; });
    const Output out = was == spare.end() ? spare[0] : *was;
    output_ = out.name;
    const int w = w_, h = h_;
    xAddMode(w, h, [=](const std::string &name) { // before it comes on: Mutter reads its modes then
      mode_ = name;
      const Wrong undo = [=](const Fault &f) { xOff([wrong, f] { wrong(f); }, [wrong, f](const Fault &) { wrong(f); }); };
      const std::string kernel = connectorName(out);
      force("on", kernel, [=] {
        connector_ = connectorName(out); // forced: given back by xOff, or after a crash (xLeftover)
        mark();
        // `xrandr --verbose` also makes the X server look at the outputs again (and tell Mutter).
        waitFor([=](std::function<void(bool)> say) {
          outputs(true, [=](const Outputs &l) { say(std::any_of(l.begin(), l.end(), [this](const Output &o) { return o.name == output_ && o.connected; })); }, [say](const Fault &) { say(false); });
        }, 5000, [=](bool yes) {
          if (!yes) return undo({output_ + " didn’t come on"});
          xPlace(w, h, [=] {
            waitFound(5000, [=](std::optional<Monitor> m) {
              if (!m) return undo({"the desktop didn’t switch " + output_ + " on"});
              // Something else may switch it straight back off: a virtual machine's guest tools keep its screens as the
              // host shows them (Parallels Tools does, within a second).
              clock_.after(1500, safe([=] {
                look([=](std::optional<Monitor> still) {
                  if (!still) return undo({kSwitchedOff});
                  ok(still);
                }, undo);
              }));
            });
          }, undo);
        });
      }, undo);
    }, wrong);
  }, wrong);
}

// Our mode of w × h on our output (made if needed).
void Vdd::xAddMode(int w, int h, std::function<void(const std::string &)> ok, Wrong wrong) {
  const Cvt t = cvtRB(w, h);
  const std::string name = modeName(w, h);
  char clock[32];
  snprintf(clock, sizeof clock, "%.2f", t.clock);
  std::vector<std::string> c{"xrandr", "--newmode", name, clock};
  for (const int v : {t.hd, t.hss, t.hse, t.ht, t.vd, t.vss, t.vse, t.vt}) c.push_back(std::to_string(v));
  c.insert(c.end(), {"+hsync", "-vsync"});
  const Next add = [=] { trying({"xrandr", "--addmode", output_, name}, [ok, name] { ok(name); }); }; // already added
  run(c, [add](const std::string &) { add(); }, [add, wrong](const Fault &f) {
    std::string low = f.message;
    for (char &x : low) x = char(tolower(uint8_t(x)));
    if (low.find("already exists") == std::string::npos && low.find("badname") == std::string::npos) return wrong(f);
    add();
  });
}

// Our output on in mode_ (w × h), right of the other monitors.
void Vdd::xPlace(int w, int h, Next ok, Wrong wrong) {
  if (gnome_) return layout(cvtRB(w, h).hd, h, ok, wrong);
  outputs(true, [=](const Outputs &outs) {
    const Output *main = nullptr;
    for (const Output &o : outs) if (!main && o.primary && o.active && o.name != output_) main = &o;
    for (const Output &o : outs) if (!main && o.connected && o.active && o.name != output_) main = &o;
    std::vector<std::string> c{"xrandr", "--output", output_, "--mode", mode_};
    if (main) c.insert(c.end(), {"--right-of", main->name});
    run(c, [=, was = main ? main->name : ""](const std::string &) { keepPrimary(output_, was, ok); }, wrong);
  }, wrong);
}

// Our output off, back to the driver's detection (disconnected) and our mode gone.
void Vdd::xOff(Next ok, Wrong wrong) {
  if (output_.empty()) return ok();
  const Next end = [=] {
    connector_.clear(), mode_.clear();
    on_.remove(markFile());
    ok();
  };
  const Next modes = [=] {
    if (mode_.empty()) return end();
    trying({"xrandr", "--delmode", output_, mode_}, [=] { trying({"xrandr", "--rmmode", mode_}, end); });
  };
  const Next back = [=] {
    if (connector_.empty()) return modes();
    force("detect", connector_, modes, wrong);
  };
  if (gnome_) layout(0, 0, back, [back](const Fault &) { back(); });
  else trying({"xrandr", "--output", output_, "--off"}, back);
}

// An output a crash (or a quit before it was given back) left forced on.
void Vdd::xLeftover(Next then) {
  Json m;
  const auto t = on_.read(markFile());
  if (!t || !Json::parse(*t, m) || m["output"].kind() != Json::String || m["connector"].kind() != Json::String) return then();
  output_ = m["output"].s(), connector_ = m["connector"].s(), mode_ = m["mode"].s();
  xOff(then, [=](const Fault &f) { say("leftover " + m["output"].s() + " " + f.message), then(); });
}
void Vdd::mark() { on_.write(markFile(), Json({{"output", output_}, {"connector", connector_}, {"mode", mode_}}).text()); }

// The helper through pkexec: no prompt for the person at the computer (the polkit action).
void Vdd::force(const std::string &state, const std::string &connector, Next ok, Wrong wrong) {
  run({"pkexec", here_.helper, state, connector}, [ok](const std::string &) { ok(); }, [wrong](const Fault &f) {
    wrong({f.code == 126 ? "the password prompt was closed" : f.code == 127 ? "not allowed to switch the output" : f.message});
  }, 60000);
}

// GNOME: our output on at w × h (or off, w 0) through Mutter.
void Vdd::layout(int w, int h, Next ok, Wrong wrong) {
  run({"python3", "-c", kLayout, output_, std::to_string(w), std::to_string(h)}, [ok, wrong](const std::string &out) {
    Json r;
    Json::parse(linesOf(js::trim(out)).back(), r);
    if (!js::truthy(r["ok"])) return wrong({js::truthy(r["error"]) ? js::str(r["error"]) : "the desktop didn’t answer"});
    ok();
  }, wrong, 20000);
}

// ---- Install and Remove ----

// X11: the helper and its polkit action, once (pkexec asks for the password). NVIDIA: its configuration and our EDID instead.
void Vdd::install(Next then) {
  const Next done = then ? then : [] {};
  if (js::truthy(state_["busy"])) return done();
  set({{"busy", "install"}, {"message", ""}});
  const auto put = [](const std::string &file, const std::string &text, const char *mode) { return "echo " + base64(text) + " | base64 -d > " + file + " && chmod " + mode + " " + file; };
  const Next over = [=] { state_.set("busy", ""), check(done); };
  const Wrong wrong = [=](const Fault &f) { state_.set("message", f.code == 126 ? "The password prompt was closed" : "Installing the virtual display helper failed: " + f.message), over(); };
  std::string script;
  if (kind() == "nvidia") {
    const Ports ports = nvPorts();
    if (ports.pick.empty()) return wrong({"no free DisplayPort port"});
    std::string all;
    for (const std::string &p : ports.connected) all += p + ", ";
    script = "mkdir -p " + dirOf(kNvConf) + " && " + put(kNvEdid, edid(), "644") + " && " + put(kNvConf, R"(# TwinDesk: an extra screen for Extend on NVIDIA's driver (Share screen › Extend; Remove takes it away).
# ConnectedMonitor replaces the driver's detection: the ports in use when it was installed, and ours.
Section "OutputClass"
    Identifier "TwinDesk virtual screen"
    MatchDriver "nvidia-drm"
    Option "ConnectedMonitor" ")" + all + ports.pick + "\"\n    Option \"CustomEDID\" \"" + ports.pick + ":" + kNvEdid + "\"\nEndSection\n", "644");
  } else {
    const auto l = files(here_);
    script = "mkdir -p " + dirOf(here_.helper) + " && " + put(here_.helper, l[0].text, "755") + " && " + put(here_.policy, l[1].text, "644");
  }
  run({"pkexec", "sh", "-c", script}, [over](const std::string &) { over(); }, wrong, 120000);
}
void Vdd::remove(Next then) {
  const Next done = then ? then : [] {};
  if (js::truthy(state_["busy"])) return done();
  set({{"busy", "remove"}, {"message", ""}});
  const Next over = [=] { state_.set("busy", ""), check(done); };
  const Next rm = [=] {
    std::vector<std::string> c{"pkexec", "rm", "-f"};
    if (kind() == "nvidia") c.insert(c.end(), {kNvConf, kNvEdid});
    else c.insert(c.end(), {here_.helper, here_.policy});
    run(c, [over](const std::string &) { over(); }, [=](const Fault &f) {
      state_.set("message", f.code == 126 ? "The password prompt was closed" : "Removing the virtual display helper failed: " + f.message), over();
    }, 120000);
  };
  if (on()) setOn(false, [rm](bool, std::optional<Monitor>) { rm(); });
  else rm();
}

// ---- where it is ----

// The virtual monitor on the desktop, in the helper's pixels.
void Vdd::find(Found done) { look(done, [done](const Fault &) { done({}); }); }
void Vdd::look(Found ok, Wrong wrong) {
  const std::string k = kind();
  if (k == "mutter") return ok(proc_ ? mon_ : std::nullopt);
  if (output_.empty()) return mon_.reset(), ok({});
  const auto got = [=](const Outputs &l) {
    const auto o = std::find_if(l.begin(), l.end(), [this](const Output &x) { return x.name == output_ && x.active; });
    if (o == l.end()) mon_.reset();
    else mon_ = Monitor{o->name, o->x, o->y, o->width, o->height};
    if (!mon_ && on() && !js::truthy(state_["message"]))
      set({{"message", k == "sway" ? "Something on this computer switched the extra screen off" : "Something on this computer switched the extra screen off (in a virtual machine, its guest tools do that)"}});
    ok(mon_);
  };
  if (k == "sway") swayOutputs(got, wrong);
  else outputs(true, got, wrong);
}

// Once on, its size (X11 off GNOME, and Sway; Mutter's monitors are made again at the new size, addMode).
void Vdd::setMode(int w, int h, Found done) {
  const Next end = [=] { find(done); };
  const std::string k = kind();
  if (k == "sway" && on() && !output_.empty()) {
    return swayOutputs([=](const Outputs &l) {
      const auto o = std::find_if(l.begin(), l.end(), [this](const Output &x) { return x.name == output_; });
      if (o == l.end() || (o->modeWidth == w && o->modeHeight == h)) return end();
      const Next wait = [=] {
        waitFor([=](std::function<void(bool)> say) {
          swayOutputs([=](const Outputs &now) {
            const auto x = std::find_if(now.begin(), now.end(), [this](const Output &y) { return y.name == output_ && y.active; });
            say(x != now.end() && x->modeWidth == w && x->modeHeight == h);
          }, [say](const Fault &) { say(false); });
        }, 3000, [end](bool) { end(); });
      };
      run({"swaymsg", "output " + output_ + " mode --custom " + std::to_string(w) + "x" + std::to_string(h)}, [wait](const std::string &) { wait(); },
        [=](const Fault &f) { set({{"message", "Couldn’t resize the virtual monitor: " + f.message}}), wait(); });
    }, [done](const Fault &) { done({}); });
  }
  if (k != "xrandr" || gnome_ || !on() || output_.empty() || mode_ == modeName(w, h)) return end();
  const std::string old = mode_;
  const Next wait = [=] { waitFound(3000, [end](std::optional<Monitor>) { end(); }); };
  const Wrong wrong = [=](const Fault &f) { set({{"message", "Couldn’t resize the virtual monitor: " + f.message}}), wait(); };
  xAddMode(w, h, [=](const std::string &name) {
    mode_ = name;
    mark();
    xPlace(w, h, [=] {
      if (old.empty()) return wait();
      trying({"xrandr", "--delmode", output_, old}, [=] { trying({"xrandr", "--rmmode", old}, wait); });
    }, wrong);
  }, wrong);
}

// ---- this computer ----

Vdd::Here Vdd::here(const std::string &data, bool packaged) {
  const auto env = [](const char *k) { const char *v = getenv(k); return std::string(v ? v : ""); };
  const auto at = [&](const char *k, const char *nix, const char *usual) { return !env(k).empty() ? env(k) : places::taken(nix) ? nix : usual; };
  Here h;
  h.wayland = env("XDG_SESSION_TYPE") == "wayland", h.packaged = packaged && env("APPIMAGE").empty();
  h.swaySock = env("SWAYSOCK"), h.data = data, h.home = env("HOME");
  h.helper = at("TWINDESK_CONNECTOR", "/run/current-system/sw/libexec/twindesk-connector", "/usr/libexec/twindesk-connector");
  h.policy = at("TWINDESK_CONNECTOR_POLICY", "/run/current-system/sw/share/polkit-1/actions/org.twindesk.linux.connector.policy", "/usr/share/polkit-1/actions/org.twindesk.linux.connector.policy");
  return h;
}
Vdd::Hooks Vdd::real(Loop &loop) {
  Hooks h;
  h.run = [&loop](const std::vector<std::string> &command, int ms, std::function<void(const Answer &)> done) {
    // It goes when it has answered.
    const auto p = std::make_shared<std::unique_ptr<Program>>();
    Program::Options o;
    o.ms = ms;
    *p = std::make_unique<Program>(loop, apps::kde::mayAsk(command), o, [&loop, p, done](const Program::Result &r) {
      loop.post([p] { p->reset(); });
      done({r.code == 0, r.out, js::utf8(r.err), r.code});
    });
  };
  h.start = [&loop](const std::vector<std::string> &command, std::function<void(const std::string &)> line, std::function<void()> gone) -> std::shared_ptr<Process> {
    struct Real final : Process {
      std::shared_ptr<apps::KdeMoves::Bridge> it;
      void end() override { it->end(); }
      void kill() override { it->kill(); }
    };
    const auto p = std::make_shared<Real>();
    p->it = apps::kde::piped(loop, command, std::move(line), [gone](const std::string &) { gone(); });
    return p;
  };
  h.read = [](const std::string &p) -> std::optional<std::string> {
    std::ifstream f(p, std::ios::binary); // /sys has no sizes
    if (!f) return {};
    std::string s((std::istreambuf_iterator<char>(f)), {});
    if (f.bad()) return {};
    return s;
  };
  h.there = [](const std::string &p) { return access(p.c_str(), F_OK) == 0; };
  h.names = [](const std::string &p) { return places::names(p); };
  h.write = [](const std::string &p, const std::string &t) { places::write(p, t); };
  h.remove = [](const std::string &p) { unlink(p.c_str()); };
  return h;
}

} // namespace td
#endif
