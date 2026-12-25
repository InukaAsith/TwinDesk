// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// When to look, for the plugins' events (shared/plugin-services.js SOURCES): the system says something changed, and only
// then is it read. Loaded with the first listener.
//   follow(S, what, look) → stop      what: 'front' | 'wifi' | 'power' | 'media'; look(m) once now, then at each change
//             Windows                      macOS                             Linux
//   front     the helper's sysWatch        the helper's frontWatch           xprop -spy (X11)
//   wifi      the helper's sysWatch        route monitor                     nmcli monitor
//   power     the helper's sysWatch        pmset -g pslog                    UPower, over D-Bus
//   media     the helper's sysWatch        (shared/web/pcmedia.js streams)   MPRIS, over D-Bus
//   Without that program or helper: a look every SLOW_MS.
//   idle(S, seconds, fn) → stop       one timer, set for when the computer can be idle at the soonest; while it is idle,
//                                     a look every BACK_MS for the person's return (no system tells of that)
//   clipboard(S, look) → stop         Windows' helper tells; macOS and Linux tell nobody: a look every CLIP_MS, on the
//                                     Mac at the clipboard's number only
'use strict';

const { spawn } = require('child_process');

const SLOW_MS = 30000, BACK_MS = 15000, CLIP_MS = 2000, SETTLE_MS = 800;

const quiet = (t) => { if (t && t.unref) t.unref(); return t; };

const DBUS = (path, iface) => ['--profile', `type='signal',path='${path}',interface='${iface}'`];
const PROGRAMS = {
  mac: {
    wifi: ['/sbin/route', ['-n', 'monitor'], /RTM_(NEWADDR|DELADDR|IFINFO)/],
    power: ['/usr/bin/pmset', ['-g', 'pslog'], /%/],
  },
  linux: {
    front: ['xprop', ['-root', '-spy', '_NET_ACTIVE_WINDOW'], /_NET_ACTIVE_WINDOW/],
    wifi: ['nmcli', ['monitor'], /\S/],
    power: ['dbus-monitor', ['--system', ...DBUS('/org/freedesktop/UPower/devices/DisplayDevice', 'org.freedesktop.DBus.Properties')], /PropertiesChanged/],
    media: ['dbus-monitor', ['--session', ...DBUS('/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties')], /PropertiesChanged/],
  },
};

function follow(S, what, look) {
  let stopped = false, proc = null, slow = null, settle = null, busy = false, again = false;
  const go = async (m) => {
    if (stopped) return;
    if (busy) { again = true; return; }
    busy = true;
    try { await look(m); } catch (_) { /* at the next change */ }
    busy = false;
    if (again) { again = false; go(); }
  };
  const byLook = () => { if (!stopped && !slow) slow = quiet(setInterval(go, SLOW_MS)); };
  const offs = [];
  const { helper } = S.d;
  const viaHelper = (cmd, args, mine) => {
    const arm = () => Promise.resolve(helper.request(cmd, { ...args, on: true }, 5000)).then(() => { clearInterval(slow); slow = null; }, byLook); // an older helper
    const heard = (name, m) => { if (mine(name, m || {})) go(m); };
    helper.on('event', heard);
    helper.on('ready', arm); // a restarted helper watches again
    arm();
    offs.push(() => { helper.removeListener('event', heard); helper.removeListener('ready', arm); Promise.resolve(helper.request(cmd, { ...args, on: false }, 5000)).catch(() => {}); });
  };
  const program = (S.system === 'mac' ? PROGRAMS.mac : PROGRAMS.linux)[what];
  const who = what === 'wifi' ? 'net' : what; // the helper's word for it
  if (S.system === 'win' && helper) viaHelper('sysWatch', { who }, (name, m) => name === 'sys' && m.who === who);
  else if (S.system === 'mac' && what === 'front' && helper) viaHelper('frontWatch', { who: 'plugins' }, (name) => name === 'front');
  else if (S.system !== 'win' && program) {
    const [cmd, args, re] = program;
    const p = proc = (S.spawn || spawn)(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    p.on('error', () => { if (proc === p) { proc = null; byLook(); } });
    p.on('exit', () => { if (proc === p) { proc = null; byLook(); } });
    p.stdout.on('data', (d) => { if (!settle && re.test(String(d))) settle = quiet(setTimeout(() => { settle = null; go(); }, what === 'front' ? 100 : SETTLE_MS)); });
  } else byLook();
  go();
  return () => {
    stopped = true;
    clearInterval(slow);
    clearTimeout(settle);
    for (const f of offs) f();
    const p = proc;
    proc = null;
    if (p) p.kill();
  };
}

// Why this computer can't tell of an event, or ''. Then nothing is watched, and nothing polled in its place.
function unavailable(S, name) {
  if (name === 'computer.windowDrag') return S.system !== 'linux' ? '' : 'Only Windows and macOS tell of windows being dragged';
  if (name === 'computer.fullscreen') return S.system === 'win' ? '' : 'Only Windows tells of apps in full screen';
  if (name !== 'app.front') return '';
  if (S.system === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY)) return 'Wayland doesn’t tell which app is in front';
  return '';
}

function idle(S, secs, fn) {
  let is = false, timer = null, stopped = false;
  const look = () => {
    if (stopped) return;
    const s = S.el.powerMonitor.getSystemIdleTime();
    if ((s >= secs) !== is) { is = s >= secs; fn({ idle: is, seconds: s }); }
    if (!stopped) timer = quiet(setTimeout(look, is ? BACK_MS : Math.max(1, secs - s) * 1000));
  };
  look();
  return () => { stopped = true; clearTimeout(timer); };
}

function clipboard(S, look) {
  const { helper } = S.d;
  if (S.system === 'win' && helper) {
    const heard = (name) => { if (name === 'clipboard') setTimeout(() => Promise.resolve(look()).catch(() => {}), 60); };
    helper.on('event', heard);
    Promise.resolve(look()).catch(() => {});
    return () => helper.removeListener('event', heard);
  }
  let count = null, busy = false;
  const go = async () => {
    if (busy) return;
    busy = true;
    try {
      if (S.system === 'mac' && helper) {
        const { changeCount } = await helper.request('clipboardInfo', {}, 3000);
        if (changeCount !== undefined && changeCount === count) return;
        count = changeCount;
      }
      await look();
    } catch (_) { /* next time */ } finally { busy = false; }
  };
  const t = quiet(setInterval(go, CLIP_MS));
  go();
  return () => clearInterval(t);
}

module.exports = { follow, unavailable, idle, clipboard, SLOW_MS, BACK_MS, CLIP_MS };
