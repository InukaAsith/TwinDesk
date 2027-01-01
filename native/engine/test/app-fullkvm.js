// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM in the app without Node.js, against a service that is made up (a socket with the service's messages) and a phone: its tab, the mouse and
// keyboard through the service and back, a lock screen the phone unlocks, a phone that's added and isn't saved, and the edition without it.
//   node native/engine/test/app-fullkvm.js [several]   Linux; needs Xvfb and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const several = process.argv.includes('several'), ROOT = path.join(__dirname, '../../..'), exe = path.join(ROOT, 'native/engine/out/twindesk-engine'), PORT = several ? 48390 : 48380;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdfull-')), data = path.join(home, 'data'), bin = path.join(home, 'bin'), sock = path.join(home, 'kvm.sock'), ID = 'c'.repeat(32), TOKEN = 'cd'.repeat(32);
for (const d of [data, bin]) fs.mkdirSync(d);
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v));
for (const n of ['pkexec', 'systemd-run', 'systemctl']) fs.writeFileSync(path.join(bin, n), `#!/bin/sh\necho "${n} $1 $4 $5 $6" >> ${home}/ran\nexit 1\n`, { mode: 0o755 });
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const no = async (p, why) => { try { await p; } catch (e) { if (!e.message.includes(why)) throw new Error('said: ' + e.message); return; } throw new Error('it worked'); };

// The service: what it's told, and its answers.
const svc = { told: [], sock: null, keys: [], locked: false, server: null };
const say = (m) => svc.sock && svc.sock.write(JSON.stringify(m) + '\n');
const ANSWER = {
  unlockInfo: () => ({ keys: svc.keys, locked: svc.locked, seat: svc.locked ? 'lock' : 'user' }),
  unlockSign: (m) => (m.sig === 'good' ? { how: 'pam' } : { error: 'bad signature' }),
  unlockChallenge: () => ({ nonce: 'n2', user: 'me' }),
  serviceLog: (m) => ({ size: 6, from: m.from, data: m.len ? Buffer.from('hello\n').subarray(m.from, m.from + m.len).toString('base64') : '' }),
};
const serve = () => new Promise((ok) => {
  svc.server = net.createServer((s) => {
    svc.sock = s; let b = '';
    s.on('error', () => {}); s.on('close', () => { if (svc.sock === s) svc.sock = null; });
    s.on('data', (d) => { b += d; for (let k; (k = b.indexOf('\n')) >= 0; b = b.slice(k + 1)) { const m = JSON.parse(b.slice(0, k)); svc.told.push(m); if (m.id) { const a = (ANSWER[m.cmd] || (() => ({})))(m); say({ id: m.id, ok: !a.error, ...a }); } } });
    say({ event: 'serviceVersion', version: '3.9.9' }), say({ event: 'ready', backend: 'uinput' });
  }).listen(sock, ok);
});

