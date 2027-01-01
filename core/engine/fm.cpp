// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fm.h"
#include "places.h"
#include <algorithm>

namespace td {
namespace {

constexpr int kMs = 4000;

#ifndef _WIN32 // a text this long is more than its compiler takes, and there's nothing to ask there
const char *const kScript = R"py(
import json, os, sys
from urllib.parse import unquote, urlparse
import gi
gi.require_version('Gio', '2.0')
from gi.repository import Gio, GLib

FMS = ('nautilus', 'org.gnome.nautilus', 'nemo', 'caja', 'thunar', 'pcmanfm', 'pcmanfm-qt', 'dolphin',
       'org.kde.dolphin', 'spacefm', 'io.elementary.files', 'peony', 'dde-file-manager', 'krusader', 'doublecmd', 'org.gnome.files')
req = json.loads(sys.argv[1])

def path_of(uri):
    u = urlparse(uri)
    return unquote(u.path) if u.scheme == 'file' else ''

def locations():
    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        r = bus.call_sync('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.DBus.Properties', 'Get',
                          GLib.Variant('(ss)', ('org.freedesktop.FileManager1', 'OpenWindowsWithLocations')), GLib.VariantType('(v)'), 0, 1500, None)
        return r.unpack()[0]
    except Exception:
        return {}

def display_name(p):
    if os.path.realpath(p) == os.path.realpath(os.path.expanduser('~')):
        return 'Home'
    try:
        return Gio.File.new_for_path(p).query_info('standard::display-name', 0, None).get_display_name()
    except Exception:
        return os.path.basename(p)

# KDE on Wayland: the window under the pointer, from KWin (workspace.stackingOrder, top first).
KWIN_JS = '''
const p = workspace.cursorPos;
let hit = null;
const list = workspace.stackingOrder;
for (let i = list.length - 1; i >= 0; i--) {
  const w = list[i];
  if (!w || w.minimized || w.deleted) continue;
  if (!(w.normalWindow || w.desktopWindow || w.dialog)) continue;
  if (typeof w.isOnDesktop === 'function' ? !w.isOnDesktop(workspace.currentDesktop) : w.onCurrentDesktop === false) continue;
  const g = w.frameGeometry;
  if (p.x >= g.x && p.x < g.x + g.width && p.y >= g.y && p.y < g.y + g.height) { hit = w; break; }
}
callDBus('NAME', '/', 'org.twindesk.Pointer', 'Report', hit ? JSON.stringify({ title: String(hit.caption), cls: String(hit.resourceClass), app: String(hit.resourceName), desktop: !!hit.desktopWindow }) : 'null');
'''

def pointer():
    import tempfile
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    name = 'org.twindesk.Pointer.p%d' % os.getpid()
    xml = '<node><interface name="org.twindesk.Pointer"><method name="Report"><arg type="s" direction="in"/></method></interface></node>'
    got = {'r': None}
    loop = GLib.MainLoop()
    def call(conn, sender, path, iface, method, params, inv):
        got['r'] = params.unpack()[0]
        inv.return_value(None)
        loop.quit()
    bus.register_object('/', Gio.DBusNodeInfo.new_for_xml(xml).interfaces[0], call, None, None)
    Gio.bus_own_name_on_connection(bus, name, Gio.BusNameOwnerFlags.NONE, None, None)
    fd, js = tempfile.mkstemp(suffix='.js')
    os.write(fd, KWIN_JS.replace('NAME', name).encode())
    os.close(fd)
    plugin = 'twindesk-pointer-%d' % os.getpid()
    try:
        sid = bus.call_sync('org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting', 'loadScript', GLib.Variant('(ss)', (js, plugin)), GLib.VariantType('(i)'), 0, 1500, None).unpack()[0]
        bus.call_sync('org.kde.KWin', '/Scripting/Script%d' % sid, 'org.kde.kwin.Script', 'run', None, None, 0, 1500, None)
        GLib.timeout_add(1500, loop.quit)
        loop.run()
    finally:
        try:
            bus.call_sync('org.kde.KWin', '/Scripting', 'org.kde.kwin.Scripting', 'unloadScript', GLib.Variant('(s)', (plugin,)), None, 0, 1500, None)
        except Exception:
            pass
        os.unlink(js)
    w = json.loads(got['r'] or 'null')
    if not w:
        return None
    return {'app': w.get('cls') or w.get('app') or '', 'cls': w.get('cls') or '', 'inst': w.get('app') or '', 'title': w.get('title') or '', 'desktop': bool(w.get('desktop'))}

# A folder name alone (Dolphin's title without the full path): the one folder of that name in the home folder.
def by_name(name):
    home = os.path.expanduser('~')
    if name in ('Home', os.path.basename(home)):
        return home
    hits = []
    for root, dirs, files in os.walk(home):
        if root[len(home):].count(os.sep) >= 3:
            dirs[:] = []
            continue
        dirs[:] = [d for d in dirs if not d.startswith('.')]
        if name in dirs:
            hits.append(os.path.join(root, name))
            if len(hits) > 1:
                return ''
    return hits[0] if hits else ''

def active():
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi
    d = Atspi.get_desktop(0)
    for i in range(d.get_child_count()):
        a = d.get_child_at_index(i)
        if not a:
            continue
        for j in range(a.get_child_count()):
            w = a.get_child_at_index(j)
            if w and w.get_state_set().contains(Atspi.StateType.ACTIVE):
                return {'app': a.get_name() or '', 'title': w.get_name() or ''}
    return None

win = req.get('win')
if req.get('mode') == 'pointer':
    try:
        win = pointer()
    except Exception:
        win = None
    req['mode'] = 'active' if not win else ''
if req.get('mode') == 'active':
    try:
        win = active()
    except Exception:
        win = None
if not win:
    print('null')
    sys.exit(0)
title = win.get('title') or ''
names = [str(win.get(k) or '').lower() for k in ('app', 'cls', 'inst')]
desktop = bool(win.get('desktop')) or (names[0] in ('gjs', 'gnome-shell') and title.lower() == 'desktop icons') \
    or names[1] in ('desktop_window', 'xfdesktop') or names[2] == 'desktop_window'
fm = any(n in FMS for n in names)
folder = ''
if desktop:
    folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP) or os.path.expanduser('~/Desktop')
elif fm:
    locs = locations()
    obj = win.get('object') or ''
    if obj in locs and locs[obj]:
        folder = path_of(locs[obj][0])
    if not folder:
        paths = [p for uris in locs.values() for p in map(path_of, uris[:1]) if p]
        hits = [p for p in paths if display_name(p) == title]
        if len(hits) >= 1:
            folder = hits[0]
    if not folder:
        # "Folder — Dolphin", "Folder – Files", "Folder - Thunar": the folder part.
        t = title
        for sep in (' \u2014 ', ' \u2013 ', ' - '):
            t = t.split(sep)[0]
        t = t.strip()
        if t.startswith('~'):
            t = os.path.expanduser(t)
        if t.startswith('/') and os.path.isdir(t):
            folder = t
        elif t and '/' not in t and any('dolphin' in n for n in names):
            folder = by_name(t)
print(json.dumps({'app': win.get('app') or win.get('cls') or '', 'title': title, 'fm': fm, 'desktop': desktop, 'folder': folder}))
)py";
#else
const char *const kScript = "print('null')";
#endif

