// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Your own relay in the app without Node.js: today's relay (relay/twindesk-relay.js), a phone away from this network that comes through it.
//   node native/engine/test/app-relay.js [several]   Linux, which needs Xvfb and the helper built, or a Mac
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const MAC = process.platform === 'darwin', several = process.argv.includes('several'), ROOT = path.join(__dirname, '../../..'), exe = path.join(ROOT, 'native/engine/out/twindesk-engine'), PORT = several ? 48410 : 48400;
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrelay-')), data = path.join(home, 'data'), ID = 'c'.repeat(32), TOKEN = 'cd'.repeat(32), KEY = 'a key';
fs.mkdirSync(data);
const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v));
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };

(async () => {
  const now = Date.now(), on = several ? ':97' : ':98', at = PORT + 5;
  write('paired.json', [{ id: ID, name: 'Pixel', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]);
  if (several) write('multi.json', { on: true });
  write('settings.json', { ...(MAC ? { ui: { setupDone: true } } : { rev: 99 }), app: { tcpPort: PORT, udpPort: PORT + 1 }, updates: { auto: false } });
  const x = MAC ? null : cp.spawn('Xvfb', [on, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  const relay = cp.spawn(process.execPath, [path.join(ROOT, 'relay/twindesk-relay.js'), '--port', String(at), '--host', '127.0.0.1', '--key', KEY], { stdio: ['ignore', 'pipe', 'inherit'] });
  await Promise.all([new Promise((ok) => relay.stdout.once('data', ok)), sleep(700)]);
  const w = new Win(exe, path.join(ROOT, MAC ? 'mac' : 'linux'), data, MAC ? { MACSHARE_PROFILE: data, MACSHARE_DEV_NAME: 'My Mac' } : { TWINDESK_SHELL_QUIET: '1', DISPLAY: on, WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); relay.kill('SIGKILL'); if (x) x.kill('SIGKILL'); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 60000).unref();
  // A switch of the page: the Mac's only says it (mac/preload-control.js), and its state comes by itself.
  const ask = (name, v) => (MAC ? w.event({ e: 'page', id: w.id, m: JSON.stringify(['send', name, [v]]) }) : w.call(name, v));
  const state = async () => (await w.call('getState')).net.relay;
  // The phone: on this computer's own port, or through the relay (a door of its own here that leads there).
  const phone = (port) => new Promise((ok, no) => {
    const s = new WebSocket(`wss://127.0.0.1:${port}`), heard = [];
    s.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') s.send(JSON.stringify({ t: 'pong', ts: m.ts })); };
    s.onopen = async () => { s.send(JSON.stringify({ t: 'hello', v: 1, id: ID, name: 'Pixel', os: 'android', token: TOKEN })); try { ok({ s, heard, welcome: await until('welcomed', () => heard.find((m) => m.t === 'welcome')) }); } catch (e) { no(e); } };
    s.onerror = () => no(new Error('no connection'));
  });
  let door;
  const join = (id, key) => new Promise((ok) => {
    door = net.createServer((a) => {
      const b = net.connect(at, '127.0.0.1');
      let first = '';
      for (const s of [a, b]) s.on('error', () => {}), s.on('close', () => { a.destroy(); b.destroy(); });
      a.pause(), b.write(`TDR1 join ${id} ${key}\n`);
      const hear = (d) => { first += d; if (!first.includes('\n')) return; b.removeListener('data', hear); if (!first.startsWith('ok\n')) return a.destroy(); a.pipe(b), b.pipe(a), a.resume(); };
      b.on('data', hear);
    }).listen(0, '127.0.0.1', () => ok(door.address().port));
  });
  try {
    await w.up();
    if (several) await step('several devices have none, as today', async () => {
      if (await state() !== undefined) throw new Error(JSON.stringify(await state()));
      await ask('setNet', { relay: { addr: `127.0.0.1:${at}`, key: KEY } });
      await sleep(300);
      if (await state() !== undefined) throw new Error('it started');
    });
    else {
      let told;
      await step('none until there’s an address', async () => {
        const s = await state();
        if (s.state !== 'off' || s.addr || s.key || s.error) throw new Error(JSON.stringify(s));
        const p = await phone(PORT);
        if (p.welcome.relay !== null) throw new Error(JSON.stringify(p.welcome));
        p.s.close();
      });
      await step('a wrong key is said', async () => {
        await ask('setNet', { relay: { addr: ` 127.0.0.1:${at} `, key: 'wrong' } });
        await until('said', async () => (await state()).error === 'The relay’s key is wrong');
      });
      await step('the right one', async () => {
        await ask('setNet', { relay: { addr: `127.0.0.1:${at}`, key: KEY } });
        const s = await until('ready', async () => { const s = await state(); return s.state === 'ready' && s; });
        if (s.addr !== `127.0.0.1:${at}` || s.key !== 'akey' || s.error) throw new Error(JSON.stringify(s));
        await sleep(1500); // the phone that just went
        const p = await phone(PORT);
        told = p.welcome.relay;
        if (!told || told.addr !== s.addr || told.key !== 'akey' || !/^[0-9a-f]{32}$/.test(told.id)) throw new Error(JSON.stringify(told));
        p.s.close();
        await sleep(1500);
      });
      await step('a phone away from here comes through it', async () => {
        const p = await phone(await join(told.id, told.key));
        const s = await until('in', async () => { const s = await w.call('getState'); return MAC ? s.client && s.client.id === ID && { macName: s.client.name } : s.link.state === 'connected' && s.link; });
        p.s.send(JSON.stringify({ t: 'ping', ts: 5 }));
        await until('an answer', () => p.heard.find((m) => m.t === 'pong' && m.ts === 5));
        p.s.close();
        return s.macName;
      });
      await step('off: nobody’s there any more', async () => {
        await ask('setNet', { relay: { addr: '', key: '' } });
        const s = await until('off', async () => { const s = await state(); return s.state === 'off' && s; });
        if (s.addr) throw new Error(JSON.stringify(s));
        await sleep(200);
        await phone(door.address().port).then(() => { throw new Error('it came in'); }, () => {});
      });
    }
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.slice(-2500));
  clean();
  process.exit(bad ? 1 : 0);
})();
