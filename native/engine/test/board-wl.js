// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux's clipboard on Wayland through the C++ (board_wl.cpp) and through linux/wlclip.js, which today's app uses: on a real
// compositor with data-control; as on KDE (no data-control, Klipper: a stand-in for qdbus); and with neither.
// ELECTRON=<path to electron> node board-wl.js <program> <wlroots|kde|none>, from board-linux.sh
'use strict';

const assert = require('assert');
const cp = require('child_process');
const path = require('path');
const { started } = require('./board-started.js');
const [program, desktop] = process.argv.slice(2);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const wlcopy = (type, data) => cp.execFileSync('wl-copy', type ? ['--type', type] : ['--clear'], { input: data || '', stdio: ['pipe', 'ignore', 'ignore'] });
const brief = (p) => p && { w: p.w, h: p.h, look: p.look };

(async () => {
  const ours = started(program, []), app = started(process.env.ELECTRON, ['--ozone-platform=x11', path.join(__dirname, 'board-electron.js')]);
  await app.first();
  let bad = 0;
  const scene = async (name, fn) => {
    const t = Date.now();
    try { await fn(); console.log(`ok   ${name} [${desktop}]  ${Date.now() - t} ms`); } catch (e) { bad++; console.log(`FAIL ${name} [${desktop}]\n     ${String(e.message).slice(0, 1500).replace(/\n/g, '\n     ')}`); }
  };
  const text = async (who) => (await who.ask('text')).text, picture = async (who) => (await who.ask('picture')).picture;
  // wl-copy takes a moment to have it: until both read it, 3 s at most.
  const both = async (read, want, what) => {
    let got;
    for (const end = Date.now() + 3000; Date.now() < end; await wait(30)) {
      got = await Promise.all([read(ours), read(app)]);
      try { assert.deepStrictEqual(got, [want, want]); return; } catch (_) { /* not yet */ }
    }
    const short = (x) => (typeof x === 'string' && x.length > 80 ? `${x.slice(0, 80)}… (${x.length})` : x);
    assert.fail(`${what}: ours ${JSON.stringify(short(got[0]))}, today's ${JSON.stringify(short(got[1]))}, not ${JSON.stringify(short(want))}`);
  };

  await scene('text, both ways', async () => {
    const l = ['one', 'Grüße 💻 — 你好 العربية', 'a\nb\r\nc\td', ' spaces ', 'line\n', 'two\n\n', '-n', '💻'.repeat(5000), 'z'.repeat(119 * 1024)];
    if (desktop === 'wlroots') l.push('z'.repeat(256 * 1024));
    for (const [k, t] of l.entries()) for (const who of [ours, app]) {
      const x = `${/^[ -]/.test(t) ? t[0] : ''}${who === ours ? 'o' : 'a'}${k}${t}`;
      assert.ok((await who.ask('put', { text: x })).ok);
      await both(text, x, `${who === ours ? 'ours' : "today's"} put ${JSON.stringify(x.slice(0, 20))}`);
    }
    if (desktop === 'kde') for (const who of [ours, app]) { // too long for Klipper's command: X11's
      const x = `${who === ours}${'y'.repeat(130 * 1024)}`;
      await who.ask('put', { text: x });
      assert.ok((await app.ask('x text')).text === x, 'a long one on X11');
    }
  });
  await scene('a picture, both ways, is the same one', async () => {
    for (const o of [{ w: 300, h: 200 }, { w: 641, h: 33, alpha: true }, { w: 1920, h: 1080 }]) {
      const { png } = await app.ask('made', o), { ok, picture: made } = await ours.ask('put picture', { png });
      assert.ok(ok);
      const see = async (who) => { const p = await picture(who); return p && [p.w, p.h]; };
      await both(see, [o.w, o.h], 'ours put');
      assert.deepStrictEqual(brief(await picture(ours)), brief(made));
      assert.ok((await app.ask('apart', { a: png, b: (await picture(app)).png })).apart <= 3);
      await app.ask('put picture', { png: (await app.ask('made', { w: 7, h: 7 })).png });
      await both(see, [7, 7], "today's put");
      await app.ask('put picture', { png });
      await both(see, [o.w, o.h], "today's put");
      assert.deepStrictEqual(brief(await picture(ours)), brief(made));
    }
  });
  await scene('a big picture holds up nothing else of the engine', async () => {
    const { most, work, idle, took } = await ours.ask('held', { png: (await app.ask('made', { w: 2600, h: 1700, noise: true })).png });
    const said = `${Math.round(took)} ms for the picture; the engine's thread held ${most.toFixed(1)} ms at most, ${work.toFixed(1)} of its own work; an idle thread ${idle.toFixed(1)}`;
    console.log(`     ${said}`);
    assert.ok(work < 25 && most - idle < 50, said);
  });
  if (desktop === 'wlroots') await scene('as other programs copy: a password manager’s mark, HTML, rubbish, too much, nothing', async () => {
    const all = async (who) => { const p = await picture(who); return { text: await text(who), picture: p && [p.w, p.h], concealed: (await who.ask(who === ours ? 'info' : 'concealed')).concealed }; };
    const { png } = await app.ask('made', { w: 120, h: 80 });
    for (const [type, data, want] of [['text/plain', 'plain', { text: 'plain' }], ['x-kde-passwordManagerHint', 'Secret', { concealed: true }], ['x-kde-passwordManagerHint', 'other', {}], ['text/html', '<b>x</b>'],
      ['image/png', Buffer.from(png, 'base64'), { picture: [120, 80] }], ['image/png', 'not a picture', {}], ['image/png', Buffer.from(png, 'base64').subarray(0, 250), {}], ['image/png', Buffer.from(png, 'base64').subarray(0, 292), {}], ['image/png', Buffer.from(png, 'base64').subarray(0, 298)],
      ['text/plain', Buffer.from([0x61, 0xff, 0xe2, 0x82, 0x62]), { text: 'a��b' }], ['text/plain', 'x'.repeat(17 << 20), {}], [null, null, {}]]) {
      wlcopy(type, data);
      await wait(150);
      const [a, b] = [await all(ours), await all(app)], said = `${type}, ${data ? data.length : 0} long`;
      assert.deepStrictEqual(a, b, said);
      if (want) assert.deepStrictEqual(a, { text: '', picture: null, concealed: false, ...want }, said);
    }
  });
  if (desktop === 'wlroots') await scene('a program that never hands over what it copied', async () => {
    wlcopy('text/plain', 'never');
    await wait(150);
    const pids = cp.execFileSync('pgrep', ['-x', 'wl-copy']).toString().split('\n').filter(Boolean);
    const all = (signal) => { for (const p of pids) try { process.kill(Number(p), signal); } catch (_) { /* it had ended */ } };
    all('SIGSTOP');
    const t = Date.now(), got = [await text(ours), await text(app)];
    all('SIGCONT');
    assert.deepStrictEqual(got, ['', '']);
    assert.ok(Date.now() - t > 3500 && Date.now() - t < 8000, `${Date.now() - t} ms`);
    await ours.ask('put', { text: 'after' });
    await both(text, 'after', 'after it');
  });
  await scene('the log', async () => {
    const say = (l) => l.map((x) => x.replace('Electron’s clipboard is used', 'X11’s clipboard is used')); // Electron's there: X11's here
    assert.deepStrictEqual(ours.logs, say(app.logs));
    assert.strictEqual(ours.logs.length, desktop === 'wlroots' ? 0 : 1);
  });
  for (const x of [ours, app]) x.end();
  if (!bad) console.log(`all the same [${desktop}]`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