std::string uri(const std::string &p) { // 'file://' + encodeURI(p), with ? and # too
  static const char *const hex = "0123456789ABCDEF";
  std::string o = "file://";
  for (const char c : p) {
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || (c && strchr(";,/:@&=+$-_.!~*'()", c))) o += c;
    else o += '%', o += hex[uint8_t(c) >> 4], o += hex[uint8_t(c) & 15];
  }
  return o;
}

} // namespace

bool FileManager::is(const char *desktop) const { return places::lower(desktop_).find(desktop) != std::string::npos; }

void FileManager::run(const std::vector<std::string> &command, std::function<void(const Program::Result &)> fn) {
  const int n = ++next_;
  Program::Options o;
  o.ms = kMs;
  programs_[n] = std::make_unique<Program>(loop_, command, o, [this, n, fn = std::move(fn)](const Program::Result &r) {
    loop_.post([this, n, there = std::weak_ptr<bool>(alive_)] { if (!there.expired()) programs_.erase(n); });
    fn(r);
  });
}

void FileManager::ask(const Json &what, std::function<void(const Json &)> fn) {
  run({"python3", "-c", kScript, what.text()}, [fn = std::move(fn)](const Program::Result &r) {
    Json j;
    fn(r.code == 0 && Json::parse(r.out.substr(0, r.out.find_last_not_of(" \r\n") + 1), j) ? j : Json());
  });
}

