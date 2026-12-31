// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js and an iPhone with no app on it, one that's made up here byte for byte (shared/ancs.js has them): linked over
// Bluetooth, its notification shows, a call rings in its window and is answered, a text is replied to, its contacts give a caller's
// name, the media card's buttons reach it, and it's paired from here.
//   node native/engine/test/app-iphone.js [twindesk-engine]   Linux; needs Xvfb and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const lines = (s, fn) => require('readline').createInterface({ input: s }).on('line', fn);
if (process.env.TD_AIR) { // the app's helper: the real one, but for the iPhone's Bluetooth, which goes to the test
  const real = cp.spawn(process.env.TD_REAL, process.argv.slice(2), { stdio: ['pipe', 'pipe', 'inherit'] }), air = net.connect(process.env.TD_AIR);
  real.stdout.on('data', (d) => process.stdout.write(d)); real.on('exit', (c) => process.exit(c || 0)); real.stdin.on('error', () => {}); air.on('error', () => {});
  lines(air, (l) => process.stdout.write(`${l}\n`));
  lines(process.stdin, (l) => (/^(ancs|pbap|map)/.test(JSON.parse(l).cmd) ? air : real.stdin).write(`${l}\n`)).on('close', () => real.stdin.end());
  return;
}

const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine'), A = require(path.join(ROOT, 'shared/ancs.js'));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdiphone-')), ADDR = 'aabbccddeeff';
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const app = path.join(home, 'linux'), bin = path.join(home, 'linux-helper/bin'), data = path.join(home, 'data');
for (const d of [app, bin, data]) fs.mkdirSync(d, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'linux'))) fs.symlinkSync(path.join(ROOT, 'linux', f), path.join(app, f));
for (const d of ['native', 'shared']) fs.symlinkSync(path.join(ROOT, d), path.join(home, d));
fs.writeFileSync(path.join(bin, 'macshare-linuxhelper'), `#!/bin/sh\nexec "${process.execPath}" "${__filename}" "$@"\n`, { mode: 0o755 });

