// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's real clipboard through the C++ (board_mac.mm, board_x11.cpp) and through what today's app uses: Electron's, and the
// Mac helper's watcher. What one puts on it the other has to read the same, and both have to tell of the same copies.
// It writes over what's on the clipboard. ELECTRON=<path to electron> node board.js <program> [board-watch, on a Mac]
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { started } = require('./board-started.js');
const mac = process.platform === 'darwin', win = process.platform === 'win32';
const [program, watcher] = process.argv.slice(2);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

(async () => {
  const ours = started(program, []), app = started(process.env.ELECTRON, [path.join(__dirname, 'board-electron.js')]), other = mac ? started(watcher, []) : null;
  await app.first();
  let bad = 0;
  const scene = async (name, fn) => {
    const t = Date.now();
    try { await fn(); console.log(`ok   ${name}  ${Date.now() - t} ms`); } catch (e) { bad++; console.log(`FAIL ${name}\n     ${String(e.message).slice(0, 1500).replace(/\n/g, '\n     ')}`); }
  };
  const brief = (p) => p && { w: p.w, h: p.h, look: p.look };

  await scene('text, both ways', async () => {
    for (const t of ['one', 'Grüße 💻 — 你好 العربية', 'a\nb\r\nc\td', ' spaces ', 'e\u0301 é', '\u0000x', 'z'.repeat(256 * 1024), '💻'.repeat(5000)]) {
      await ours.ask('put', { text: t });
      const theirs = (await app.ask('text')).text;
      await app.ask('put', { text: t });
      const own = (await app.ask('text')).text;
      // Windows' text ends at a NUL, for Electron too: there ours reads what Electron does.
      assert.deepStrictEqual([theirs === t, (await ours.ask('text')).text === (win ? own : t)], [own === t, true], JSON.stringify(t.slice(0, 20)));
    }
  });
  await scene('a picture, both ways, is the same one', async () => {
    for (const o of [{ w: 300, h: 200 }, { w: 1, h: 1 }, { w: 641, h: 33, alpha: true }, { w: 1920, h: 1080 }]) {
      const { png } = await app.ask('made', o), size = `${o.w}x${o.h}`;
      const put = await ours.ask('put picture', { png });
      assert.ok(put.ok, size);
      assert.match(put.thumb, /^data:image\/png;base64,./);
      const mine = (await ours.ask('picture')).picture, theirs = (await app.ask('picture')).picture;
      assert.deepStrictEqual(brief(mine), brief(put.picture), `${size}: read back, it looks another`);
      assert.deepStrictEqual([theirs.w, theirs.h], [o.w, o.h]);
      const far = (await app.ask('apart', { a: png, b: theirs.png })).apart;
      assert.ok(far <= 3, `${size}: Electron reads ours ${far} off`);
      await app.ask('put picture', { png });
      const back = (await ours.ask('picture')).picture;
      assert.deepStrictEqual(brief(back), brief(put.picture), `${size}: from Electron, it looks another`);
      const off = (await app.ask('apart', { a: png, b: back.png })).apart;
      assert.ok(off <= 3, `${size}: we read Electron's ${off} off`);
    }
  });
  await scene('two pictures don’t look the same', async () => {
    const looks = new Set();
    for (const o of [{ w: 300, h: 200 }, { w: 300, h: 200, alpha: true }, { w: 300, h: 201 }]) looks.add((await ours.ask('put picture', { png: (await app.ask('made', o)).png })).picture.look);
    assert.strictEqual(looks.size, 3);
  });
  await scene('a picture over 10 MB is made smaller', async () => {
    const { png } = await app.ask('made', { w: 2600, h: 1700, noise: true });
    await app.ask('put picture', { png });
    const a = (await ours.ask('picture')).picture, b = (await app.ask('picture')).picture;
    assert.ok(a.size > 0 && a.size <= 10 * 1024 * 1024, `${a.size} bytes`);
    assert.ok(Math.abs(a.w - b.w) <= b.w * 0.1 && Math.abs(a.h - b.h) <= b.h * 0.1, `${a.w}x${a.h}, Electron's ${b.w}x${b.h}`);
  });
  await scene('a big picture holds up nothing else of the engine', async () => {
    const { png } = await app.ask('made', { w: 2600, h: 1700, noise: true });
    for (let k = 0; k < 3; k++) {
      const { most, work, idle, took } = await ours.ask('held', { png }), said = `${Math.round(took)} ms for the picture; the engine's thread held ${most.toFixed(1)} ms at most, ${work.toFixed(1)} of its own work; an idle thread ${idle.toFixed(1)}`;
      console.log(`     ${said}`);
      // A computer that's busy with something else holds up the idle thread as well.
      assert.ok(took > 200 && work < 25 && most - idle < 50, said);
    }
  });
  if (mac) await scene('as other programs copy: TIFF, an image, text with a picture, files, rubbish, nothing', async () => {
    const { png } = await app.ask('made', { w: 120, h: 80 }), b64 = (s) => Buffer.from(s).toString('base64');
    const file = path.join(os.tmpdir(), `board ${process.pid}.txt`);
    fs.writeFileSync(file, 'x');
    for (const [op, m] of [['tiff', { png }], ['image', { png }], ['copy', { types: { 'public.utf8-plain-text': b64('cell'), 'public.png': png } }], ['files', { files: [file] }],
      ['copy', { types: { 'public.png': b64('not a picture') } }], ['copy', { types: { 'public.png': png.slice(0, 400) } }], ['copy', { types: {} }], ['copy', { types: { 'public.html': b64('<b>x</b>') } }]]) {
      await other.ask(op, m);
      const all = async (who) => { const p = (await who.ask('picture')).picture; return { text: (await who.ask('text')).text, picture: p && [p.w, p.h] }; };
      assert.deepStrictEqual(await all(ours), await all(app), `${op} ${Object.keys(m.types || m)}`);
      assert.deepStrictEqual(await ours.ask('files'), { files: (await other.ask('fileSource')).files.length > 0 }, op);
    }
    fs.unlinkSync(file);
  });
  if (mac) await scene('copies are told of as today, with a password manager’s marks', async () => {
    const x = Buffer.from('x').toString('base64'), text = { 'public.utf8-plain-text': x };
    await ours.ask('watch', { on: true }); await other.ask('watch', { on: true });
    await wait(700);
    for (const types of [text, { ...text, 'org.nspasteboard.ConcealedType': x }, { ...text, 'org.nspasteboard.TransientType': x }, text, { ...text, 'com.agilebits.onepassword': x }, { ...text, 'org.nspasteboard.AutoGeneratedType': x }, { ...text, 'com.apple.is-remote-clipboard': x }]) {
      await other.ask('copy', { types });
      await wait(1100);
      const { concealed, remote } = await other.ask('info');
      assert.deepStrictEqual(await ours.ask('info'), { concealed, remote });
    }
    await ours.ask('watch', { on: false }); await other.ask('watch', { on: false });
    await other.ask('copy', { types: text });
    await wait(700);
    assert.deepStrictEqual(ours.copies, other.copies);
    assert.strictEqual(ours.copies.length, 8, 'told of each once, and of what was there first');
    assert.ok(ours.copies[0].initial && !ours.copies[1].initial && ours.copies[2].concealed && ours.copies[7].remote);
  });
  if (mac) await scene('a text read off the main thread', async () => {
    await app.ask('put', { text: 'far away' });
    assert.deepStrictEqual(await ours.ask('remote'), { text: 'far away' });
  });
  if (!mac) await scene('a picture that comes in pieces, a password manager’s mark, nothing, rubbish', async () => {
    const { png } = await app.ask('made', { w: 1500, h: 900, noise: true });
    await app.ask('put picture', { png });
    const back = (await ours.ask('picture')).picture;
    assert.ok(back.size > 3e6, `${back.size} bytes`);
    assert.strictEqual((await app.ask('apart', { a: png, b: back.png })).apart, 0);
    const b64 = (x) => Buffer.from(x).toString('base64'), raw = (f) => `electron application/osclipboard;format="${f}"`, hint = raw('x-kde-passwordManagerHint'), off = Buffer.alloc(4).toString('base64');
    const marks = win ? [[{ [raw('ExcludeClipboardContentFromMonitorProcessing')]: b64('x') }, true], [{ [raw('Clipboard Viewer Ignore')]: b64('x') }, true], [{ [raw('CanIncludeInClipboardHistory')]: off }, true], [{ [raw('CanIncludeInClipboardHistory')]: Buffer.from([1, 0, 0, 0]).toString('base64') }, false]]
      : [[{ [hint]: b64('secret') }, true], [{ [hint]: b64('other') }, false]];
    for (const [types, secret] of [[{ 'text/plain': b64('x') }, false], ...marks.map(([m, is]) => [{ 'text/plain': b64('x'), ...m }, is]), [{ 'text/html': b64('<b>x</b>') }, false]]) {
      await app.ask('copy', { types });
      const { concealed } = await app.ask('concealed');
      assert.deepStrictEqual([await ours.ask('info'), (await ours.ask('text')).text, (await ours.ask('picture')).picture], [{ concealed, remote: false }, (await app.ask('text')).text, null], JSON.stringify(types));
      assert.strictEqual(concealed, secret);
    }
    for (const x of ['not a picture', Buffer.from(png, 'base64').subarray(0, 5000)]) assert.strictEqual((await ours.ask('put picture', { png: b64(x) })).ok, false);
    // What a file says beside its pixels (where a photo was taken) stays here.
    const small = Buffer.from((await app.ask('made', { w: 30, h: 20 })).png, 'base64'), note = Buffer.from('tEXtComment\0a secret place'), sum = Buffer.alloc(4), len = Buffer.alloc(4);
    sum.writeUInt32BE(require('zlib').crc32(note)); len.writeUInt32BE(note.length - 4);
    const said = Buffer.concat([small.subarray(0, 33), len, note, sum, small.subarray(33)]);
    assert.ok((await ours.ask('put picture', { png: said.toString('base64') })).ok);
    assert.ok(!Buffer.from((await ours.ask('picture')).picture.png, 'base64').includes('secret'));
  });
  if (win) await scene('copies are told of once each, and nothing when not watched', async () => {
    await ours.ask('watch', { on: true }); await wait(300);
    for (const t of ['a', 'b', 'c']) { await app.ask('put', { text: t }); await wait(300); }
    await app.ask('put picture', { png: (await app.ask('made', { w: 90, h: 60 })).png }); await wait(500);
    await ours.ask('watch', { on: false }); await app.ask('put', { text: 'd' }); await wait(300);
    assert.deepStrictEqual(ours.copies.map((c) => c.initial), [true, false, false, false, false]);
  });
  if (!mac && !win) await scene('the program that copied is gone, or never answers', async () => {
    await app.ask('put', { text: 'x' });
    app.end(); await wait(1000);
    assert.deepStrictEqual([(await ours.ask('text')).text, (await ours.ask('picture')).picture], ['', null]);
    await ours.ask('put', { text: 'ours' });
    assert.strictEqual((await ours.ask('text')).text, 'ours');
  });
  for (const x of [ours, app, other]) if (x) x.end();
  if (!bad) console.log('all the same');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