void FileManager::look(const char *cmd, Reply fn) {
  const auto told = [fn = std::move(fn)](const Json &j) {
    Window w;
    if (j.kind() == Json::Object) w = {j["app"].s(), j["title"].s(), j["folder"].s(), true, j["fm"].yes(), j["desktop"].yes()};
    fn(w);
  };
  if (on_.x11()) {
    return on_.helper(cmd, [this, told, there = std::weak_ptr<bool>(alive_)](const Json &w) {
      if (there.expired()) return;
      if (w.kind() != Json::Object || (w["wid"].num() == 0 && w["wid"].s().empty())) return told(Json());
      ask(Json{{"win", w}}, [told, w](const Json &r) {
        if (r.kind() == Json::Object) return told(r);
        // No Python: the class alone still says whether it's a file manager.
        const std::string name = places::lower(w["cls"].s() + " " + w["app"].s());
        bool manager = false;
        for (const char *x : {"nautilus", "nemo", "caja", "thunar", "pcmanfm", "dolphin", "files"}) manager |= name.find(x) != std::string::npos;
        told(Json{{"app", w["cls"].s()}, {"title", w["title"].s()}, {"fm", manager}, {"desktop", w["desktop"].yes()}, {"folder", ""}});
      });
    });
  }
  // Wayland: under the pointer where KWin can say (KDE), else the front window.
  ask(Json{{"mode", !strcmp(cmd, "windowAt") && is("kde") ? "pointer" : "active"}}, told);
}

void FileManager::show(const std::vector<std::string> &paths) {
  if (paths.empty()) return;
  pending_.insert(pending_.end(), paths.begin(), paths.end());
  if (!timer_) timer_ = loop_.after(1500, [this] { timer_ = 0, showNow(std::exchange(pending_, {})); });
}

void FileManager::showNow(std::vector<std::string> paths) {
  const std::string dir = places::dir(paths[0]);
  const int64_t now = loop_.now();
  const bool again = shown_ == dir && now - shownAt_ < 10000;
  shown_ = dir, shownAt_ = now;
  if (again) return;
  // Nemo and Caja open a window for each they're given.
  paths.resize(std::min<size_t>(paths.size(), is("cinnamon") || is("mate") ? 1 : 100));
  std::string l;
  for (const auto &p : paths) {
    l += l.empty() ? "['" : ",'";
    for (const char c : uri(p)) l += c == '\'' ? "\\'" : std::string(1, c);
    l += "'";
  }
  run({"gdbus", "call", "--session", "--dest", "org.freedesktop.FileManager1", "--object-path", "/org/freedesktop/FileManager1", "--method",
       "org.freedesktop.FileManager1.ShowItems", l + "]", ""},
      [this, p = paths[0]](const Program::Result &r) { if (r.code != 0) on_.reveal(p); });
}

} // namespace td
