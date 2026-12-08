#!/usr/bin/env python3
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# AT-SPI for the plugins on Linux (capability `accessibility`, shared/plugin-input.js helperUi): the same
# commands and shapes as the Windows helper's UI Automation (windows-helper/src/Uia.cs) and the Mac's
# accessibility (mac-helper/Sources/macshare-helper/Ax.swift), as JSON lines on stdin / stdout:
#   {"id": n, "cmd": ...} -> {"id": n, "ok": true, ...} | {"id": n, "ok": false, "error": "..."}
#   uiaTree {wid?, depth, max} -> {wid, title, app, elements, truncated}  (wid: "app.frame" indices; none:
#            the active frame, else the first one with focus)
#   uiaAt {x, y} -> {element, path}
#   uiaAct {rid, action, value?} -> {element}
#   uiaStatus {} -> {enabled}   uiaEnable {on} -> {enabled}   (the session's accessibility switch: Qt apps show
#            their controls only while it's on; the person turns it on from Computer use's page)
# Run by shared/plugin-atspi.js with the system's python3 -I. Needs PyGObject with AT-SPI 2
# (gi.repository.Atspi); without them it says so ({"event": "unavailable"}) and exits.
# Coordinates: the screen's. Some Wayland toolkits give none: then no bounds, and actions still work.
import json
import os
import sys

try:
    import gi
    gi.require_version('Atspi', '2.0')
    from gi.repository import Atspi, Gio, GLib
except Exception as e:  # noqa: BLE001
    print(json.dumps({'event': 'unavailable', 'why': 'AT-SPI for Python (PyGObject, Atspi 2.0) isn’t installed: %s' % e}), flush=True)
    sys.exit(3)

KNOWN_MAX = 20000
known = {}
seq = [0]

ROLES = {
    'push button': 'Button', 'toggle button': 'Button', 'check box': 'CheckBox', 'radio button': 'RadioButton',
    'menu item': 'MenuItem', 'check menu item': 'MenuItem', 'radio menu item': 'MenuItem', 'menu': 'Menu',
    'menu bar': 'MenuBar', 'page tab': 'TabItem', 'page tab list': 'Tab', 'text': 'Edit', 'entry': 'Edit',
    'password text': 'Edit', 'document text': 'Document', 'document frame': 'Document', 'document web': 'Document',
    'label': 'Text', 'static': 'Text', 'heading': 'Text', 'paragraph': 'Text', 'link': 'Hyperlink',
    'list item': 'ListItem', 'table cell': 'ListItem', 'list': 'List', 'list box': 'List', 'combo box': 'ComboBox',
    'frame': 'Window', 'window': 'Window', 'dialog': 'Window', 'panel': 'Pane', 'filler': 'Pane',
    'tool bar': 'ToolBar', 'scroll bar': 'ScrollBar', 'slider': 'Slider', 'spin button': 'Spinner',
    'tree item': 'TreeItem', 'tree': 'Tree', 'tree table': 'Tree', 'status bar': 'StatusBar', 'image': 'Image',
}
INVOKE = ('click', 'press', 'activate', 'jump', 'open', 'invoke', 'showmenu')
S = Atspi.StateType


def ifaces(a):
    try:
        return set(a.get_interfaces() or [])
    except Exception:  # noqa: BLE001
        return set()


def remember(a):
    if len(known) >= KNOWN_MAX:
        known.clear()
    seq[0] += 1
    rid = 'at%d' % seq[0]
    known[rid] = a
    return rid


# The interfaces' calls are Atspi.<Interface>.<call>(accessible, …): the older accessible.get_*_iface()
# objects are deprecated, and some of their names clash with the accessible's own.
def actions_of(a):
    if 'Action' not in ifaces(a):
        return []
    try:
        return [(Atspi.Action.get_action_name(a, i) or '').lower() for i in range(Atspi.Action.get_n_actions(a))]
    except Exception:  # noqa: BLE001
        return []


def extents(a):
    if 'Component' not in ifaces(a):
        return None
    try:
        return Atspi.Component.get_extents(a, Atspi.CoordType.SCREEN)
    except Exception:  # noqa: BLE001
        return None


# Wayland: toolkits don't know where their windows are on the screen (every position is 0, 0): none given.
WAYLAND = os.environ.get('XDG_SESSION_TYPE') == 'wayland' or bool(os.environ.get('WAYLAND_DISPLAY'))