(async () => {
  const now = Date.now(), on = several ? ':93' : ':94';
  write('paired.json', [{ id: ID, name: 'Pixel', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]);
  if (several) write('multi.json', { on: true });
  write('settings.json', { rev: 99, app: { tcpPort: PORT, udpPort: PORT + 1 }, updates: { auto: false } });
  const x = cp.spawn('Xvfb', [on, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700); await serve();
  const env = { TWINDESK_SHELL_QUIET: '1', TWINDESK_KVM_SOCK: sock, DISPLAY: on, WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', PATH: bin + ':' + process.env.PATH };
  let w = new Win(exe, path.join(ROOT, 'linux'), data, env);
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();
  let ws, heard = [];
  const send = (m) => ws.send(JSON.stringify(m)), got = (t, f = () => true) => heard.find((m) => m.t === t && f(m));
  const KVM = (op, ...a) => w.call('fullkvm', op, ...a);
  try {
    await w.up();
    await step('the service has the mouse and keyboard', async () => {
      await until(() => 'told: ' + JSON.stringify(svc.told.map((m) => m.cmd)), () => svc.told.some((m) => m.cmd === 'kvmConfig'));
      const s = await KVM('state');
      if (s.os !== 'linux' || s.mode !== 'off' || !s.connected || s.error) throw new Error(JSON.stringify(s));
    });
    await step('its tab: a mode that isn’t one', () => no(KVM('set', 'odd'), 'bad mode'));
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket(`wss://127.0.0.1:${PORT}`); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); };
    send({ t: 'hello', v: 1, id: ID, name: 'Pixel', os: 'android', token: TOKEN });
    await until('welcomed', () => got('welcome'));
    await step('unlocking is off until it’s turned on', async () => {
      send({ t: 'unlock.hi', key: '' });
      await until('said', () => got('unlock.state', (m) => m.off === 'Turned off on this computer'));
      await no(KVM('unlockAdd', ID), 'Turn on Biometric unlock first');
      await KVM('unlockOn', true);
      const s = await KVM('unlockPhones', true);
      if (!s.enabled || !s.allowPhones || !s.on || s.mesh !== several || s.phones.length !== 1 || !s.phones[0].local) throw new Error(JSON.stringify(s));
    });
    await step('a phone that’s added: its key goes to the administrator’s program, which says no', async () => {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const adding = KVM('unlockAdd', ID);
      const ask = await until('asked', () => got('unlock.enroll'));
      const pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
      const U = require(path.join(ROOT, 'shared/fullkvm/unlock.js'));
      send({ t: 'unlock.key', rid: ask.rid, key: 'key_phone1', pub, kind: 'fingerprint', name: 'Pixel', sig: crypto.sign('sha256', U.message(ask.user, ask.nonce), privateKey).toString('base64') });
      const s = await adding.catch((e) => ({ error: e.message }));
      if (!s.error) throw new Error(JSON.stringify(s)); // Full KVM is off on this computer (no unit), so it can't be saved
      return s.error;
    });
    await step('the lock screen: the phone is asked, and unlocks it', async () => {
      svc.keys = [{ id: 'key_phone1', name: 'Pixel', kind: 'fingerprint', added: 1, fp: 'x' }], svc.locked = true, heard = [];
      send({ t: 'unlock.hi', key: 'key_phone1' });
      await until(() => 'locked: ' + JSON.stringify(heard), () => got('unlock.state', (m) => m.on && m.set && m.locked));
      await until('in reach', () => svc.told.some((m) => m.cmd === 'unlockReach' && m.keys.includes('key_phone1')));
      say({ event: 'unlockAsk', nonce: 'n1', user: 'me', keys: ['key_phone1'], why: 'lock' });
      await until('asked', () => got('unlock.ask', (m) => m.nonce === 'n1'));
      send({ t: 'unlock.sign', nonce: 'n1', key: 'key_phone1', sig: 'bad' });
      await until('refused', () => got('unlock.done', (m) => !m.ok && m.why === 'bad signature'));
      send({ t: 'unlock.sign', nonce: 'n1', key: 'key_phone1', sig: 'good' });
      await until('done', () => got('unlock.done', (m) => m.ok && m.how === 'pam'));
      send({ t: 'unlock.want', key: 'key_phone1' });
      await until('asked by the phone', () => got('unlock.ask', (m) => m.nonce === 'n2'));
    });
    await step('the service goes, our own helper has them; it comes back', async () => {
      const s = svc.sock; svc.server.close(), fs.rmSync(sock, { force: true }), s.destroy();
      await until('gone', async () => !(await KVM('state')).connected);
      await until('ours', () => w.log.includes('let go: our own helper again'));
      svc.told = []; await serve();
      await until('back', async () => (await KVM('state')).connected);
      await until('told again', () => svc.told.some((m) => m.cmd === 'kvmConfig'));
    });
    ws.close(); await w.quit();
    await step('off in Modules: nothing of it', async () => {
      const s = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
      if (!s.fullkvm || !s.fullkvm.unlock || !s.fullkvm.unlockPhones) throw new Error('not kept: ' + JSON.stringify(s.fullkvm));
      write('settings.json', { ...s, modules: { off: ['fullkvm'] } }); svc.told = [];
      w = new Win(exe, path.join(ROOT, 'linux'), data, env); await w.up(); await sleep(1500);
      const s2 = await KVM('state').catch(() => null);
      if (svc.told.length || (s2 && s2.os)) throw new Error('it’s there: ' + JSON.stringify([svc.told, s2]));
    });
  } catch (e) { bad++; console.log('FAIL ' + e.message + '\n' + w.log.slice(-1500)); }
  clean();
  process.exit(bad ? 1 : 0);
})();
