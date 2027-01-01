// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's app over today's profile, in both modes: a profile written by today's own files (mac/store.js, mac/identity.js), the real window and the
// real engine on it, each page opened in its web view without an error, and after quitting the settings, the certificate and the paired devices there
// as they were. The window starts this file as its engine; it starts the real one and passes everything on, and asks the page between it.
//   node native/shell/test/native-pages-mac.js <twindesk-shell> <twindesk-engine> <app folder> [folder for the log]      (also runs on Linux)
'use strict';
const cp = require('child_process'), fs = require('fs'), net = require('net'), path = require('path');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const frame = (m) => { const s = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(4); h.writeUInt32LE(s.length); return Buffer.concat([h, s]); };
function frames(stream, on) { let b = Buffer.alloc(0); stream.on('data', (d) => { for (b = Buffer.concat([b, d]); b.length >= 4 && b.length >= 4 + b.readUInt32LE(0);) { const n = 4 + b.readUInt32LE(0), whole = b.subarray(0, n); b = b.subarray(n); on(JSON.parse(whole.subarray(4)), whole); } }); }

if (process.env.TD_PAGES_SOCKET) { // between the window and the engine
  const to = fs.createWriteStream(null, { fd: 3 }), from = new net.Socket({ fd: 4 }), test = net.connect(process.env.TD_PAGES_SOCKET);
  const p = cp.spawn(process.env.TD_PAGES_ENGINE, process.argv.slice(2), { stdio: ['ignore', 'inherit', 'inherit', 'pipe', 'pipe', 5] });
  frames(p.stdio[3], (m, whole) => { to.write(whole); if (m.op === 'win.new') test.write(frame({ id: m.id, style: String(m.titleBarStyle) })); });
  frames(from, (m, whole) => { if (m.r >= 9e8) test.write(frame(m)); else p.stdio[4].write(whole); });
  frames(test, (m) => to.write(frame({ op: 'win.eval', ...m })));
  for (const s of [p.stdio[4], from, to, test]) s.on('error', () => {});
  from.on('end', () => p.stdio[4].end());
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => {});
  p.on('exit', (c, s) => process.exit(s ? 99 : c));
} else {
  const assert = require('assert'), crypto = require('crypto'), os = require('os');
  const ROOT = path.join(__dirname, '../../..'), [shell, engine, app, seen] = process.argv.slice(2);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpm-'));
  let bad = 0;
  const end = setTimeout(() => { console.log('FAIL took too long'); process.exit(1); }, 120000);
  const until = async (what, fn, ms = 30000) => { for (const over = Date.now() + ms; ; await sleep(100)) { const x = await fn(); if (x) return x; if (Date.now() > over) throw new Error('never ' + what); } };
  const step = async (what, fn) => { try { const x = await fn(); console.log(`ok   ${what}${x ? ', ' + x : ''}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };

  async function one(multi, port) {
    const data = path.join(home, multi ? 'multi' : 'one'), what = multi ? 'several: ' : '';
    for (const k of Object.keys(require.cache)) if (k.startsWith(path.join(ROOT, 'mac'))) delete require.cache[k];
    const store = require(path.join(ROOT, 'mac/store.js')), identity = require(path.join(ROOT, 'mac/identity.js'));
    store.init(data);
    const s = store.loadSettings();
    // What people have changed, here and there in it.
    Object.assign(s.app, { tcpPort: port, udpPort: port + 1, hud: false }), s.updates.auto = false, s.bitrateMbps = 45, s.kvm.pcSide = 'left', s.kvm.speed = 1.5, s.kvm.mouse = true, s.kvm.keyboard = true;
    Object.assign(s.keys, { swapCtrlCmd: false, hotkey: 'F13' }), Object.assign(s.clipboard, { enabled: true, maxKB: 512 }), Object.assign(s.files, { acceptDrops: true, folder: home, outboxHours: 48 });
    Object.assign(s.ui, { setupDone: true, theme: 'dark' }), s.notifs.muted = ['org.example.chat'], s.wake.peers = { ['a'.repeat(32)]: { name: 'Büro-PC', macs: ['02:00:00:00:00:01'], address: '192.0.2.7', at: 1 } };
    const me = identity.load(s), now = Date.now();
    store.saveSettings(s);
    const devices = [['a'.repeat(32), 'Büro-PC', 'windows'], ['b'.repeat(32), 'Tab', 'android']].map(([id, name, o]) => ({ id, name, os: o, tokenHash: crypto.createHash('sha256').update(id).digest('hex'), pairedAt: now - 5000, lastSeen: now - 5000 }));
    store.write('paired.json', devices), store.write('multi.json', { on: multi });
    const read = (n) => JSON.parse(fs.readFileSync(path.join(data, n), 'utf8')), was = read('settings.json');

    const sock = path.join(home, `s${port}`), server = net.createServer(), waits = new Map();
    let relay = null, win = 0, n = 9e8, log = '';
    server.on('connection', (c) => { relay = c; c.on('error', () => {}); frames(c, (m) => { if (m.r) { const w = waits.get(m.r); waits.delete(m.r); if (w) w(m); } else if (m.style.startsWith('hidden') && !win) win = m.id; }); });
    await new Promise((ok) => server.listen(sock, ok));
    const js = (code) => new Promise((ok, no) => {
      const i = ++n, t = setTimeout(() => { waits.delete(i); no(new Error('the page didn’t answer')); }, 10000);
      waits.set(i, (m) => { clearTimeout(t); m.err ? no(new Error(m.err)) : ok(m.v ? JSON.parse(m.v) : undefined); });
      relay.write(frame({ i, id: win, code }));
    });
    const p = cp.spawn(shell, [`--engine=${path.join(home, 'engine')}`, `--app=${app}`], { env: { ...process.env, MACSHARE_PROFILE: data, MACSHARE_DEV_NAME: 'My Mac', TD_PAGES_SOCKET: sock, TD_PAGES_ENGINE: engine }, stdio: ['ignore', 'pipe', 'pipe'] });
    let code = null;
    p.on('exit', (c, sig) => { code = sig || c; });
    for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
    const errors = () => log.split('\n').filter((l) => /\[page\]|didn.t load|crashed|Sanitizer/.test(l));
    try {
      await step(what + 'today’s profile: its devices and name are on the page', async () => {
        await until('a window', () => { if (code !== null) throw new Error('it ended: ' + code); return win; });
        await until('its page', () => js('!!(window.UI && window.macshare && document.querySelector(".nav-item[aria-controls]"))').catch(() => false));
        await js('(window.__bad = [], addEventListener("error", (e) => __bad.push(String(e.message))), addEventListener("unhandledrejection", (e) => __bad.push(String(e.reason && e.reason.message || e.reason))), ((was) => { console.error = (...a) => { __bad.push(a.map(String).join(" ")); was(...a); }; })(console.error), true)');
        const st = await js('macshare.getState().then((s) => ({ id: s.macId, paired: (s.paired || []).map((d) => [d.id, d.name]) }))');
        assert.deepStrictEqual(st, { id: me.macId, paired: devices.map((d) => [d.id, d.name]) });
      });
      await step(what + 'every page opens', async () => {
        // Those in the sidebar show themselves; another device's own (Messages, a web device's) may send us to one that does.
        const pages = await js('[...document.querySelectorAll(".nav-item[aria-controls]")].map((b) => [b.getAttribute("aria-controls"), !!b.offsetParent])'), wrong = [];
        const own = pages.filter((x) => x[1]).length;
        for (const [id, mine] of pages) {
          const had = errors().length;
          await js(`(__bad.length = 0, UI.go(${JSON.stringify(id.slice(5))}), true)`);
          await sleep(150);
          const r = await js('((e) => ({ bad: __bad, at: e ? e.id : "", high: e ? e.offsetHeight : 0, text: e ? e.innerText.trim().length : 0 }))(document.querySelector(".page:not([hidden])"))');
          const why = r.bad.concat(errors().slice(had)).join(' | ') || (!r.at || (mine && r.at !== id) ? `${r.at || 'nothing'} is shown` : r.high < 40 || r.text < 10 ? 'empty' : '');
          if (why) wrong.push(`${id.slice(5)}: ${why}`);
        }
        assert(!wrong.length, wrong.join('\n'));
        assert(own >= 10, `only ${own} in the sidebar`);
        return `${pages.length}, ${own} of them in the sidebar`;
      });
    } catch (e) { bad++; console.log(`FAIL ${what}${e.message}`); }
    await step(what + 'it quits', async () => { p.kill('SIGTERM'); await until('ended', () => code !== null, 15000); assert.strictEqual(code, 0); });
    await step(what + 'settings, certificate and devices are kept, and today’s app reads them', async () => {
      const differs = (a, b, at = '') => Object.keys(a).flatMap((k) => (a[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? differs(a[k], (b || {})[k], `${at}${k}.`) : require('util').isDeepStrictEqual(a[k], (b || {})[k]) ? [] : [`${at}${k}: ${JSON.stringify(a[k])} is now ${JSON.stringify((b || {})[k])}`]));
      const lost = differs(was, read('settings.json')).filter((x) => !x.startsWith('ui.tab:')); // the page we left it on
      assert(!lost.length, lost.join('\n'));
      assert.deepStrictEqual(read('paired.json'), devices);
      const again = identity.load(store.loadSettings());
      assert.deepStrictEqual([again.macId, again.fp, store.read('multi.json', {}).on], [me.macId, me.fp, multi]);
    });
    if (errors().length) bad++, console.log('FAIL errors:\n' + errors().join('\n'));
    if (code === null) p.kill('SIGKILL');
    if (bad) console.log(log.split('\n').slice(-25).join('\n'));
    if (seen) fs.mkdirSync(seen, { recursive: true }), fs.writeFileSync(path.join(seen, `pages-${multi ? 'several' : 'one'}.txt`), log);
    server.close();
  }
  (async () => {
    fs.writeFileSync(path.join(home, 'engine'), `#!/bin/sh\nexec "${process.execPath}" "${__filename}" "$@"\n`, { mode: 0o755 });
    await one(false, 48510);
    await one(true, 48520);
    clearTimeout(end), fs.rmSync(home, { recursive: true, force: true });
    process.exit(bad ? 1 : 0);
  })();
}
