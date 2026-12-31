// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// vdd_linux.cpp against linux/vdd.js on made-up desktops (GNOME and Sway on Wayland, X11 with a spare output, under GNOME,
// with NVIDIA's own driver, with neither): each program they start, its words, what's written, what's said, and when.
// node vdd.js <program> [seed] [scripts]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 900;
const T = require('./pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const FILE = path.join(__dirname, '../../../linux/vdd.js');
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
let x;

// ---- today's, twice: whether it's Wayland is looked at once ----
const nofile = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
const myfs = {
  existsSync: (p) => p in x.files, readFileSync: (p) => { if (!(p in x.files)) throw nofile(); return x.files[p]; },
  writeFileSync: (p, t) => { say('write', p, t); x.files[p] = t; }, unlinkSync: (p) => { if (!(p in x.files)) throw nofile(); say('remove', p); delete x.files[p]; },
  readdirSync: (p) => { const l = [...new Set(Object.keys(x.files).filter((f) => f.startsWith(p + '/')).map((f) => f.slice(p.length + 1).split('/')[0]))]; if (!l.length) throw nofile(); return l; },
};
const app = { getPath: () => '/data', get isPackaged() { return x.here.packaged; } };
const child = {
  execFile: (cmd, args, o, done) => T.ask('run', [[cmd, ...args], o.timeout]).then((a) => done(a.ok ? null : Object.assign(new Error(a.err), { code: a.code }), a.out, a.quiet ? '' : a.err)),
  spawn(cmd, args) {
    const p = Object.assign(new EventEmitter(), { id: ++x.processes, stdout: Object.assign(new EventEmitter(), { setEncoding() {} }), stderr: new EventEmitter() }), y = x;
    p.stdin = Object.assign(new EventEmitter(), { end: () => say('end', p.id) });
    p.kill = () => say('kill', p.id);
    y.process[p.id] = p;
    say('start', p.id, args[1] === Vdd[1].PY.VIRTUAL, args[2], args[3]);
    return p;
  },
};
process.env.TWINDESK_CONNECTOR = '/h/connector'; process.env.TWINDESK_CONNECTOR_POLICY = '/p/policy';
delete process.env.APPIMAGE; process.env.HOME = '/home/me';
const Vdd = ['x11', 'wayland'].map((type) => {
  process.env.XDG_SESSION_TYPE = type;
  delete require.cache[FILE];
  const back = T.stand({ fs: myfs, child_process: child, '../shared/pkexec.js': { command: (c, a) => [c, a] } });
  const V = require(FILE);
  back();
  return V;
});
T.stand({ electron: { app, dialog: { showMessageBox: (o) => T.ask('dialog', [o.message, o.detail]).then((off) => ({ response: off ? 0 : 1 })) } } });
T.clock();
console.warn = () => {};
const mon = (m) => (m && m !== true ? m : m === true ? true : null);

const lines = [], want = [], seen = {};
const DO = {
  new(here) {
    T.fresh();
    x = { here, files: {}, processes: 0, process: {} };
    if (here.sway) process.env.SWAYSOCK = here.sway; else delete process.env.SWAYSOCK;
    x.vdd = new Vdd[here.wayland ? 1 : 0]({ onChange: () => say('changed', { ...x.vdd.state }) });
  },
  files(f) { Object.assign(x.files, f); },
  check() { x.vdd.check().then(() => say('checked')); }, install() { x.vdd.install().then(() => say('installed')); }, remove() { x.vdd.remove().then(() => say('removed')); },
  on(on) { x.vdd.setOn(on).then((m) => say('turned', on, m)); }, size(a, b) { say('again', !!x.vdd.addMode(a, b)); },
  mode(a, b) { x.vdd.setMode({}, a, b).catch(() => null).then((m) => say('mode', mon(m))); }, find() { x.vdd.find().catch(() => null).then((m) => say('found', mon(m))); },
  said(n, l) { x.process[n]?.stdout.emit('data', l + '\n'); }, gone(n) { const p = x.process[n]; delete x.process[n]; p?.emit('exit'); },
  answer: T.answer, tick: T.tick,
};
async function step(...q) {
  q = J(q);
  w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  for (const m of w.log) {
    const k = m[0] === 'ask' && m[2] === 'run' ? 'run ' + m[3][0].filter((_, i) => i < 2).map((v) => path.basename(v).split(' ').pop()).join(' ') : m[0] === 'turned' ? `turned ${m[1]}: ${m[2] ? 'done' : 'no'}` : m[0] === 'changed' && m[1].message ? m[1].message.replace(/: .*/, '') : m[0];
    seen[k] = (seen[k] || 0) + 1;
  }
  want.push(w.log);
}

// ---- the desktops ----
const ours = Buffer.from('00ff TwinDesk 00').toString('hex').padEnd(64, '0');
const EDID = ['', 'ab'.repeat(32), ours];
function desktop(kind) {
  const d = { kind, serial: 1, heads: 0, files: {}, outs: [] };
  const spares = kind === 'spare' || kind === 'gnome-x';
  if (spares || kind === 'nvidia' || kind === 'bare') {
    let at = 0;
    ['eDP-1', 'HDMI-1', 'DP-1', 'DP-2'].slice(0, int(2, 4)).forEach((name, k) => {
      const live = k === 0 || (r() < 0.4 && k < 3), o = { name, connected: live, primary: k === 0 && r() < 0.8, active: live && r() < 0.95, w: pick([1920, 2560]), h: 1080, x: at, y: pick([0, 0, 120]), id: kind === 'nvidia' ? 0 : 70 + k, crtcs: spares ? pick([4, 4, 0]) : 0, edid: live ? 1 : 0, modes: [[1920, 1080], [2560, 1440], [1280, 720]].slice(0, int(1, 3)) };
      if (live) at += o.w;
      d.outs.push(o);
      if (o.id) { d.files[`/sys/class/drm/card1-${name.replace('HDMI-', 'HDMI-A-')}/connector_id`] = `${o.id}\n`; d.files[`/sys/class/drm/card1-${name.replace('HDMI-', 'HDMI-A-')}/status`] = 'disconnected\n'; }
    });
    if (spares && r() < 0.15) d.files['/sys/class/drm/card0/dev'] = '1';
    if (spares && r() < 0.7) d.outs[d.outs.length - 1].crtcs = 4;
    if (kind === 'nvidia') {
      d.files['/sys/module/nvidia_drm/x'] = ''; d.files['/sys/module/nvidia_drm'] = '';
      if (r() < 0.6) { const o = d.outs[d.outs.length - 1]; Object.assign(o, { connected: true, edid: 2, active: r() < 0.5, modes: [[1920, 1080], [2560, 1440], [1920, 1200], [2560, 1664], [1280, 720]].slice(0, int(0, 5)) }); }
      if (r() < 0.6) d.files['/etc/X11/xorg.conf.d/20-twindesk-nvidia.conf'] = 'x';
      const log = ['[  4.1] (II) NVIDIA(0): hello', ...many(int(0, 4), (k) => [`[  4.2] (--) NVIDIA(GPU-0): Dell (DFP-${k * 2}): ${pick(['connected', 'disconnected'])}`, `[  4.2] (--) NVIDIA(GPU-0): DFP-${k * 2}: Internal ${pick(['DisplayPort', 'DisplayPort', 'TMDS'])}`, `[  4.2] (--) NVIDIA(GPU-0): DFP-${k * 2 + 1}: ${pick(['connected', 'disconnected', 'disconnected'])}`]).flat()].join('\n');
      if (r() < 0.9) d.files[pick(['/var/log/Xorg.0.log', '/home/me/.local/share/xorg/Xorg.0.log'])] = log;
    } else if (kind === 'bare' && r() < 0.5) d.files['/sys/module/nvidia_drm'] = '';
    if (r() < 0.75) { const [h, p] = Vdd[0].FILES; d.files['/h/connector'] = r() < 0.85 ? h.text.replace('#!/bin/sh', pick(['#!/bin/sh', '#!/usr/bin/env bash'])) : 'old'; if (r() < 0.95) d.files['/p/policy'] = p.text; }
    if (r() < 0.15) d.files['/data/extend-output.json'] = pick(['{', '{"output":5}', JSON.stringify({ output: 'DP-1', connector: 'DP-1', mode: 'TwinDesk_1920x1080' }), JSON.stringify({ output: 'HDMI-1', connector: 'HDMI-A-1' })]);
  } else if (kind === 'sway') {
    d.outs.push({ name: 'eDP-1', active: true, x: 0, y: 0, w: 1920, h: 1080 });
    if (r() < 0.4) d.outs.push({ name: 'HDMI-A-1', active: r() < 0.7, x: 1920, y: 0, w: 1280, h: 1024 });
    if (r() < 0.3) { d.outs.push({ name: 'HEADLESS-1', active: true, x: 3000, y: 0, w: 800, h: 600 }); d.heads = 1; d.files['/data/extend-sway.json'] = pick([JSON.stringify({ output: 'HEADLESS-1', swaySock: '/run/sway' }), JSON.stringify({ output: 'HEADLESS-1', swaySock: '/run/old' }), JSON.stringify({ output: 'eDP-1' }), '[']); }
  }
  return d;
}
const verbose = (d) => 'Screen 0: minimum 8 x 8, current 1920 x 1080, maximum 32767 x 32767\n' + d.outs.map((o) => `${o.name} ${o.connected ? 'connected' : 'disconnected'}${o.primary ? ' primary' : ''}${o.active ? ` ${o.w}x${o.h}+${o.x}+${o.y} (0x47)` : ''} normal (normal left inverted right x axis y axis)\n`
  + (o.edid ? `\tEDID:\n${EDID[o.edid].match(/.{32}/g).map((l) => `\t\t${l}\n`).join('')}` : '') + `\tCRTC:       0\n\tCRTCs:      ${many(o.crtcs || 0, (k) => k).join(' ')}\n` + (o.id ? `\tCONNECTOR_ID: ${o.id} \n\t\tsupported: 1\n` : '')
  + (o.modes || []).map(([a, b], k) => `  ${a}x${b}${k ? '' : 'i'} (0x${(k + 71).toString(16)}) 148.500MHz +HSync\n        h: width  ${a} start 2008\n`).join('')).join('');
const fail = (err, code = 1) => ({ ok: false, out: '', err, code, quiet: r() < 0.2 });
const XERR = () => pick(['X Error of failed request:  BadMatch (invalid parameter attributes)\n  Major opcode of failed request:  140 (RANDR)\n  Serial number of failed request:  43\n', 'xrandr: cannot find mode x\n', 'boom']);
// What a program says, and what it does to the desktop.
function does(d, [cmd, ...a]) {
  const yes = (out = '') => ({ ok: true, out, err: '', code: 0 }), o = (n) => d.outs.find((v) => v.name === n), miss = r();
  if (cmd === 'swaymsg') {
    if (a[0] === '-t' && a[1] === 'get_version') return miss < 0.05 ? fail('no sway') : yes('v');
    if (a[0] === '-t') return miss < 0.03 ? fail('Unable to connect') : miss < 0.05 ? yes('oops') : yes(JSON.stringify(d.outs.map((v) => ({ name: v.name, active: v.active, rect: { x: v.x, y: v.y, width: v.w, height: v.h }, ...(r() < 0.8 ? { current_mode: { width: v.w, height: v.h, refresh: 60000 } } : {}) }))));
    if (a[0] === 'create_output') { if (miss < 0.05) return fail('no'); if (miss > 0.1) d.outs.push({ name: `HEADLESS-${++d.heads}`, active: true, x: 0, y: 0, w: 1920, h: 1080 }); return yes(); }
    const [, n, what, p, q] = a[0].split(' ');
    if (miss < 0.08) return fail('Error: no');
    if (what === 'unplug') d.outs = d.outs.filter((v) => v.name !== n);
    else if (o(n) && what === 'mode' && miss > 0.15) [o(n).w, o(n).h] = q.split('x').map(Number);
    else if (o(n) && what === 'pos') o(n).x = Number(p);
    return yes();
  }
  if (cmd === 'xrandr') {
    if (a.includes('--verbose')) return miss < 0.03 ? fail('Can\'t open display') : yes(verbose(d));
    if (a[0] === '--newmode') return miss < 0.1 ? fail(pick(['X Error of failed request:  BadName (named color or font does not exist)', 'mode already exists', 'other'])) : yes();
    if (a[0] !== '--output') return miss < 0.2 ? fail(XERR()) : yes();
    if (miss < 0.08) return fail(XERR());
    const t = o(a[1]);
    if (!t || miss < 0.12) return yes();
    if (a[2] === '--off') t.active = false;
    else if (a[2] === '--primary') d.outs.forEach((v) => { v.primary = v === t; });
    else { t.active = true; [t.w, t.h] = (/(\d+)x(\d+)$/.exec(a[3]) || [0, 1920, 1080]).slice(1).map(Number); const next = o(a[5]); t.x = next ? next.x + next.w : 0; if (r() < 0.3) d.outs.forEach((v) => { v.primary = v === t; }); }
    return yes();
  }
  if (cmd === 'pkexec') {
    if (miss < 0.1) return fail(pick(['Error executing command', '']), pick([126, 127, 1]));
    if (a[0] === '/h/connector') { const t = d.outs.find((v) => v.name.replace('HDMI-', 'HDMI-A-') === a[2]); if (t && miss > 0.15) { t.connected = a[1] === 'on'; if (!t.connected) t.active = false; } }
    else if (a[0] === 'rm') d.gone = a.slice(2);
    else { const [h, p] = Vdd[0].FILES; d.put = d.kind === 'nvidia' ? { '/etc/X11/xorg.conf.d/20-twindesk-nvidia.conf': 'x' } : { '/h/connector': h.text, '/p/policy': p.text }; }
    return yes();
  }
  if (a.length === 2) return miss < 0.06 ? fail('No module named gi') : miss < 0.08 ? yes('?') : yes(`${JSON.stringify({ mutter: d.kind === 'mutter', displayconfig: d.kind === 'mutter' || d.kind === 'gnome-x', pipewiresrc: miss < 0.95 })}\n`);
  if (miss < 0.05) return fail('Traceback');
  if (miss < 0.15) return yes('{"error": "the desktop has no mode"}\n');
  const t = o(a[2]), [nw, nh] = [Number(a[3]), Number(a[4])];
  if (t && miss > 0.2) { t.active = nw > 0; t.w = nw; t.h = nh; t.x = 5000; }
  return yes('{"ok": true}\n');
}

(async () => {
  for (let n = 0; n < count; n++) {
    const kind = pick(['mutter', 'sway', 'sway', 'spare', 'spare', 'spare', 'gnome-x', 'nvidia', 'bare']), d = desktop(kind);
    await step('new', { wayland: kind === 'mutter' || kind === 'sway', packaged: r() < 0.5, sway: kind === 'sway' ? '/run/sway' : '' });
    const change = async (f) => { if (Object.keys(f).length) await step('files', f); };
    await change(d.files);
    // Answers what's asked, until nothing is.
    const settle = async (most = 400) => {
      for (let k = 0; k < most; k++) {
        const ids = [...w.asked.keys()], live = Object.keys(x.process).map(Number);
        if (ids.length) {
          const id = pick(ids), a = w.asked.get(id), v = a.what === 'dialog' ? r() < 0.5 : does(d, a.args[0]);
          if (v.ok === false && !v.err) v.err = 'Command failed', v.quiet = false;
          if (d.put) { const f = d.put; d.put = null; await change(f); }
          await step('answer', id, null, v);
          if (r() < 0.02) return;
        } else if (w.timers.length) {
          if (live.length && r() < 0.6) {
            const p = live[live.length - 1], c = r();
            if (c < 0.75) await step('said', p, JSON.stringify({ monitor: { name: `Meta-${p}`, x: pick([1920, 2560]), y: 0, scale: pick([1, 1, 1.25, 2, 0]) } }));
            else if (c < 0.85) await step('said', p, pick(['{"error": "Not allowed"}', 'x', '{"closed": true}', '3']));
            else await step('gone', p);
          }
          await step('tick', pick([150, 300, 1500, 3000, 6000]));
        } else return;
      }
    };
    if (r() < 0.95) { await step('check'); if (r() < 0.9) await settle(); }
    for (let k = int(5, 14); k--;) {
      const c = r();
      if (c < 0.45) await step('on', r() < 0.7);
      else if (c < 0.6) { const s = pick([[1920, 1080], [2560, 1664], [1366, 768], [1280, 1024], [1080, 2400]]); await step('size', ...s); if (r() < 0.6) await step('mode', ...s); }
      else if (c < 0.72) await step('find');
      else if (c < 0.8) await step('install');
      else if (c < 0.86) await step('remove');
      else if (c < 0.92) await step('check');
      else if (Object.keys(x.process).length) await step('gone', Number(Object.keys(x.process)[0]));
      else { d.outs.forEach((o) => { if (r() < 0.4) o.active = false; }); await step('find'); }
      if (r() < 0.85) await settle();
    }
    await settle();
  }
  T.compare(process.argv[2], lines, want);
  for (const k of ['turned true: done', 'turned true: no', 'turned false: done', 'run xrandr --newmode', 'run pkexec connector', 'run pkexec sh', 'run pkexec rm', 'run swaymsg create_output', 'start', 'kill', 'write', 'The virtual monitor went away', 'Couldn’t resize the virtual monitor', 'Something on this computer switched the extra screen off']) assert.ok(seen[k] > 0, `never: ${k}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vdd-'));
  const real = cp.spawnSync(process.argv[2], ['real', dir], { encoding: 'utf8', timeout: 30000 });
  fs.rmdirSync(dir);
  assert.strictEqual(real.stdout, 'text there 1 gone sys|{"monitor":1}|over|gone|out\nerr\n126no programtoo long', real.stderr);
  console.log(`vdd: ${count} scripts, ${lines.length} lines the same (seed ${seed})`, process.env.SEEN ? seen : '');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
