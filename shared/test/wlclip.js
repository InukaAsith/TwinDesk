// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/wlclip.js with wl-paste / wl-copy faked: when it's used (#97), and the clipboard calls
// clip.js, fclip.js, clipimage.js and eclip.js make through it.
// Run with: node shared/test/wlclip.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const { wlClipboard, probedClipboard, probeDataControl, wanted } = require('../../linux/wlclip.js');
const eclip = require('../eclip.js');

// Used on Wayland only, not on GNOME (no data-control), only with wl-clipboard installed.
const has = () => true;
assert.strictEqual(wanted({ WAYLAND_DISPLAY: 'wayland-1', XDG_CURRENT_DESKTOP: 'Hyprland' }, has), true);
assert.strictEqual(wanted({ WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'KDE' }, has), true);
assert.strictEqual(wanted({ WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, has), false, 'GNOME');
assert.strictEqual(wanted({ DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'KDE' }, has), false, 'X11');
assert.strictEqual(wanted({ WAYLAND_DISPLAY: 'wayland-1' }, () => false), false, 'not installed');

// A fake wl-clipboard: `board` is the compositor's clipboard (type → Buffer).
const board = new Map();
const run = (cmd, args, opts, cb) => {
  assert.strictEqual(cmd, 'wl-paste');
  if (args[0] === '--list-types') return cb(null, Buffer.from([...board.keys()].join('\n') + (board.size ? '\n' : '')));
  const type = args[args.indexOf('--type') + 1];
  const want = type === 'text' ? [...board.keys()].find((t) => t.startsWith('text/plain')) : type;
  if (!want || !board.has(want)) return cb(Object.assign(new Error('Nothing is copied'), { code: 1 }));
  return cb(null, board.get(want));
};
const start = (cmd, args) => {
  assert.strictEqual(cmd, 'wl-copy');
  const p = new EventEmitter();
  const chunks = [];
  p.stdin = Object.assign(new EventEmitter(), { end: (d) => { chunks.push(Buffer.from(d)); board.clear(); board.set(args[1], Buffer.concat(chunks)); } });
  setImmediate(() => p.emit('spawn'));
  return p;
};
const nativeImage = { createEmpty: () => ({ isEmpty: () => true }), createFromBuffer: (b) => ({ isEmpty: () => !b.length, png: b }) };
const cb = wlClipboard({ run, start, nativeImage });

(async () => {
  assert.strictEqual(await cb.readText(), '', 'empty clipboard: no text, no error');
  assert.deepStrictEqual(await cb.availableFormats(), []);

  // Another app copies text: it's seen (Electron's wasn't); ours reaches the other apps.
  board.set('text/plain;charset=utf-8', Buffer.from('from another app'));
  assert.strictEqual(await cb.readText(), 'from another app');
  await cb.writeText('from the Mac ✓');
  assert.strictEqual(board.get('text/plain;charset=utf-8').toString('utf8'), 'from the Mac ✓');

  // KeePassXC's secret: concealed, through eclip as on every platform.
  board.clear();
  board.set('text/plain;charset=utf-8', Buffer.from('hunter2'));
  board.set('x-kde-passwordManagerHint', Buffer.from('secret'));
  assert.strictEqual(await eclip.isConcealed(cb), true, 'a password manager’s copy');
  board.delete('x-kde-passwordManagerHint');
  assert.strictEqual(await eclip.isConcealed(cb), false);

  // Pictures: read when there is a PNG, written as one.
  assert.strictEqual((await cb.readImage()).isEmpty(), true, 'no picture');
  board.clear();
  board.set('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.strictEqual((await cb.readImage()).isEmpty(), false);
  assert.strictEqual(await eclip.hasImage(cb), true);
  await cb.writeImage({ toPNG: () => Buffer.from('png!') });
  assert.strictEqual(board.get('image/png').toString(), 'png!');

  // A file manager's copied files (fclip.js).
  board.clear();
  board.set('x-special/gnome-copied-files', Buffer.from('copy\nfile:///home/a.txt'));
  const s = await eclip.snapshot(cb);
  assert.strictEqual((await s.raw('x-special/gnome-copied-files')).toString(), 'copy\nfile:///home/a.txt');
  assert.strictEqual((await s.raw('text/uri-list')).length, 0, 'absent: empty');

  // #478: wl-paste --watch exits at once without data-control (each read would pop up a window),
  // keeps running with it. Fake wl-paste --watch either way.
  const watcher = (exits) => (cmd, args) => {
    assert.strictEqual(cmd, 'wl-paste');
    assert.deepStrictEqual(args, ['--watch', 'true']);
    const p = new EventEmitter();
    p.killed = false;
    p.kill = () => { p.killed = true; setImmediate(() => p.emit('exit', null, 'SIGTERM')); };
    if (exits) setImmediate(() => p.emit('exit', 1, null));
    return p;
  };
  assert.strictEqual(await probeDataControl(watcher(false), 20), true, 'still watching: data-control');
  assert.strictEqual(await probeDataControl(watcher(true), 20), false, 'refused: no data-control');
  assert.strictEqual(await probeDataControl(() => { throw new Error('ENOENT'); }, 20), false);
  const noSpawn = () => { const p = new EventEmitter(); setImmediate(() => p.emit('error', new Error('ENOENT'))); return p; };
  assert.strictEqual(await probeDataControl(noSpawn, 20), false);

  // Without data-control, Electron's clipboard is read and written instead of wl-paste/wl-copy.
  const electron = { readText: () => 'electron text', writeText: (t) => { electron.wrote = t; } };
  const log = console.log; console.log = () => {};
  const fallback = probedClipboard({ run: () => assert.fail('wl-paste must not run'), start: watcher(true), wait: 20, electron, nativeImage });
  assert.strictEqual(await fallback.readText(), 'electron text');
  await fallback.writeText('x');
  assert.strictEqual(electron.wrote, 'x');
  // Electron 44's clipboard (no readImage/writeImage): pictures through read() and write() (#478 follow-up:
  // every return to the computer threw "readImage is not a function").
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const e44 = {
    readText: () => '', writeText() {},
    read: async () => [{ types: ['image/png'], getType: async () => ({ arrayBuffer: async () => png }) }],
    write: async (items) => { e44.items = items; },
  };
  const fb44 = probedClipboard({ run: () => assert.fail('wl-paste must not run'), start: watcher(true), wait: 20, electron: e44, nativeImage });
  const img = await fb44.readImage();
  assert.ok(!img.isEmpty(), 'the picture is read through read()');
  e44.read = async () => [];
  assert.ok((await fb44.readImage()).isEmpty(), 'no picture: empty, not an error');
  // KDE without data-control (#478 follow-up): texts through Klipper over D-Bus, which a background app can
  // set and read (Electron's clipboard from the background reached nothing: "on the clipboard", pasted the old).
  let klip = 'copied on this computer';
  const qrun = (cmd, args, opts, cb) => {
    assert.strictEqual(cmd, 'qdbus6');
    assert.deepStrictEqual(args.slice(0, 2), ['org.kde.klipper', '/klipper']);
    if (args[2] === 'getClipboardContents') return cb(null, klip + '\n');
    if (args[2] === 'setClipboardContents') { klip = args[3]; return cb(null, ''); }
    return cb(new Error('no such method'));
  };
  const e2 = { readText: () => 'stale', writeText: (t) => { e2.wrote = t; }, readImage: () => ({ isEmpty: () => false, kind: 'electron' }), availableFormats: () => ['image/png'] };
  const kdeEnv = { XDG_CURRENT_DESKTOP: 'KDE' };
  const kde = probedClipboard({ run: qrun, qdbus: 'qdbus6', start: watcher(true), wait: 20, electron: e2, nativeImage, env: kdeEnv });
  assert.strictEqual(await kde.readText(), 'copied on this computer', 'another app\'s copy is seen');
  await kde.writeText('TD clip test from AMX\nsecond line');
  assert.strictEqual(klip, 'TD clip test from AMX\nsecond line', 'a text from another device reaches the desktop clipboard');
  assert.strictEqual(e2.wrote, undefined, 'not through Electron');
  assert.strictEqual(await kde.readText(), 'TD clip test from AMX\nsecond line', 'read back whole, newline kept, qdbus\'s own dropped');
  assert.strictEqual((await kde.readImage()).kind, 'electron', 'pictures: Electron\'s');
  assert.deepStrictEqual(await kde.availableFormats(), ['image/png']);
  const long = 'x'.repeat(200 * 1024);
  await kde.writeText(long);
  assert.strictEqual(e2.wrote, long, 'longer than a command line takes: Electron\'s');
  // The command-line limit is bytes, not characters: 50k three-byte characters are 150 KB.
  const longUnicode = 'क'.repeat(50 * 1024);
  e2.wrote = undefined;
  await kde.writeText(longUnicode);
  assert.strictEqual(e2.wrote, longUnicode, 'long in bytes, short in characters: Electron\'s');
  // Pictures on KDE: through X11 (Xwayland), whose clipboard KWin hands to Wayland's apps (linux/x11clip.js);
  // Electron's when X11 fails, or there's no Xwayland.
  const pic = { toPNG: () => Buffer.from('png!') };
  const x11 = { available: () => true, writePng: async (b) => { x11.got = b; return !x11.fail; } };
  const e3 = { ...e2, writeImage: (i) => { e3.img = i; } };
  const kdeX = probedClipboard({ run: qrun, qdbus: 'qdbus6', start: watcher(true), wait: 20, electron: e3, nativeImage, env: kdeEnv, x11 });
  await kdeX.writeImage(pic);
  assert.deepStrictEqual([String(x11.got), e3.img], ['png!', undefined], 'a picture from another device: through X11');
  x11.fail = true;
  await kdeX.writeImage(pic);
  assert.strictEqual(e3.img, pic, 'X11 didn\'t take it: Electron\'s');
  x11.writePng = async () => { throw new Error('X refused'); };
  e3.img = null;
  await kdeX.writeImage(pic);
  assert.strictEqual(e3.img, pic, 'X11 failed: Electron\'s');
  const noX = { available: () => false, writePng: () => assert.fail('no Xwayland: X11 not tried') };
  e3.img = null;
  await probedClipboard({ run: qrun, qdbus: 'qdbus6', start: watcher(true), wait: 20, electron: e3, nativeImage, env: kdeEnv, x11: noX }).writeImage(pic);
  assert.strictEqual(e3.img, pic, 'no Xwayland: Electron\'s');
  // Not KDE, or Klipper not running: Electron's, as before.
  const notKde = probedClipboard({ run: () => assert.fail('no qdbus off KDE'), qdbus: 'qdbus6', start: watcher(true), wait: 20, electron: e2, nativeImage, env: { XDG_CURRENT_DESKTOP: 'Hyprland' } });
  assert.strictEqual(await notKde.readText(), 'stale');
  const noKlipper = probedClipboard({ run: (c, a, o, cb) => cb(new Error('The name org.kde.klipper was not provided')), qdbus: 'qdbus6', start: watcher(true), wait: 20, electron: e2, nativeImage, env: kdeEnv });
  assert.strictEqual(await noKlipper.readText(), 'stale', 'Klipper off: Electron\'s');
  console.log = log;
  // With it, wl-clipboard as before.
  board.clear();
  board.set('text/plain;charset=utf-8', Buffer.from('via wl-paste'));
  const direct = probedClipboard({ run, start: watcher(false), wait: 20, electron, nativeImage });
  assert.strictEqual(await direct.readText(), 'via wl-paste');

  console.log('wlclip: ok');
})().catch((e) => { console.error(e); process.exit(1); });