// ---- the iPhone ----
const heard = [], NOTES = {
  7: { app: 'com.apple.MobileSMS', title: 'Ana', message: 'Lunch at one?' }, 8: { app: 'com.apple.mobilephone', title: '+44 7700 900123' }, 9: { app: 'com.apple.mobilephone', title: 'Bo' }, 10: { app: 'com.apple.mobilephone', title: 'Cy' },
};
let air = null, started = null;
const said = (event, m = {}) => air.write(`${JSON.stringify({ event, ...m })}\n`);
const bytes = (uuid, b) => said('ancs.data', { uuid, data: Buffer.from(b).toString('base64') });
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const attr = (id, text) => { const t = Buffer.from(text || ''), h = Buffer.alloc(3); h[0] = id; h.writeUInt16LE(t.length, 1); return Buffer.concat([h, t]); };
const note = (uid, category, event = 0, flags = 24) => bytes(A.UUID.notificationSource, [event, flags, category, 1, ...u32(uid)]);
const CMD = {
  ancsStart(m) { started = m; said('ancs.ready', { name: 'Ana’s iPhone', addr: m.addr }); },
  ancsStop() { started = null; },
  ancsCaps: () => said('ancs.caps', { selfBond: true, radio: true }),
  ancsFind: () => said('ancs.found', { devices: [{ addr: ADDR, name: 'Ana’s iPhone', bond: true, on: true }] }),
  ancsBond: () => { said('ancs.bond', { state: 'pairing', name: 'Another iPhone', pin: '4711' }); setTimeout(() => said('ancs.bond', { state: 'done', name: 'Another iPhone', addr: '112233445566' }), 200); },
  ancsWrite(m) {
    const b = Buffer.from(m.data, 'base64');
    if (m.uuid !== A.UUID.controlPoint) return;
    if (b[0] === 0) { const n = NOTES[b.readUInt32LE(1)]; bytes(A.UUID.dataSource, Buffer.concat([b.subarray(0, 5), attr(0, n.app), attr(1, n.title), attr(2, ''), ...(b.includes(3, 5) && n.message ? [attr(3, n.message), attr(5, '')] : [])])); }
    if (b[0] === 1) { const id = b.subarray(1, b.indexOf(0, 1)); bytes(A.UUID.dataSource, Buffer.concat([Buffer.from([1]), id, Buffer.from([0]), attr(0, 'Messages')])); }
    if (b[0] === 2) { heard.push(['action', b.readUInt32LE(1), b[5]]); note(b.readUInt32LE(1), 1, 2); }
  },
  pbapPull(m) { said('pbap.data', { what: m.what, text: m.what === 'pb' ? 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Dee;;;;\r\nFN:Dee\r\nTEL;TYPE=CELL:+44 7700 900123\r\nEND:VCARD\r\n' : '' }); said('pbap.done', { what: m.what }); },
  mapList: (m) => said('map.list', { n: m.n, items: [{ who: 'Ana', from: '+44 7700 900999', text: 'Lunch at one?' }] }),
  mapSend: (m) => { heard.push(['text', m]); said('map.sent', { n: m.n }); },
};
net.createServer((s) => { s.on('error', () => {}); lines(s, (l) => { air = s; const m = JSON.parse(l); heard.push([m.cmd, m]); if (CMD[m.cmd]) CMD[m.cmd](m); }); }).listen(path.join(home, 'air'));

(async () => {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48060, udpPort: 48061 }, updates: { auto: false }, notifs: { style: 'system' },
    ancs: { mode: 'ancs', notif: true, call: true, media: true, battery: true, dev: { addr: ADDR, name: 'Ana’s iPhone' } } }));
  const x = cp.spawn('Xvfb', [':94', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const w = new Win(exe, app, data, { TD_REAL: path.join(ROOT, 'linux-helper/bin/macshare-linuxhelper'), TD_AIR: path.join(home, 'air'), TWINDESK_SHELL_QUIET: '1', DISPLAY: ':94', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 55000).unref();
  const popup = () => [...w.small.values()].find((s) => /callpop\.html/.test(s.url)), ana = () => w.state.ancs;
  try {
    await w.up();
    await step('linked, with its battery', async () => { await until('linked: ' + JSON.stringify(ana()), () => ana().running && ana().name === 'Ana’s iPhone'); bytes(A.UUID.batteryLevel, [83]); await until('83%', () => ana().level === 83); });
    await step('its message is shown, and listed', async () => {
      note(7, 4);
      await until('shown: ' + JSON.stringify([w.state.notifs, w.notes]), () => w.notes.some((n) => /Ana/.test(n.title + n.subtitle) && /Lunch/.test(n.body)) || JSON.stringify(w.state.notifs).includes('Lunch'));
      const l = await w.call('ancsDo', { do: 'log' });
      if (l.threads.length !== 1 || l.threads[0].name !== 'Ana') throw new Error(JSON.stringify(l));
    });
    await step('answered from the Messages page', async () => {
      const key = (await w.call('ancsDo', { do: 'log' })).threads[0].key, r = await w.call('ancsDo', { do: 'reply', key, text: 'Yes!' });
      const t = heard.find((h) => h[0] === 'text');
      if (!r || !r.ok || !t || !/Yes!/.test(Buffer.from(t[1].msg, 'base64'))) throw new Error(JSON.stringify([r, t, heard.slice(-4)]));
    });
    await step('its contacts', async () => { await w.call('ancsDo', { do: 'pull', force: true }); await until('one', () => ana().contacts.count === 1); const c = await w.call('ancsDo', { do: 'contacts' }); if (c[0].name !== 'Dee') throw new Error(JSON.stringify(c)); });
    await step('a call rings in its window, and is answered there', async () => {
      note(9, 1);
      const p = await until('a window', popup);
      const v = await p.ask('callpop:state');
      if (v.call.name !== 'Bo' || v.call.state !== 'ringing' || !v.ring || !p.did.some((m) => m.op === 'win.show' && !m.focus)) throw new Error(JSON.stringify(v));
      p.say('callpop:act', { do: 'call', a: 'answer' });
      await until('told', () => heard.some((h) => h[0] === 'action' && h[1] === 9 && h[2] === 0));
      await until('the window gone', () => !popup());
    });
    await step('another is declined', async () => {
      note(10, 1); const p = await until('a window', popup); p.say('callpop:act', { do: 'call', a: 'end' });
      await until('told', () => heard.some((h) => h[0] === 'action' && h[1] === 10 && h[2] === 1)); await until('the window gone', () => !popup());
      const l = await w.call('ancsDo', { do: 'log' });
      if (l.calls.length !== 2 || l.calls[0].type !== 'rejected') throw new Error(JSON.stringify(l.calls));
    });
    await step('what it plays, and its buttons', async () => {
      const up = (e, a, t) => bytes(A.UUID.amsEntityUpdate, [e, a, 0, ...Buffer.from(t)]);
      up(0, 0, 'Music'); up(0, 1, '1,1.0,12.0'); up(2, 0, 'Air'); up(2, 2, 'Run'); up(2, 3, '200');
      await until('playing: ' + JSON.stringify(w.state.phoneMedia), () => w.state.phoneMedia && w.state.phoneMedia.now && w.state.phoneMedia.now.title === 'Run');
      await w.call('phoneMedia', { a: 'next' });
      await until('told', () => heard.some((h) => h[0] === 'ancsWrite' && h[1].uuid === A.UUID.amsRemoteCommand && Buffer.from(h[1].data, 'base64')[0] === 3));
    });
    await step('switched to its app alone: let go of, and back', async () => { await w.call('setAncs', { mode: 'app' }); await until('let go', () => !started && !ana().running); await w.call('setAncs', { mode: 'hybrid' }); await until('back', () => started && ana().running); });
    await step('another one is paired from here', async () => {
      await w.call('ancsBond', { watch: false });
      await until('its number', () => ana().bond && ana().bond.pin === '004711');
      await until('linked to it: ' + JSON.stringify(ana()), () => started && started.addr === '112233445566' && ana().dev.addr === '112233445566');
      await until('kept', () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).ancs.dev.addr === '112233445566');
    });
    await step('it quits', async () => { const c = await w.quit(); if (c !== 0) throw new Error(String(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.slice(-3000), JSON.stringify(heard.slice(-6)));
  clean();
  process.exit(bad ? 1 : 0);
})();
