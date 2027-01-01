// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two of TwinDesk without Node.js on one Mac, as its own pages ask: they pair with a code, each shows the other, the clipboard and a file
// go over, let go of, connected again, kept in hosts.json over a restart, forgotten.
//   node native/engine/test/app-macpair.js [twindesk-engine]   on a Mac
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmacpair-')), all = [];
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { await fn(); console.log(`ok   ${what}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const send = (x, name, ...a) => x.event({ e: 'page', id: x.id, m: JSON.stringify(['send', name, a.map((v) => (v === undefined ? { $u: 1 } : v))]) });
const say = () => { for (const [n, w] of all) console.log(`---- ${n}\n` + w.log.split('\n').slice(-45).join('\n')); };
setTimeout(() => { console.log('FAIL it took too long'); say(); process.exit(2); }, 150000).unref();

function start(name, port, multi) {
  const data = path.join(home, name);
  if (!fs.existsSync(data)) {
    fs.mkdirSync(path.join(data, 'in'), { recursive: true });
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, ui: { setupDone: true }, files: { acceptDrops: true, folder: path.join(data, 'in'), reveal: false } }));
    if (multi) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  }
  const w = new Win(exe, path.join(ROOT, 'mac'), data, { MACSHARE_PROFILE: data, MACSHARE_DEV_NAME: 'Mac ' + name });
  w.data = data, all.push([name, w]);
  return w;
}
// Connected, as their pages have it: a's `client` is b; b's guest status is connected.
const up = (a, b) => a.state.client && a.state.client.id === b.state.macId && b.state.guest.status.state === 'connected';
const short = (w) => JSON.stringify([w.state.client, w.state.guest, w.state.pairing, w.state.connect]);

async function pair(multi, port) {
  const what = multi ? 'several: ' : '', n = multi ? 'm' : '', file = multi ? 'hosts-mesh.json' : 'hosts.json';
  const a = start(n + 'a', port, multi);
  let b = start(n + 'b', port + 10, multi);
  await Promise.all([a.up(), b.up()]);
  await step(what + 'they pair, each showing the same code', async () => {
    // Discovery on one computer can't see the other's port: straight to its address, as `pair` does.
    b.call('pair', '127.0.0.1:' + port);
    const ask = await until('a request: ' + short(a), () => a.state.pairing);
    const code = await until('the code there: ' + short(b), () => b.state.guest.pairing && b.state.guest.pairing.code);
    if (!ask.code || ask.code !== code) throw new Error(`"${ask.code}" here, "${code}" there`);
    send(b, 'confirmGuestCode'), send(a, 'pairRespond', true);
    await until('connected', () => up(a, b)).catch(() => { throw new Error(short(a) + short(b)); });
    const h = b.state.guest.hosts;
    if (h.length !== 1 || h[0].id !== a.state.macId || h[0].os !== 'mac' || b.state.guest.pairing) throw new Error(short(b));
    if (!a.state.paired.some((p) => p.id === b.state.macId)) throw new Error(JSON.stringify(a.state.paired));
  });
  let savedToken;
  await step(`${what}kept in ${file} as today’s app has it`, async () => {
    const [h] = JSON.parse(fs.readFileSync(path.join(b.data, file), 'utf8'));
    if (!h || (h.id || h.macId) !== a.state.macId || !h.token || !h.fp || h.os !== 'mac') throw new Error(Object.keys(h || {}).join());
    savedToken = h.token;
  });
  await step(what + 'files, both ways at once', async () => {
    const f = (x, size) => { const p = path.join(home, `${x}-${n || 'one'}.bin`); fs.writeFileSync(p, Buffer.alloc(size, x)); return p; };
    const got = (w, p) => until(`${path.basename(p)} there: ${JSON.stringify(w.state.transfers || w.state.files)}`.slice(0, 900), () => { try { return fs.readFileSync(path.join(w.data, 'in', path.basename(p))).equals(fs.readFileSync(p)); } catch { return false; } }, 15000);
    const x = f('x', 9e6), y = f('y', 3e6);
    send(b, 'sendFiles', [x]), send(a, 'sendFiles', [y]);
    await Promise.all([got(a, x), got(b, y)]);
  });
  await step(what + 'nested folders and 200 MB both ways', async () => {
    const digest = async (p) => {
      const hash = require('crypto').createHash('sha256');
      for await (const data of fs.createReadStream(p)) hash.update(data);
      return hash.digest('hex');
    };
    const move = async (from, to, label) => {
      const root = path.join(from.data, label), sub = path.join(root, 'one', 'two');
      fs.mkdirSync(sub, { recursive: true });
      fs.writeFileSync(path.join(sub, 'empty'), '');
      const name = 'Grüße-é.bin', source = path.join(sub, name);
      const fd = fs.openSync(source, 'w');
      for (let k = 0; k < 200; k++) fs.writeFileSync(fd, Buffer.alloc(1000000, k ^ label.charCodeAt(0)));
      fs.closeSync(fd);
      send(from, 'sendFiles', multi ? { paths: [root], to: [to.state.macId] } : [root]);
      const dest = path.join(to.data, 'in', label, 'one', 'two');
      await until(label, () => fs.existsSync(path.join(dest, name)) && fs.existsSync(path.join(dest, 'empty')), 45000);
      if (fs.statSync(path.join(dest, 'empty')).size || await digest(source) !== await digest(path.join(dest, name))) throw new Error('different file contents');
    };
    await Promise.all([move(a, b, 'A folder'), move(b, a, 'B folder')]);
  });
  await step(what + 'pause, resume and cancel on the Files page', async () => {
    const name = 'cancel-me.bin', p = path.join(a.data, name);
    fs.writeFileSync(p, '');
    fs.truncateSync(p, 200000000);
    const pending = () => (a.state.files.transfers || []).find(x => x.dir === 'out' && x.id.startsWith('o:') && x.name === name);
    send(a, 'sendFiles', [p]);
    const row = await until('active transfer', () => pending()?.state === 'active' && pending());
    const act = (op) => send(a, 'transfer', { op, id: row.id });
    act('pause');
    await until('paused transfer', () => pending()?.state === 'paused');
    act('resume');
    await until('resumed transfer', () => pending()?.state === 'active');
    act('cancel');
    await until('cancelled transfer', () => !pending());
    if (fs.existsSync(path.join(b.data, 'in', name))) throw new Error('cancelled file arrived');
  });
  await step(what + 'let go of, and Connect again', async () => {
    send(b, 'disconnect'); await until('gone: ' + short(b), () => !a.state.client && b.state.guest.status.state !== 'connected');
    await sleep(1500); if (a.state.client) throw new Error('it came back by itself');
    // Several: none is selected after it, as today, so Connect again has nothing to go by; its address does.
    if (multi) b.call('pair', '127.0.0.1:' + port);
    else send(b, 'connectAgain');
    await until('back', () => up(a, b)).catch(() => { throw new Error(short(a) + short(b)); });
    const [saved] = JSON.parse(fs.readFileSync(path.join(b.data, file), 'utf8'));
    if (b.state.guest.pairing || a.state.pairing || !savedToken || saved.token !== savedToken) throw new Error('Connect did not reuse the saved pairing');
  });
  await step(what + 'restarted: it connects by itself', async () => {
    const c = await b.quit(); if (c !== 0) throw new Error('it ended with ' + c);
    await until('gone', () => !a.state.client);
    b = start(n + 'b', port + 10, multi); await b.up();
    await until('back', () => up(a, b), 30000).catch(() => { throw new Error(short(a) + short(b)); });
  });
  await step(what + 'forgotten: gone on both, and from the file', async () => {
    send(b, 'forgetHost', a.state.macId);
    await until('gone', () => !a.state.client && !b.state.guest.hosts.length).catch(() => { throw new Error(short(a) + short(b)); });
    if (JSON.parse(fs.readFileSync(path.join(b.data, file), 'utf8')).length) throw new Error('still kept');
  });
  await step(what + 'they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); if (c.some((x) => x !== 0)) throw new Error(JSON.stringify(c)); });
}
(async () => {
  try { await pair(false, 48510); await pair(true, 48550); } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  for (const [, w] of all) if (w.code === null) w.p.kill('SIGKILL');
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
