// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What Connect does with a device on the Mac (appmacpage.cpp plan) against today's mac/connect-plan.js.
//   node native/engine/test/appmacplan.js out/appmacpage-test
'use strict';
const cp = require('child_process'), path = require('path');
const { planConnect } = require(path.join(__dirname, '../../../mac/connect-plan.js'));
const some = (l) => l[Math.floor(Math.random() * l.length)], ids = ['a', 'b', 'c'], at = ['10.0.0.1', '10.0.0.2', ''];
const asks = [];
for (let i = 0; i < 3000; i++) {
  const host = (id) => ({ id, name: some(['Host', '']), address: some(at), port: some([47800, 5]) });
  asks.push({ dev: Math.random() < 0.7 ? { id: some(ids), name: some(['Zoë', 'PC']), os: some(['mac', 'win', 'linux', 'android', 'ios']), address: some(at), port: some([47800, 9]) } : null, address: some(at), paired: ids.filter(() => Math.random() < 0.3), hosts: ids.filter(() => Math.random() < 0.4).map(host) });
}
const r = cp.spawnSync(path.resolve(process.argv[2]), ['plan'], { input: asks.map((q) => JSON.stringify({ dev: q.dev, address: q.address, pairedIds: q.paired.map((id) => ({ id })), hosts: q.hosts }) + '\n').join(''), encoding: 'utf8', timeout: 30000 });
const got = r.stdout.trim().split('\n').map((l) => JSON.parse(l));
const clean = (o) => JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
asks.forEach((q, i) => {
  const want = clean(planConnect({ dev: q.dev, address: q.address, pairedIds: q.paired, hosts: q.hosts }));
  if (clean(got[i]) !== want) { console.log('FAIL', JSON.stringify(q), '\n  got ', clean(got[i]), '\n  want', want); process.exit(1); }
});
console.log(`Connect on the Mac: ${asks.length} the same`);
