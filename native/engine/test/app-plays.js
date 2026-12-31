// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// In TwinDesk without Node.js: what plays on the phone and here, Wake on LAN, the display kept on, sleep, and a phone that comes
// near asked to connect. A phone and a computer made up here.
//   node native/engine/test/app-plays.js [twindesk-engine] [several]
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const crypto = require('crypto'), dgram = require('dgram'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const args = process.argv.slice(2), several = args.includes('several'), ROOT = path.join(__dirname, '../../..'), WIN = process.platform === 'win32';
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine' + (WIN ? '.exe' : ''));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpl-')), PC = 'a'.repeat(32), PHONE = 'b'.repeat(32), TOKEN = 'cd'.repeat(32), port = several ? 48592 : 48590;
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { await fn(); console.log(`ok   ${what}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };

(async () => {
  const hash = crypto.createHash('sha256').update(TOKEN).digest('hex'), at = Date.now();
  fs.writeFileSync(path.join(home, 'paired.json'), JSON.stringify([{ id: PC, name: 'Desk PC', os: 'windows', tokenHash: hash, pairedAt: at, lastSeen: at }, { id: PHONE, name: 'Pixel', os: 'android', tokenHash: hash, pairedAt: at, lastSeen: at }]));
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, wake: { peers: { [PC]: { name: 'Desk PC', os: 'windows', macs: ['02:00:00:00:00:01'], address: '127.0.0.1', at } } } }));
  if (several) fs.writeFileSync(path.join(home, 'multi.json'), '{"on":true}');
  const w = new Win(exe, path.join(ROOT, WIN ? 'windows' : 'linux'), home, { TWINDESK_SHELL_QUIET: '1', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' }), awake = [];
  const on = w._on.bind(w); w._on = (m) => { if (m.op === 'awake' && m.id === 2) awake.push(!m.off); on(m); };
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 55000).unref();
  const dial = async (id, name, system, mesh) => {
    const heard = [], ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:' + port); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    const send = (m) => ws.send(JSON.stringify(m)), o = { ws, heard, send, closed: false, told: (what, fn, ms = 8000) => until(() => `${what}: ${JSON.stringify(heard.slice(-6)).slice(0, 900)}`, () => heard.find(fn), ms) };
    ws.onclose = () => { o.closed = true; };
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'ping') return send({ t: 'pong', ts: m.ts }); heard.push(m); };
    send({ t: 'hello', v: 1, id, name, os: system, token: TOKEN, mesh });
    await o.told('welcomed', (m) => m.t === 'welcome');
    return o;
  };
  try {
    await w.up();
    let pc, phone;
    await step('how this computer is woken, told to the one that connects', async () => {
      is(!awake.length, awake);
      pc = await dial(PC, 'Desk PC', 'windows', several ? 1 : undefined);
      const m = await pc.told('its addresses', (x) => x.t === 'wol.info');
      is(Array.isArray(m.macs) && m.macs.every((x) => /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(x)) && typeof m.address === 'string', m);
      is(!pc.heard.some((x) => x.t === 'phone.mac'), 'a computer was told the hotkey');
    });
    await step('the display stays on with a computer here', async () => { await until(() => JSON.stringify(awake), () => awake.length === 1 && awake[0]); await w.call('setApp', { keepAwake: false }); await until(() => JSON.stringify(awake), () => awake.length === 2 && !awake[1], 6000); await w.call('setApp', { keepAwake: true }); await until('again', () => awake.length === 3); });
    await step('how the other is woken is kept, and waking it sends the packet', async () => {
      pc.send({ t: 'wol.info', macs: ['02:AA:00:00:00:07', 'no'], address: '127.0.0.1' });
      await until(() => JSON.stringify(w.state.wake), () => w.state.wake.peers[PC] && JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8')).wake.peers[PC].macs[0] === '02:aa:00:00:00:07');
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true }), got = [];
      s.on('message', (b) => got.push(b.toString('hex')));
      const bound = await new Promise((ok) => { s.on('error', () => ok(false)); s.bind(9, () => ok(true)); });
      await w.call('wakePeer', PC);
      await until(() => JSON.stringify(w.state.wake), () => w.state.wake.waking === PC);
      if (bound) await until('a packet', () => got.includes('f'.repeat(12) + '02aa00000007'.repeat(16)));
      s.close();
      await w.call('checkWake'); await until(() => JSON.stringify(w.state.wake), () => w.state.wake.checked && Array.isArray(w.state.wake.adapters));
    });
    await step('nothing plays here: its card says so', async () => { is(await w.call('pcMedia', { have: '' }) === null, 'something plays'); });
    if (!WIN) await step('asleep: its session ends, and none comes until it wakes', async () => {
      w.event({ e: 'power', what: 'suspend' });
      await until(() => JSON.stringify(pc.heard.slice(-3)), () => pc.closed && pc.heard.some((m) => JSON.stringify(m).includes('asleep')));
      const s = new WebSocket('wss://127.0.0.1:' + port); let said = '';
      s.onopen = () => s.send(JSON.stringify({ t: 'hello', v: 1, id: PC, name: 'Desk PC', os: 'windows', token: TOKEN })); s.onmessage = (e) => { said += e.data; };
      await until(() => 'refused: ' + said, () => /asleep/.test(said)); s.close();
      w.event({ e: 'power', what: 'resume' });
      pc = await dial(PC, 'Desk PC', 'windows', several ? 1 : undefined);
    });
    if (!several) { pc.ws.close(); await until('it went', () => !w.state.peer || w.state.link.state !== 'connected'); }
    await step('a phone: told the hotkey, and what plays there shows here', async () => {
      phone = await dial(PHONE, 'Pixel', 'android');
      is((await phone.told('the hotkey', (m) => m.t === 'phone.mac')).hotkey === 'Right Alt', phone.heard);
      if (!w.state.audio.phoneMedia) await w.call('setAudio', { phoneMedia: true });
      await phone.told('asked', (m) => m.t === 'phone.media.want' && m.on);
      phone.send({ t: 'phone.media', app: 'com.spotify', appName: 'Spotify', title: 'Run', artist: 'A', playing: true, duration: 200000, position: 1000, at: Date.now(), speed: 1, next: true, prev: true, seek: true });
      await until(() => JSON.stringify(w.state.phoneMedia), () => w.state.phoneMedia && w.state.phoneMedia.now && w.state.phoneMedia.now.title === 'Run');
      phone.heard.length = 0;
      await w.call('phoneMedia', { a: 'next' }); await w.call('phoneMedia', { a: 'seek', pos: 5000 });
      await phone.told('next', (m) => m.t === 'phone.media.ctl' && m.a === 'next'); await phone.told('seek', (m) => m.t === 'phone.media.ctl' && m.a === 'seek' && m.pos === 5000);
    });
    await step('its switch off: not asked any more, nothing shown', async () => {
      phone.heard.length = 0; await w.call('setAudio', { phoneMedia: false }); await phone.told('off', (m) => m.t === 'phone.media.want' && !m.on); await until(() => JSON.stringify(w.state.phoneMedia), () => !w.state.phoneMedia || !w.state.phoneMedia.now);
      phone.heard.length = 0; await w.call('setAudio', { phoneMedia: true }); await phone.told('on', (m) => m.t === 'phone.media.want' && m.on);
    });
    await step('what plays here, for the phone', async () => { phone.heard.length = 0; phone.send({ t: 'pc.media.want', on: true }); is((await phone.told('nothing', (m) => m.t === 'pc.media')).none === true, phone.heard); phone.send({ t: 'pc.media.want', on: false }); });
    await step('the phone gone: nothing of it shows', async () => { phone.ws.close(); await until(() => JSON.stringify(w.state.phoneMedia), () => !w.state.phoneMedia || !w.state.phoneMedia.now); });
  } finally {
    if (bad) console.log(w.log.slice(-3000));
    if (w.code === null) await w.quit();
    clean();
  }
  console.log(bad ? `${bad} failed` : 'all ok');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.stack); process.exit(2); });
