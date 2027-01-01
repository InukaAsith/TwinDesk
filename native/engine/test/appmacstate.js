// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the Mac's pages read of their state is all there: everything publishState (mac/main.js, mac/mesh/main.js) puts in it.
//   node native/engine/test/appmacstate.js out/appmacpage-test out/twindesk-engine
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), [page, exe] = process.argv.slice(2).map((p) => path.resolve(p));
// What comes later, or isn't on a Mac: each has its reason.
const LATER = new Set(['engines', 'bleAndroid']);
let bad = 0;
(async () => {
  for (const multi of [false, true]) {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmacstate-'));
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ app: { tcpPort: 48610, udpPort: 48611 }, updates: { auto: false } }));
    if (multi) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
    const w = new Win(exe, path.join(ROOT, process.platform === 'darwin' ? 'mac' : 'linux'), data, { MACSHARE_PROFILE: data });
    await w.up();
    const st = w.state;
    await w.quit();
    const r = process.platform === 'darwin' ? st : JSON.parse(cp.spawnSync(page, ['state'], { input: JSON.stringify({ state: st, file: { sharing: {}, virtual: {}, kvm: {}, keys: {}, ui: {}, app: {} }, displays: [] }) + '\n', encoding: 'utf8' }).stdout);
    const js = fs.readFileSync(path.join(ROOT, multi ? 'mac/mesh/main.js' : 'mac/main.js'), 'utf8');
    const names = new Set([...js.matchAll(/\bstate\.(\w+) = /g)].map((m) => m[1]));
    const none = [...names].filter((n) => r[n] === undefined && !LATER.has(n));
    if (none.length) bad++;
    console.log(`${none.length ? 'FAIL' : 'ok  '} ${multi ? 'several' : 'one'}: ${names.size} parts${none.length ? ', not there: ' + none.join(' ') : ''}`);
    if (process.env.SHOW) fs.writeFileSync(process.env.SHOW + (multi ? '-m' : '-1') + '.json', JSON.stringify(r, null, 1));
    if (process.env.PRINT) console.log(`STATE ${multi ? 'm' : '1'} ${require('zlib').gzipSync(JSON.stringify(r)).toString('base64')}`);
    fs.rmSync(data, { recursive: true, force: true });
  }
  process.exit(bad ? 1 : 0);
})();
