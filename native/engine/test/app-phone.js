// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js and an Android phone that's made up here: its calls (the window, Answer, End, dialing), messages, photos and
// files, as the pages ask for them; a photo saved here, a file put there; its texts backed up. A phone that goes in the middle of a call.
//   node native/engine/test/app-phone.js [twindesk-engine]   Linux; needs Xvfb, xclip and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdphone-')), data = path.join(home, 'data'), into = path.join(home, 'in'), ID = 'c'.repeat(32), TOKEN = 'cd'.repeat(32);
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', PIC = `data:image/png;base64,${PNG}`;
for (const d of [data, into]) fs.mkdirSync(d);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };

(async () => {
  const now = Date.now();
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Pixel', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  if (process.env.SEVERAL) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}'); // Multi-device
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48260, udpPort: 48261 }, updates: { auto: false }, files: { receivedFolder: into, acceptFromMac: false }, hub: { callAudio: false } }));
  const x = cp.spawn('Xvfb', [':97', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { TWINDESK_SHELL_QUIET: '1', DISPLAY: ':97', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();
  // ---- the phone ----
  let ws, heard = [];
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn, ms) => until(`${what}: ${JSON.stringify(heard.slice(-5)).slice(0, 600)}`, () => heard.find(fn), ms);
  const ANSWERS = {
    'sms.threads': () => ({ items: [{ id: '5', addrs: ['+1555'], name: 'Eve', snippet: 'Hi', at: now, unread: 1 }] }),
    'sms.thread': (m) => ({ id: m.id, before: m.before || 0, items: m.before ? [] : [{ id: 's1', body: 'Hi', at: now, out: false, from: '+1555' }], more: false }),
    'call.log': () => ({ items: [{ number: '+1555', name: 'Eve', type: 'missed', at: now, dur: 0 }] }),
    'media.list': (m) => ({ kind: m.kind, items: [{ id: 'i7', name: 'cat.png', at: now }] }), 'media.view': (m) => ({ id: m.id, data: PIC }), 'fs.list': (m) => ({ path: m.path, items: [{ name: 'DCIM', dir: true }] }),
  };
  const connect = async () => {
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:48260'); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    heard = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); if (ANSWERS[m.t]) send({ t: m.t, ...ANSWERS[m.t](m) }); };
    send({ t: 'hello', v: 1, id: ID, name: 'Pixel', os: 'android', token: TOKEN });
    await told('welcomed', (m) => m.t === 'welcome');
  };
  const ok = { perm: 'ok' }, hub = () => w.state.hub, popup = () => [...w.small.values()].find((s) => /callpop\.html/.test(s.url));
  const page = (t, fn = () => true) => until('an answer on the page: ' + t, () => w.said.filter((m) => m.c === 'hub').map((m) => m.a[0]).find((m) => m.t === t && fn(m)));
  try {
    await w.up(); await connect();
    await step('it hears which are on, and says what it can', async () => {
      await told('the policy', (m) => m.t === 'hub.policy' && !m.calls);
      send({ t: 'hub.state', calls: { ...ok, sims: [{ id: '1', label: 'One' }] }, messages: ok, media: { ...ok, remove: true }, files: ok, bt: { name: 'Pixel' } });
      await until('it here', () => hub().supported && hub().name === 'Pixel');
      for (const what of ['calls', 'messages', 'media', 'files']) await w.call('hub', { do: 'set', what, on: true });
      await told('all on', (m) => m.t === 'hub.policy' && m.calls && m.messages && m.media && m.files);
      await until('kept', () => { const s = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).hub; return s.calls && s.files; });
    });
    await step('its Remote page: the pointer moves here, while Remote is on', async () => {
      send({ t: 'remote.hello' });
      const first = await told('how it is', (m) => m.t === 'remote.state');
      if (first.allowed) await w.call('setRemote', { allow: false }), await told('off', (m) => m.t === 'remote.state' && m.off && !m.allowed && m.why);
      heard = []; await w.call('setRemote', { allow: true });
      send({ t: 'remote.hello' }); // its page, open
      await told('allowed', (m) => m.t === 'remote.state' && m.allowed === true); await until('seen here', () => w.state.remote.allow && w.state.remote.opened);
      const at = () => { const r = cp.spawnSync('xdotool', ['getmouselocation'], { encoding: 'utf8', timeout: 1500, env: { ...process.env, DISPLAY: ':97' } }); return r.error ? null : r.stdout; }, was = at();
      await until('moved', () => { send({ t: 'remote.mm', dx: 30, dy: 20 }); return was === null || at() !== was; }, 8000);
      await until('in use now', () => w.state.remote.using === true);
    });
    await step('messages, calls, photos and files on their pages', async () => {
      for (const m of [{ t: 'sms.threads' }, { t: 'sms.thread', id: '5' }, { t: 'call.log' }, { t: 'media.list', kind: 'all' }, { t: 'media.view', id: 'i7' }, { t: 'fs.list', path: '/' }]) await w.call('hub', { do: 'send', msg: m });
      for (const t of ['sms.threads', 'sms.thread', 'call.log', 'media.list', 'media.view', 'fs.list']) await page(t);
      await w.call('hub', { do: 'send', msg: { t: 'sms.send', to: '+1555', body: 'Yes', ref: 'r1' } });
      await told('it', (m) => m.t === 'sms.send' && m.body === 'Yes');
      send({ t: 'sms.new', thread: '5', msg: { id: 's2', body: 'New', out: false } }); await until('one unread', () => hub().unread === 1);
    });
    await step('a call: its window, Answer, Mute, End', async () => {
      send({ t: 'call.state', state: 'ringing', number: '+1555', name: 'Eve', dir: 'in' });
      const p = await until('a window', popup), v = await p.ask('callpop:state');
      if (v.call.name !== 'Eve' || !v.ring || v.phone !== 'Pixel') throw new Error(JSON.stringify(v));
      p.say('callpop:act', { do: 'call', a: 'answer' }); await told('answered', (m) => m.t === 'call.do' && m.a === 'answer');
      send({ t: 'call.state', state: 'offhook', number: '+1555', name: 'Eve', dir: 'in' }); await until('it on', () => hub().call && hub().call.state === 'offhook');
      p.say('callpop:act', { do: 'call', a: 'mute', on: true }); await told('muted', (m) => m.t === 'call.do' && m.a === 'mute' && m.on);
      p.say('callpop:act', { do: 'call', a: 'end' }); await told('ended', (m) => m.t === 'call.do' && m.a === 'end');
      send({ t: 'call.state', state: 'idle' }); await until('the window gone', () => !popup(), 5000);
      await w.call('hub', { do: 'call', a: 'dial', number: '+1 555-01' }); await told('dialed', (m) => m.t === 'call.do' && m.a === 'dial' && m.number === '+155501');
    });
    await step('one its Do Not Disturb keeps silent has no window', async () => {
      await w.call('setNotifs', { followDnd: true });
      send({ t: 'call.state', state: 'ringing', number: '+1', dir: 'in', quiet: true }); await until('it known', () => hub().call); await sleep(300);
      if (popup()) throw new Error('it has one');
      send({ t: 'call.state', state: 'idle' }); await until('over', () => !hub().call);
    });
    await step('a photo is copied, and opened', async () => {
      await w.call('hub', { do: 'copyImage', data: PIC });
      await until('on the clipboard', () => /image\/png/.test(cp.spawnSync('xclip', ['-selection', 'clipboard', '-o', '-t', 'TARGETS'], { encoding: 'utf8', timeout: 1500, env: { ...process.env, DISPLAY: ':97' } }).stdout), 8000);
      await w.call('hub', { do: 'openImage', data: PIC, name: 'cat.png' });
      const f = await until('opened', () => w.opened.find((o) => /TwinDesk Photos.cat\.jpg$/.test(o)));
      if (!fs.readFileSync(f).equals(Buffer.from(PNG, 'base64'))) throw new Error('not the same');
      const n = w.opened.length, big = Buffer.from(PNG, 'base64'); big.writeUInt32BE(50000, 16); big.writeUInt32BE(50000, 20); // it would be gigabytes
      await w.call('hub', { do: 'openImage', data: `data:image/png;base64,${big.toString('base64')}`, name: 'big.png' }); await sleep(200);
      if (w.opened.length !== n) throw new Error('one too big was opened');
    });
    await step('a photo is saved here, though files from it aren’t taken', async () => {
      const b = crypto.randomBytes(90000), offer = (id) => { send({ t: 'file.offer', id, name: 'cat.png', size: b.length, index: 0, count: 1, drop: 'send', batch: 'b' + id, rel: 'cat.png', bytes: b.length }); return told('an answer', (m) => /^file\.(accept|refuse)/.test(m.t) && m.id === id); };
      if ((await offer('n')).t !== 'file.refuse') throw new Error('one not asked for was taken');
      await w.call('hub', { do: 'send', msg: { t: 'media.save', ids: ['i7'] } }); await told('asked', (m) => m.t === 'media.save');
      const a = await offer('y'); if (a.t !== 'file.accept') throw new Error(JSON.stringify(a));
      for (let k = 0, s = 0; k < b.length; k += 65536) send({ t: 'file.chunk', id: 'y', seq: s++, data: b.subarray(k, k + 65536).toString('base64') });
      send({ t: 'file.end', id: 'y', sha256: crypto.createHash('sha256').update(b).digest('hex') });
      await told('done', (m) => m.t === 'file.done' && m.id === 'y' && m.ok); if (!fs.readFileSync(path.join(into, 'cat.png')).equals(b)) throw new Error('not the same');
    });
    await step('a file goes into a folder there', async () => {
      const f = path.join(home, 'list.txt'); fs.writeFileSync(f, 'milk');
      await w.call('hub', { do: 'upload', path: '/Documents', paths: [f] });
      const e = await told('where', (m) => m.t === 'fs.expect'), o = await told('the file', (m) => m.t === 'file.offer');
      if (o.batch !== e.batch || o.name !== 'list.txt' || !/Documents/.test(e.path)) throw new Error(JSON.stringify([e, o]));
      send({ t: 'file.refuse', id: o.id });
    });
    await step('its texts and calls are backed up', async () => {
      const f = path.join(home, 'texts.json'); w.answers.dialog = [f];
      const r = await w.call('textBackup');
      if (!r.ok || r.messages !== 1 || r.calls !== 1 || !/Hi/.test(fs.readFileSync(f, 'utf8')) || (fs.statSync(f).mode & 0o77)) throw new Error(JSON.stringify(r));
    });
    await step('its chats: kept here, answered from here', async () => {
      await w.call('setChats', true); await told('wanted', (m) => m.t === 'chat.want' && m.on);
      send({ t: 'chat.conv', key: 'wa:1', app: 'com.whatsapp', appName: 'WhatsApp', name: 'Eve', id: 'n1', reply: true, items: [{ at: now, from: 'Eve', text: 'Lunch?', me: false }] });
      const c = await until('it', () => { const v = w.state.chats, l = v && (Array.isArray(v) ? v : v.items || v.list || v.convs); return l && l.find((x) => x.name === 'Eve'); });
      if (!await w.call('notifReply', { chat: c.key, text: 'Yes' })) throw new Error('not sent');
      await told('the answer', (m) => m.t === 'notif.reply' && m.id === 'n1' && m.text === 'Yes');
    });
    await step('Keep history: what’s copied is kept, and nobody can read the file', async () => {
      await w.call('history', { do: 'set', save: true, days: 7 }); await until('on', () => w.state.history && (w.state.history.save || w.state.history.error));
      if (w.state.history.error) return `no keyring here, and it says so: ${w.state.history.error}`;
      send({ t: 'clip', text: 'a secret plan', id: 1 });
      const f = await until('a file', () => fs.readdirSync(data).find((x) => /hist/.test(x) && fs.readFileSync(path.join(data, x)).length > 100));
      if (fs.readFileSync(path.join(data, f), 'utf8').includes('secret')) throw new Error('it can be read');
    });
    await step('it goes in the middle of a call', async () => { send({ t: 'call.state', state: 'offhook', number: '+1555', dir: 'in' }); await until('a window', popup); ws.close(); await until('it gone', () => !hub().connected && !hub().call, 40000); await until('the window gone', () => !popup(), 8000); });
    await step('and is back; quitting in a call', async () => { await connect(); await until('it here', () => hub().connected); send({ t: 'call.state', state: 'ringing', number: '+1555', dir: 'in' }); await until('a window', popup); const c = await w.quit(); if (c !== 0) throw new Error(String(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.slice(-3000));
  clean();
  process.exit(bad ? 1 : 0);
})();