def describe(a):
    rn = a.get_role_name() or ''
    name = a.get_name() or a.get_description() or ''
    st = a.get_state_set()
    has = st.contains
    d = {'rid': remember(a), 'role': ROLES.get(rn, rn.title().replace(' ', '')), 'name': name[:300], 'cls': rn}
    try:
        d['aid'] = (a.get_accessible_id() or '')[:120]
    except Exception:  # noqa: BLE001 (AT-SPI before 2.34)
        d['aid'] = ''
    iface = ifaces(a)
    e = extents(a)
    if e and e.width > 0 and e.height > 0 and not WAYLAND:
        d.update(x=e.x, y=e.y, w=e.width, h=e.height)
    d['enabled'] = has(S.ENABLED) or has(S.SENSITIVE)
    d['focused'] = has(S.FOCUSED)
    d['focusable'] = has(S.FOCUSABLE)
    d['offscreen'] = not has(S.SHOWING)
    password = rn == 'password text'
    d['password'] = password
    acts = []
    names = actions_of(a)
    if any(n in INVOKE for n in names):
        acts.append('invoke')
    togglish = rn in ('check box', 'toggle button', 'radio button', 'check menu item', 'radio menu item') or 'toggle' in names
    if togglish and names:
        acts.append('toggle')
    if togglish:
        d['toggled'] = 'on' if has(S.CHECKED) or has(S.PRESSED) else 'off'
    if has(S.EDITABLE) and 'EditableText' in iface:
        acts.append('set_value')
    if not password:
        if 'Text' in iface and rn in ('text', 'entry', 'document text', 'paragraph', 'combo box', 'spin button', 'password text'):
            try:
                d['value'] = Atspi.Text.get_text(a, 0, min(Atspi.Text.get_character_count(a), 500))
            except Exception:  # noqa: BLE001
                pass
        if 'Value' in iface and 'value' not in d:
            try:
                d['value'] = str(Atspi.Value.get_current_value(a))
            except Exception:  # noqa: BLE001
                pass
    if has(S.EXPANDABLE):
        d['expanded'] = has(S.EXPANDED)
        if any('expand' in n or 'collapse' in n or 'contract' in n for n in names):
            acts += ['expand', 'collapse']
    if has(S.SELECTABLE):
        acts.append('select')
        d['selected'] = has(S.SELECTED)
    if 'Component' in iface and not has(S.SHOWING):
        acts.append('scroll_into_view')
    if has(S.FOCUSABLE):
        acts.append('focus')
    d['actions'] = acts
    return d


def frames():
    desk = Atspi.get_desktop(0)
    for i in range(desk.get_child_count()):
        app = desk.get_child_at_index(i)
        if not app:
            continue
        for j in range(app.get_child_count()):
            f = app.get_child_at_index(j)
            if f:
                yield '%d.%d' % (i, j), app, f


def tree(c):
    wid = str(c.get('wid') or '')
    root = app = None
    found = ''
    for key, ap, f in frames():
        if wid and key == wid:
            root, app, found = f, ap, key
            break
        if not wid and f.get_state_set().contains(S.ACTIVE):
            root, app, found = f, ap, key
            break
    if root is None:
        raise Exception('no window with controls in front (is the app showing them? Computer use › Apps’ controls)' if not wid else 'no window %s' % wid)
    max_depth = max(1, min(30, int(c.get('depth') or 12)))
    max_n = max(1, min(3000, int(c.get('max') or 800)))
    out = []
    q = [(root, 0, -1)]
    h = 0
    while h < len(q) and len(out) < max_n:
        a, depth, parent = q[h]
        h += 1
        try:
            d = describe(a)
        except Exception:  # noqa: BLE001 (gone meanwhile)
            continue
        d['parent'] = parent
        d['depth'] = depth
        idx = len(out)
        out.append(d)
        if depth >= max_depth:
            continue
        try:
            n = min(a.get_child_count(), 500)
        except Exception:  # noqa: BLE001
            n = 0
        for k in range(n):
            ch = a.get_child_at_index(k)
            if ch:
                q.append((ch, depth + 1, idx))
    return {'wid': found, 'title': root.get_name() or '', 'app': app.get_name() or '', 'elements': out, 'truncated': h < len(q)}


