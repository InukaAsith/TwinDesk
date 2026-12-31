// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume in TwinDesk without Node.js, the other computer made up here: off it says so; a tab of the other one's waits on the taskbar, in
// the tray and as a notification, and opens; a document comes and opens; what's in front here is offered, and its file sent.
//   node native/engine/test/app-rezume.js [twindesk-engine] [several]   Linux; needs Xvfb, openbox, xdotool, xterm
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), ROOT = path.join(__dirname, '../../..');
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrz-')), data = path.join(home, 'data'), ID = 'a'.repeat(32), TOKEN = 'cd'.repeat(32), port = several ? 48492 : 48490, HERE = several ? ':147' : ':146';
const others = [], ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { await fn(); console.log(`ok   ${what}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };

(async () => {
  for (const d of ['data', 'share', 'tmp']) fs.mkdirSync(path.join(home, d));
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Desk PC', os: 'windows', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false } }));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  const doc = path.join(home, 'Plan for May.txt'), DOC = crypto.randomBytes(90000);
  fs.writeFileSync(doc, DOC);
  fs.writeFileSync(path.join(home, 'share', 'recently-used.xbel'), `<?xml version="1.0"?><xbel version="1.0"><bookmark href="file://${encodeURI(doc)}" added="2026-01-01T00:00:00Z" modified="2026-01-01T00:00:00Z" visited="2026-01-01T00:00:00Z"/></xbel>`);
  others.push(cp.spawn('Xvfb', [HERE, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  await sleep(800);
  const env = { TWINDESK_SHELL_QUIET: '1', DISPLAY: HERE, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: '1', XDG_DATA_HOME: path.join(home, 'share'), TMPDIR: path.join(home, 'tmp') };
  others.push(cp.spawn('openbox', [], { env: { ...process.env, DISPLAY: HERE }, stdio: 'ignore' }));
  const w = new Win(exe, path.join(ROOT, 'linux'), data, env);
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); for (const o of others.reverse()) o.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 55000).unref();

  let ws, heard = [];
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn, ms = 8000) => until(() => `${what}: ${JSON.stringify(heard.slice(-6)).slice(0, 900)}`, () => heard.find(fn), ms);
  const POLICY = { t: 'rz.policy', on: true, web: true, docs: true, apps: true, push: true, windows: false, live: false };
  const button = () => [...w.small.values()].find((s) => /^Continue /.test(s.m.title)), rz = () => w.state.rezume;
  const offer = (id, more) => send({ t: 'rz.offer', id, kind: 'web', title: 'A page', url: 'https://example.com/a?b=1', app: 'firefox', appName: 'Firefox', icon: ICON, at: Date.now(), ...more });
  try {
    await w.up();
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:' + port); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'ping') return send({ t: 'pong', ts: m.ts }); heard.push(m); };
    send({ t: 'hello', v: 1, id: ID, name: 'Desk PC', os: 'windows', token: TOKEN, mesh: several ? 1 : undefined });
    await told('welcomed', (m) => m.t === 'welcome');
    if (several) {
      await until('it’s there', () => w.state.mesh.connectedIds.includes(ID)); is(rz().mesh === 'pick', rz());
      await w.call('rezumeDo', { a: 'with', id: ID }); await told('picked', (m) => m.t === 'rz.partner' && m.on); await until('here too', () => rz().mesh === '' && rz().meshWith.with === ID);
    }
    await step('off, it says so', async () => { send(POLICY); await told('off', (m) => m.t === 'rz.policy' && !m.on); is(rz().connected === false, rz()); });
    await step('turned on', async () => { heard = []; await w.call('setReZume', { on: true, notify: true }); await told('on', (m) => m.t === 'rz.policy' && m.on && m.web && m.docs); send(POLICY); await until(() => JSON.stringify(rz()), () => rz().connected && rz().on); });
    await step('a tab waits: a button, a notification, on its page', async () => {
      offer('w1');
      const b = await until('a button', button); is(b.m.title === 'Continue A page from ' + (several ? 'Desk PC' : 'Desk PC'), b.m.title);
      const page = await until('its page', () => b.url && decodeURIComponent(b.url)); is(/<b>A page<\/b><span>From Desk PC · example\.com<\/span>/.test(page) && page.includes(ICON), page);
      await until(() => 'minimized: ' + JSON.stringify(b.did.slice(1)).slice(0, 400), () => b.did.some((m) => m.k === 'min' && m.v === true) && b.did.some((m) => m.op === 'win.show' && m.on && !m.focus));
      const n = w.notes.find((x) => x.title === 'Continue from Desk PC'); is(n && n.body === 'A page\nexample.com' && n.silent && n.icon.length > 60, w.notes);
      is(rz().incoming.id === 'w1', rz()); is(Buffer.from(b.m.icon, 'base64').readUInt32BE(16) === 256, 'the icon isn’t badged');
    });
    await step('its button clicked: it opens here', async () => {
      const b = button(), state = (min) => w.event({ e: 'state', id: b.id, min, max: false, full: false, focused: !min, bounds: { x: 0, y: 0, width: 360, height: 110 } });
      state(true); state(false);
      await until('opened', () => w.opened.includes('https://example.com/a?b=1')); await until('the button gone', () => !button() && !rz().incoming);
    });
    await step('the notification clicked, and an offer that’s taken back', async () => {
      offer('w2', { url: 'https://example.com/2' }); const n = await until('a note', () => w.notes.filter((x) => /^Continue from/.test(x.title))[1]);
      w.event({ e: 'note', id: n.id, what: 'click' }); await until('opened', () => w.opened.includes('https://example.com/2'));
      offer('w3', { url: 'https://example.com/3' }); await until('a button', button); send({ t: 'rz.clear', id: 'w3' }); await until('gone', () => !button() && !rz().incoming);
      offer('w4', { url: 'https://example.com/4' }); const b = await until('a button', button); w.event({ e: 'close', id: b.id }); await until('dismissed', () => !button() && !rz().incoming);
      offer('bad', { url: 'file:///etc/passwd' }); await sleep(200); is(!rz().incoming && !w.opened.some((x) => /passwd|\/3|\/4/.test(x)), rz().incoming);
    });
    await step('a document is asked for, comes and opens', async () => {
      offer('d1', { kind: 'doc', url: undefined, title: 'notes.txt', name: 'notes.txt', size: 70000, app: 'gedit', appName: 'Text Editor' }); await until('there', () => rz().incoming);
      await w.call('rezumeDo', { a: 'take' }); await told('taken', (m) => m.t === 'rz.take' && m.id === 'd1' && m.how === 'copy');
      const B = crypto.randomBytes(70000);
      send({ t: 'file.offer', id: 'f1', name: 'notes.txt', size: B.length, index: 0, count: 1, drop: 'rezume', batch: 'rz-d1', rel: 'notes.txt', bytes: B.length });
      const a = await told('an answer', (m) => /^file\.(accept|refuse)/.test(m.t) && m.id === 'f1'); is(a.t === 'file.accept', a);
      for (let k = 0, s = 0; k < B.length; k += 65536) send({ t: 'file.chunk', id: 'f1', seq: s++, data: B.subarray(k, k + 65536).toString('base64') });
      send({ t: 'file.end', id: 'f1', sha256: crypto.createHash('sha256').update(B).digest('hex') });
      const f = await until(() => 'opened: ' + JSON.stringify([w.opened, rz().message]), () => w.opened.find((x) => /notes\.txt$/.test(x))); is(fs.readFileSync(f).equals(B) && f.startsWith(path.join(home, 'tmp', 'TwinDesk ReZume')), f);
    });
    await step('the document in front here is offered, with its size', async () => {
      heard = []; others.push(cp.spawn('xterm', ['-class', 'Mousepad', '-name', 'mousepad', '-T', 'Plan for May.txt - Mousepad', '-e', 'sleep', '1000'], { env: { ...process.env, DISPLAY: HERE }, stdio: 'ignore' }));
      const o = await told('offered', (m) => m.t === 'rz.offer', 12000); is(o.kind === 'doc' && o.name === 'Plan for May.txt' && o.size === DOC.length && !o.path, o); await until('kept', () => rz().last && rz().last.title);
      send({ t: 'rz.take', id: o.id, how: 'copy' });
      const m = await told('its file', (x) => x.t === 'file.offer'); is(m.drop === 'rezume' && m.batch === 'rz-' + o.id && m.name === 'Plan for May.txt' && m.size === DOC.length, m);
    });
    await step('off again: nothing is offered, and it says so', async () => { heard = []; await w.call('setReZume', { on: false }); await told('off', (m) => m.t === 'rz.policy' && !m.on); });
    await step('it ends, and its copies with it', async () => { is(await w.quit() === 0, w.code); const d = path.join(home, 'tmp', 'TwinDesk ReZume'); is(!fs.existsSync(d) || !fs.readdirSync(d).length, 'they’re still there'); });
  } catch (e) { bad++; console.log('FAIL ' + e.message); }
  if (bad) console.log(w.log.split('\n').slice(-30).join('\n'));
  clean();
  process.exit(bad ? 1 : 0);
})();
