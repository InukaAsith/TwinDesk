// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js on the Mac, with its own pages (mac/control.html, mac/mesh/control.html): what their state holds, that a switch is
// kept in the Mac's settings.json as mac/store.js has it, and that every button of preload-control.js has something behind it.
//   node native/engine/test/app-macpage.js [twindesk-engine]   on a Mac
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmacpage-'));
// Still to come (docs/native-mac-handoff.md): a button that isn't here and has nothing behind it fails.
const LATER = new Set(['setRezume', 'setModules', 'setShareMac', 'chooseShareFolder', 'stopSharingFolder', 'setSmb', 'openPcShare', 'openPcShell', 'openDrive', 'setWakeOnLan', 'phoneAppMenu', 'bleFind', 'connectBle',
  'keepPcAppInDock', 'addVirtual', 'removeVirtual', 'setStreamTarget', 'phonePick', 'openClip']);
// What ends or restarts it, or opens something of the system.
const NOT = new Set(['relaunch', 'setLanguage', 'setMulti', 'openUpdate', 'checkUpdates', 'disconnect']);
let bad = 0;
const ok = (x, why) => { if (!x) throw new Error(typeof why === 'string' ? why : JSON.stringify(why)); };
const step = async (what, fn) => { try { await fn(); console.log('ok   ' + what); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const end = setTimeout(() => { console.log('FAIL took too long'); process.exit(1); }, 240000);
const send = (x, name, ...a) => x.event({ e: 'page', id: x.id, m: JSON.stringify(['send', name, a.map((v) => (v === undefined ? { $u: 1 } : v))]) });

async function one(multi, port) {
  const data = path.join(home, multi ? 'multi' : 'one'), what = multi ? 'several: ' : '';
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, ui: { setupDone: true } }));
  if (multi) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  const kept = () => JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
  const x = new Win(exe, path.join(ROOT, 'mac'), data, { MACSHARE_PROFILE: data, MACSHARE_DEV_NAME: 'My Mac' });
  try {
    await step(what + 'it starts, and its page has its state', async () => {
      await x.up();
      const s = x.state;
      ok(s.macName === 'My Mac' && s.macId === kept().macId, [s.macName, s.macId, kept().macId]);
      ok(s.sharing && s.sharing.on === false && Array.isArray(s.sharing.displays) && s.sharing.virtual && s.streamInput === true && s.displayMode, s.sharing);
      ok(s.permissions && s.guest && s.guest.status && Array.isArray(s.guest.hosts) && Array.isArray(s.paired) && s.client === null && s.connect, [s.permissions, s.guest, s.paired, s.client, s.connect]);
      ok(s.smb && !('secret' in s.smb), s.smb);
    });
    await step(what + 'its switches are kept as the Mac has them', async () => {
      send(x, 'setDisplayMode', 'mirror'), send(x, 'setSharingOpts', { fps: 30 }), send(x, 'setApps', { offer: false }), send(x, 'setFiles', { dragEdge: false });
      await until('kept', () => { const k = kept(); return k.virtual.enabled === false && k.sharing.fps === 30 && k.apps.offer === false && k.files.dragEdge === false; }, 5000).catch(() => { throw new Error(JSON.stringify([kept().virtual, kept().sharing, kept().apps, kept().files])); });
      ok(!('pcScreen' in kept()) && !('monitor' in kept()), Object.keys(kept()));
      await until('shown', () => x.state.displayMode === 'mirror' && x.state.sharing.fps === 30, 5000);
    });
    await step(what + 'every button has something behind it', async () => {
      const js = fs.readFileSync(path.join(ROOT, multi ? 'mac/mesh/preload-control.js' : 'mac/preload-control.js'), 'utf8');
      const names = [...js.slice(js.indexOf('const ACTIONS'), js.indexOf('];')).replace(/\/\/.*/g, '').matchAll(/'(\w+)'/g)].map((m) => m[1]).filter((n) => !NOT.has(n));
      ok(names.length > 100, names.length);
      for (const n of names) send(x, n, undefined);
      await sleep(3000);
      ok(x.code === null, 'it ended: ' + x.code);
      const none = [...new Set([...x.log.matchAll(/not without Node\.js yet: (\S+)/g)].map((m) => m[1]))];
      console.log('     still to come: ' + none.join(' '));
      ok(none.every((n) => LATER.has(n)), none.filter((n) => !LATER.has(n)));
      await x.call('getState');
    });
    await step(what + 'it quits', async () => { const c = await x.quit(); ok(c === 0, String(c)); });
  } finally { if (x.code === null) await x.quit(); if (bad) console.log(x.log.slice(-4000)); }
}
(async () => {
  await one(false, 48410);
  await one(true, 48420);
  clearTimeout(end);
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