def at(c):
    x, y = int(c.get('x') or 0), int(c.get('y') or 0)
    for _, _, f in frames():
        if not f.get_state_set().contains(S.SHOWING):
            continue
        if WAYLAND:
            raise Exception('no screen positions on Wayland: use find_elements')
        if 'Component' not in ifaces(f) or not Atspi.Component.contains(f, x, y, Atspi.CoordType.SCREEN):
            continue
        hit = f
        for _ in range(40):  # down to the deepest one there
            nxt = Atspi.Component.get_accessible_at_point(hit, x, y, Atspi.CoordType.SCREEN) if 'Component' in ifaces(hit) else None
            if not nxt or nxt == hit:
                break
            hit = nxt
        path = []
        up = hit.get_parent()
        while up is not None and len(path) < 12 and up.get_role_name() != 'application':
            path.append({'role': ROLES.get(up.get_role_name(), up.get_role_name()), 'name': (up.get_name() or '')[:120]})
            up = up.get_parent()
        return {'element': describe(hit), 'path': path}
    raise Exception('nothing there (or no screen coordinates from this desktop)')


def act(c):
    a = known.get(str(c.get('rid') or ''))
    if a is None:
        raise Exception('stale: read the window again')
    action = str(c.get('action') or '')
    names = actions_of(a)

    def do(wanted):
        for i, n in enumerate(names):
            if n in wanted or any(w in n for w in wanted):
                if not Atspi.Action.do_action(a, i):
                    raise Exception('%s failed' % action)
                return
        raise Exception('it can’t %s (it offers: %s)' % (action, ', '.join(names) or 'nothing'))
    try:
        if action == 'invoke':
            do(INVOKE)
        elif action == 'toggle':
            do(('toggle', 'click', 'press', 'activate'))
        elif action in ('expand', 'collapse'):
            do(('expand or contract', 'expand' if action == 'expand' else 'collapse', 'contract'))
        elif action == 'set_value':
            if 'EditableText' not in ifaces(a) or not Atspi.EditableText.set_text_contents(a, str(c.get('value') or '')):
                raise Exception('it has no text to set')
        elif action == 'focus':
            if 'Component' not in ifaces(a) or not Atspi.Component.grab_focus(a):
                raise Exception('it can’t take the focus')
        elif action == 'select':
            parent = a.get_parent()
            if not parent or 'Selection' not in ifaces(parent) or not Atspi.Selection.select_child(parent, a.get_index_in_parent()):
                raise Exception('it can’t be selected')
        elif action == 'scroll_into_view':
            if 'Component' not in ifaces(a) or not Atspi.Component.scroll_to(a, Atspi.ScrollType.ANYWHERE):
                raise Exception('it can’t be scrolled into view')
        else:
            raise Exception('action: invoke, toggle, expand, collapse, select, set_value, focus or scroll_into_view')
    except GLib.Error as e:
        raise Exception('stale: it’s gone (%s)' % e.message)
    try:
        return {'element': describe(a)}
    except Exception:  # noqa: BLE001 (a button that closed its window)
        return {'element': None}


def bus_status():
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    return bus, bus.call_sync('org.a11y.Bus', '/org/a11y/bus', 'org.freedesktop.DBus.Properties', 'Get',
                              GLib.Variant('(ss)', ('org.a11y.Status', 'IsEnabled')), GLib.VariantType('(v)'),
                              Gio.DBusCallFlags.NONE, 3000, None).unpack()[0]


def status(_c):
    return {'enabled': bool(bus_status()[1])}


def enable(c):
    bus, _ = bus_status()
    bus.call_sync('org.a11y.Bus', '/org/a11y/bus', 'org.freedesktop.DBus.Properties', 'Set',
                  GLib.Variant('(ssv)', ('org.a11y.Status', 'IsEnabled', GLib.Variant('b', bool(c.get('on'))))),
                  None, Gio.DBusCallFlags.NONE, 3000, None)
    return status(c)


CMDS = {'uiaTree': tree, 'uiaAt': at, 'uiaAct': act, 'uiaStatus': status, 'uiaEnable': enable}


def main():
    print(json.dumps({'event': 'ready'}), flush=True)
    for line in sys.stdin:
        try:
            c = json.loads(line)
        except Exception:  # noqa: BLE001
            continue
        rid = c.get('id')
        fn = CMDS.get(c.get('cmd'))
        try:
            if fn is None:
                raise Exception('unknown command')
            r = fn(c)
            r.update(id=rid, ok=True)
        except Exception as e:  # noqa: BLE001
            r = {'id': rid, 'ok': False, 'error': str(e)[:300]}
        print(json.dumps(r), flush=True)


if __name__ == '__main__':
    main()
