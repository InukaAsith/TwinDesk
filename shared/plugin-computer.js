// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ctx.computer (docs/plugins.md): this computer's sound, what plays, brightness, Bluetooth, windows and apps, as TwinDesk's
// helper and the Deck's own code (shared/deck-sys.js) already tell and change them. Every call is one question or one
// command: nothing is watched or kept running for it. Loaded with the first plugin that asks for the computer capability.
//   api(S) → {can, sound, mixer, media, brightness, keyboard, bluetooth, windows, apps, share, state}
'use strict';

const refuse = (why) => { throw new Error(why); };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const level = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : refuse('level: 0 to 1'));
const COVER = 300, COVER_MAX = 5 * 1024 * 1024;
const ACTS = ['play', 'pause', 'toggle', 'next', 'prev', 'seek'];

function api(S) {
  const sys = () => S.deck().sys;
  const win = S.system === 'win', mac = S.system === 'mac';
  const helper = (cmd, args) => (S.d.helper || refuse('TwinDesk’s helper isn’t running')).request(cmd, args, 8000);

  // ---- sound ----
  const devices = (l) => (Array.isArray(l) ? l : []).map((x) => ({ id: String(x.id), name: str(x.name, 200), on: !!x.on }));
  const change = (input) => async (o) => {
    if (!isObj(o)) refuse('{level, muted}');
    const v = { input, ...(o.level !== undefined ? { level: level(o.level) } : {}), ...(o.muted !== undefined ? { mute: o.muted === true } : {}) };
    if (v.level === undefined && v.mute === undefined) refuse('{level, muted}');
    await sys().volume(v);
    return true;
  };
  const known = async (id, input) => {
    const a = await sys().audio();
    return ((input ? a.inputs : a.outputs) || []).some((x) => String(x.id) === id) ? id : refuse('No such sound device');
  };
  const sound = {
    get: async () => {
      const a = (await sys().audio()) || {};
      const n = (v) => (Number.isFinite(v) ? v : null);
      return { level: n(a.volume), muted: !!a.muted, mic: { level: n(a.micVolume), muted: !!a.micMuted }, outputs: devices(a.outputs), inputs: devices(a.inputs) };
    },
    set: change(false),
    mic: change(true),
    output: async (id) => { await sys().setDefault(await known(String(id), false), false); return true; },
    input: async (id) => { await sys().setDefault(await known(String(id), true), true); return true; },
  };
  const mixer = {
    list: async () => (mac ? [] : (await sys().mix()).map((a) => ({ name: a.name, level: a.level, muted: a.muted }))),
    set: async (name, o) => {
      if (mac) refuse('A Mac has no volume for each app');
      if (!isObj(o)) refuse('{level, muted}');
      await sys().mixSet({ name: str(name, 200), ...(o.level !== undefined ? { level: level(o.level) } : {}), ...(o.muted !== undefined ? { mute: o.muted === true } : {}) });
      return true;
    },
  };

  // ---- what plays ----
  // A cover's file, made small: never one from the internet.
  const cover = (url) => {
    try {
      if (!/^file:\/\//i.test(url)) return '';
      const file = require('url').fileURLToPath(url);
      if (require('fs').statSync(file).size > COVER_MAX) return '';
      const img = S.el.nativeImage.createFromPath(file);
      if (img.isEmpty()) return '';
      const { width, height } = img.getSize();
      const small = Math.max(width, height) > COVER ? img.resize(width > height ? { width: COVER } : { height: COVER }) : img;
      return `data:image/jpeg;base64,${small.toJPEG(82).toString('base64')}`;
    } catch (_) { return ''; }
  };
  // The Mac's stream of what plays: the one the media event has open, else one for this question alone.
  async function onMac(fn) {
    if (S.made.pc) return fn(S.made.pc);
    const { PcMedia } = require('./web/pcmedia.js');
    const pc = new PcMedia({ key() {} });
    try {
      await new Promise((resolve) => { pc.once('change', resolve); setTimeout(resolve, 1500); pc.active(true); });
      return await fn(pc);
    } finally { pc.active(false); }
  }
  const time = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
  const media = {
    // {app, title, artist, album, playing, position, duration, art?}, or null: nothing plays.
    now: async (o) => {
      const art = !!(o && o.art === true);
      const of = (p, x) => ({ app: str(p.app, 200), title: str(p.title, 300), artist: str(p.artist, 300), album: str(p.album, 300), playing: p.playing === true, position: null, duration: null, ...x });
      if (win) {
        const p = ((await helper('deckMedia', art ? { art: true } : {})) || {}).playing;
        if (!p || !p.title) return null;
        const length = p.duration > 0 ? p.duration : null; // an app that tells Windows no time says 0 of 0
        return of({ ...p, playing: p.state === 'playing' }, { position: length || p.position > 0 ? time(p.position) : null, duration: length, ...(art ? { art: str(p.art, 400000) } : {}) });
      }
      if (mac) {
        return onMac(async (pc) => {
          const p = pc.state();
          if (!p.title) return null;
          const t = (await pc.position()) || {};
          return of(p, { position: time(t.position), duration: t.duration > 0 ? t.duration : null, ...(art ? { art: pc.art() } : {}) });
        });
      }
      const p = await require('./mpris.js').now();
      return p ? of(p, { position: time(p.position), duration: p.duration > 0 ? p.duration : null, ...(art ? { art: cover(p.artUrl) } : {}) }) : null;
    },
    act: async (a, o) => {
      if (!ACTS.includes(a)) refuse(`${ACTS.slice(0, -1).join(', ')} or seek`);
      const pos = a === 'seek' ? (Number.isFinite(o && o.pos) ? Math.min(1e6, Math.max(0, o.pos)) : refuse('seek: {pos}')) : 0;
      if (win) { await helper('deckMediaCtl', { a, ...(a === 'seek' ? { pos } : {}) }); return true; }
      if (mac) { await onMac((pc) => (a === 'seek' ? pc.seek(pos) : pc.proc ? pc.do(a === 'prev' ? 'previous' : a) : S.deck().exec({ k: 'media', what: { toggle: 'play', play: 'play', pause: 'play' }[a] || a }))); return true; }
      const m = require('./mpris.js');
      return (a === 'seek' ? await m.seek(pos) : await m.act(a === 'prev' ? 'previous' : a)) || refuse('Nothing is playing');
    },
  };

  // ---- screens, Bluetooth, windows, apps ----
  const brightness = {
    list: async () => (((await sys().bright()) || {}).displays || []).map((d) => ({ id: String(d.id), name: str(d.name, 200), level: d.level, internal: !!d.internal })),
    set: async (v, id) => { await sys().setBright(id === undefined ? '' : String(id), level(v)); return true; },
  };
  // The light under this computer's keys: a Mac's, and Linux laptops' that have one.
  const keyboard = {
    get: async () => { const k = (await sys().keyLight()) || {}; return Number.isFinite(k.level) ? { level: k.level } : null; },
    set: async (v) => { await sys().setKeyLight(level(v)); return true; },
  };
  const bluetooth = {
    get: async () => { const b = (await sys().bt()) || {}; return { on: !!b.radio, devices: (b.devices || []).map((d) => ({ id: String(d.id), name: str(d.name, 200), connected: !!d.connected, audio: !!d.audio })) }; },
    set: async (on) => { await sys().btRadio(on === true); return true; },
    connect: async (id, on = true) => { await sys().btConnect(String(id), on === true); return true; },
  };
  const windows = {
    list: async () => {
      const w = await sys().wins();
      const one = (min) => (x) => ({ id: x.wid, app: str(x.app, 300), title: str(x.title, 300), minimized: min, front: !min && x.wid === w.front, ...(min ? {} : { x: x.x, y: x.y, width: x.w, height: x.h }) });
      return [...w.windows.map(one(false)), ...w.minimized.map(one(true))];
    },
    // As the Deck's window space has it: the running apps with their windows, and where on its display each one is, 0 to 1.
    board: async () => {
      const b = await S.deck().board();
      return {
        apps: b.apps.map((a) => ({ name: str(a.name, 200), icon: str(a.icon, 200000), windows: a.windows.map((w) => ({ id: w.wid, title: str(w.title, 200), minimized: !!w.min, front: w.wid === b.front, display: w.display, ...(w.f ? { x: w.f[0], y: w.f[1], width: w.f[2], height: w.f[3] } : {}) })) })),
        displays: b.displays.map((d) => ({ id: d.id, name: str(d.name, 200), primary: !!d.main, width: d.w, height: d.h })),
        // The virtual desktops, where the system tells of them, with the windows on the ones not shown.
        desktops: (b.desks || []).map((d) => ({ id: d.id, name: str(d.name, 200), current: !!d.on, ...(d.display ? { display: d.display } : {}),
          windows: d.windows.map((w) => { const a = [...b.apps, ...b.known].find((x) => x.key === w.key) || {}; return { id: w.wid, title: str(w.title, 200), app: str(a.name, 200), icon: str(a.icon, 200000), display: w.display, ...(w.f ? { x: w.f[0], y: w.f[1], width: w.f[2], height: w.f[3] } : {}) }; }) })),
        can: { add: !!(b.deskCan && b.deskCan.add), move: !!(b.deskCan && b.deskCan.move) },
      };
    },
    // To a virtual desktop ('new': a new one), or a window onto it (Windows).
    desktop: async (desk, id) => {
      if (typeof desk !== 'string' || !desk || (id !== undefined && !Number.isFinite(id))) refuse('a desktop, and maybe a window');
      await (id === undefined ? sys().deskGo(desk) : sys().deskMove(id, desk));
      return true;
    },
    act: async (id, what) => {
      // To the front as it is: Windows' restore would make a maximized one smaller.
      if (what === 'front' && win) { (S.d.helper || refuse('TwinDesk’s helper isn’t running')).send('winRaise', { wid: Number.isFinite(id) ? id : refuse('id') }); return true; }
      const op = { minimize: 'min', restore: 'restore', front: 'restore', close: 'close' }[what] || refuse('front, minimize, restore or close');
      await sys().winOp(Number.isFinite(id) ? id : refuse('id'), op);
      return true;
    },
    place: async (id, r) => {
      if (!Number.isFinite(id) || !isObj(r) || ![r.x, r.y, r.width, r.height].every(Number.isFinite)) refuse('id, {x, y, width, height}');
      await sys().frame(id, { x: r.x, y: r.y, w: r.width, h: r.height });
      return true;
    },
    // Into a part of its display, 0 to 1 of what the taskbar or the menu bar leaves; display: of that one, next: of the one after it.
    // Without a part it keeps its place and size there.
    snap: async (id, r, o) => {
      const part = isObj(r) ? r : null, n = part && [part.x, part.y, part.width, part.height];
      if (!Number.isFinite(id) || (n && !n.every((v) => Number.isFinite(v) && v >= 0 && v <= 1))) refuse('id, {x, y, width, height} from 0 to 1');
      const all = await sys().wins(), w = { x: 0, y: 0, w: 900, h: 650, ...([...all.windows, ...all.minimized].find((x) => x.wid === id) || refuse('That window is gone')) }, ds = sys().displays();
      if (!ds.length) refuse('No display');
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2, on = Math.max(0, ds.findIndex((d) => cx >= d.x && cx < d.x + d.w && cy >= d.y && cy < d.y + d.h));
      const from = ds[on], to = o && o.next === true ? ds[(on + 1) % ds.length] : (o && ds.find((d) => d.id === String(o.display))) || from, fit = (v) => Math.min(1, Math.max(0, v));
      const p = part || { x: fit((w.x - from.x) / from.w), y: fit((w.y - from.y) / from.h), width: Math.min(1, w.w / to.w), height: Math.min(1, w.h / to.h) };
      const x = Math.min(p.x, 1 - p.width), y = Math.min(p.y, 1 - p.height);
      await sys().frame(id, { x: Math.round(to.x + x * to.w), y: Math.round(to.y + y * to.h), w: Math.round(p.width * to.w), h: Math.round(p.height * to.h) });
      return true;
    },
  };
  const apps = {
    list: async (o) => (await sys().apps()).map((a) => ({ id: a.id, name: a.name, ...(o && o.icons === true ? { icon: str(a.icon, 200000) } : {}) })),
    open: async (id) => { await sys().openApp(String(id)); return true; },
  };
  // The system's own Share for files, at the pointer: the Mac's menu (AirDrop is in it), Windows' Share (nearby sharing).
  // The person picks where they go there. None on Linux.
  const share = async (paths) => {
    const l = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string' && require('path').isAbsolute(p) && require('fs').existsSync(p)).slice(0, 200);
    if (!l.length) refuse('No files');
    if (mac) new S.el.ShareMenu({ filePaths: l }).popup();
    else if (win) (S.d.helper || refuse('TwinDesk’s helper isn’t running')).send('share', { paths: l, title: require('path').basename(l[0]) });
    else refuse('This system has no Share');
    return true;
  };
  // What this computer has of it: {sound, mixer, media, brightness, keyboard, bluetooth, windows, apps, share}.
  const can = () => {
    const c = sys().caps();
    return { sound: !!c.audio, mixer: !!c.mixer, media: true, brightness: !!c.bright, keyboard: mac || (!win && !!c.bright), bluetooth: !!c.bt, windows: !!c.windows, apps: true, share: mac || win };
  };
  // {dark, cpu, memory, temp}: cpu and memory 0–1 (the processor since the last ask), temp in °C or null.
  const state = async () => {
    const st = (await sys().state()) || {}, p = sys().perf(st);
    return { dark: !!st.dark, cpu: p.cpu, memory: p.ram, temp: Number.isFinite(p.temp) ? p.temp : null };
  };
  return { can, sound, mixer, media, brightness, keyboard, bluetooth, windows, apps, share, state };
}

module.exports = { api };
