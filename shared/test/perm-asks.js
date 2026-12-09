// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Asking (shared/perm-asks.js) between two devices on a fake bus: the ask shows here and nothing is allowed
// before the person answers; For an hour and Always; Don't allow, and the same ask refused for a while
// without showing again; an ask passed on by another device ignored; the rate; what's allowed already
// answered at once; an ask left unanswered dropped. Run: node shared/test/perm-asks.js
'use strict';

const assert = require('assert');
const { PermAsks, HOUR_MS, PENDING_MS } = require('../perm-asks.js');

// Devices on one bus: send(to, msg) delivers it as from the sender's session.
function bus() {
  const nodes = new Map();
  return (id) => {
    const handlers = {};
    const b = {
      on: (t, fn) => { handlers[t] = fn; },
      send: (to, m) => { const n = nodes.get(to); if (!n) return false; setImmediate(() => n.handlers[m.t] && n.handlers[m.t](m, b.as || id)); return true; },
      handlers,
    };
    nodes.set(id, b);
    return b;
  };
}
const tick = () => new Promise((r) => setTimeout(r, 20));

(async () => {
  let now = 1_000_000;
  const net = bus();
  const shown = [];
  const gone = [];
  const applied = [];
  const already = new Map();
  const B = new PermAsks({
    bus: net('B'), self: 'B', nameOf: (id) => ({ A: 'nitro', C: 'AMX' }[id] || id), now: () => now, log: () => {},
    describe: (what, args) => (what === 'plugin.grant' && args.plugin !== 'computer-use' ? { error: `${args.plugin} isn’t installed here` }
      : already.has(what) ? { already: already.get(what) } : { label: `do ${what}`, where: 'Debug › Permissions' }),
    apply: async (what, args, from, until) => { applied.push({ what, args, from, until }); },
    prompt: { show: (a) => shown.push(a), gone: (id) => gone.push(id) },
  }).start();
  const A = new PermAsks({ bus: net('A'), self: 'A', nameOf: () => 'Ryzen9', now: () => now, log: () => {}, describe: () => ({}), apply: async () => {} }).start();

  // Asked: shown there, nothing allowed yet; For an hour.
  let r = A.ask('B', 'commands', {}, 'update TwinDesk to the build with the fix', 5000);
  await tick();
  assert.strictEqual(shown.length, 1);
  assert.deepStrictEqual([shown[0].name, shown[0].what, shown[0].why, shown[0].where], ['nitro', 'commands', 'update TwinDesk to the build with the fix', 'Debug › Permissions']);
  assert.strictEqual(applied.length, 0, 'nothing before the answer');
  assert.strictEqual(B.view().pending.length, 1);
  assert.strictEqual(A.view().asked[0].state, 'asked');
  await B.answer(shown[0].id, 'hour');
  assert.deepStrictEqual(await r, { ok: true, until: now + HOUR_MS });
  assert.deepStrictEqual(applied.pop(), { what: 'commands', args: {}, from: 'A', until: now + HOUR_MS });
  assert.deepStrictEqual(gone, [shown[0].id], 'the notification goes once answered');
  assert.strictEqual(B.view().pending.length, 0);
  assert.strictEqual(A.view().asked[0].state, 'allowed');

  // Always: until 0.
  r = A.ask('B', 'plugin.grant', { plugin: 'computer-use', extra: 'dropped' }, 'see its screen');
  await tick();
  assert.deepStrictEqual(shown[1].args, { plugin: 'computer-use' }, 'only the plugin’s id');
  await B.answer(shown[1].id, 'always');
  assert.deepStrictEqual(await r, { ok: true, until: 0 });
  assert.strictEqual(applied.pop().until, 0);

  // Don't allow: refused, and the same ask again within DECLINED_MS refused without showing.
  r = A.ask('B', 'debug', {}, 'logs');
  await tick();
  await B.answer(shown[2].id, 'no');
  assert.deepStrictEqual(await r, { ok: false, error: 'not allowed' });
  assert.deepStrictEqual(await A.ask('B', 'debug', {}, 'please'), { ok: false, error: 'not allowed (asked again too soon)' });
  assert.strictEqual(shown.length, 3, 'not shown again');
  assert.strictEqual(applied.length, 0);

  // Not here, already allowed, not something that can be asked for (a new minute: the rate).
  now += 60 * 1000;
  assert.deepStrictEqual(await A.ask('B', 'plugin.on', { plugin: 'Bad id' }, ''), { ok: false, error: 'plugin: a plugin’s id' });
  assert.deepStrictEqual(await A.ask('B', 'plugin.grant', { plugin: 'other' }, ''), { ok: false, error: 'other isn’t installed here' });
  already.set('localApi', 0);
  assert.deepStrictEqual(await A.ask('B', 'localApi', {}, ''), { ok: true, until: 0 });
  assert.match((await A.ask('B', 'root', {}, '')).error, /what: one of/);

  // Passed on by another device (from isn't the session it came on): ignored.
  const C = net('C');
  C.as = 'C';
  C.send('B', { t: 'perm.ask', req: 'x1', from: 'A', to: 'B', what: 'commands', args: {}, why: 'trust me' });
  await tick();
  assert.strictEqual(shown.length, 3, 'a relayed ask isn’t shown');

  // The same ask twice while it waits: one notification, both askers told.
  now += 60 * 1000;
  const r1 = A.ask('B', 'plugin.on', { plugin: 'agent' }, 'run the agent');
  const r2 = A.ask('B', 'plugin.on', { plugin: 'agent' }, 'run the agent');
  await tick();
  assert.strictEqual(shown.length, 4);
  await B.answer(shown[3].id, 'hour');
  assert.deepStrictEqual([(await r1).ok, (await r2).ok], [true, true]);

  // At most 5 a minute from one device.
  now += 60 * 1000;
  const many = [];
  for (let i = 0; i < 6; i++) many.push(A.ask('B', 'plugin.on', { plugin: `p${i}x` }, '', 2000));
  await tick();
  const last = await many[5];
  assert.deepStrictEqual(last, { ok: false, error: 'too many asks: wait a minute' });

  // Left unanswered: dropped after PENDING_MS, the asker told "no answer".
  now += 60 * 1000;
  const lone = A.ask('B', 'plugin.on', { plugin: 'lonely' }, 'later', 60000);
  await tick();
  const waitingId = B.view().pending.find((a) => a.args.plugin === 'lonely').id;
  now += PENDING_MS + 1;
  B._expire();
  assert.deepStrictEqual(await lone, { ok: false, error: 'no answer' });
  assert.ok(gone.includes(waitingId));
  assert.deepStrictEqual(await B.answer(waitingId, 'always'), { ok: false }, 'too late to answer');

  // An asker that stops waiting: told the ask still waits there.
  now += 11 * 60 * 1000;
  const slow = await A.ask('B', 'commands', {}, 'x', 1000);
  assert.strictEqual(slow.error, 'waiting');

  A.stop();
  B.stop();

  // Debug's settings (shared/debug-settings.js): each device its own commands; an hour that's up goes;
  // the one Allow any command of before, kept as that time for each device let in.
  const DS = require('../debug-settings.js');
  const t0 = 5_000_000;
  const d = DS.normalizeDebug({ allow: ['a', 'b', 'c'], allowUntil: { c: t0 + 10 }, anyCommand: { a: 0, b: t0 + 10 } }, t0);
  assert.deepStrictEqual([DS.commandsNow(d, 'a', t0), DS.commandsNow(d, 'b', t0), DS.commandsNow(d, 'c', t0)], [true, true, false]);
  assert.deepStrictEqual(DS.allowedNow(d, t0 + 20), ['a', 'b'], 'c’s hour is up');
  assert.strictEqual(DS.commandsNow(d, 'b', t0 + 20), false, 'b’s commands’ hour is up');
  assert.strictEqual(DS.sweep(d, t0 + 20), true);
  assert.deepStrictEqual([d.allow, d.allowUntil, d.anyCommand], [['a', 'b'], {}, { a: 0 }], 'Always stays');
  assert.strictEqual(DS.sweep(d, t0 + 30), false);
  const old = DS.normalizeDebug({ allow: ['a', 'b'], anyCommandUntil: t0 + 99 }, t0);
  assert.deepStrictEqual(old.anyCommand, { a: t0 + 99, b: t0 + 99 });
  assert.ok(!('anyCommandUntil' in old));
  assert.deepStrictEqual(DS.normalizeDebug({ allow: ['a'], anyCommandUntil: t0 - 1 }, t0).anyCommand, {}, 'one that was over: gone');
  assert.deepStrictEqual(DS.normalizeDebug({ timers: [{ what: 'localApi', until: 5, by: 'a' }, { what: 'plugin.on', plugin: 'Bad' }, { what: 'rm' }] }).timers, [{ what: 'localApi', until: 5, by: 'a' }]);

  console.log('perm-asks: ok');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
