// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// macspaces.cpp against shared/mac-spaces.js, mac/space-switch.js and shared/screen-pick.js, displayshots.cpp against
// mac/display-shots.js and shared/display-preview.js: made-up desktops, and viewers that ask, leave and come back while the
// helper answers when it likes. node spaces.js <program> [seed] [scripts]
'use strict';
const assert = require('assert'), path = require('path');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 250;
const T = require('./pretend.js')(seed), { r, int, pick, many, w, say, quiet } = T;
const ROOT = path.join(__dirname, '../../../');
const S = require(ROOT + 'shared/mac-spaces.js'), V = require(ROOT + 'shared/display-preview.js');
const { SpaceSwitch, SpaceLook, DesktopRefresh } = require(ROOT + 'mac/space-switch.js'), { DisplayShots } = require(ROOT + 'mac/display-shots.js');
T.clock();
const lines = [], want = [], seen = {};
const note = (k) => { seen[k] = (seen[k] || 0) + 1; };
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const json = (v) => J(v);

// ---- plain questions ----
const odd = () => pick([null, '', 0, -1, 1.5, '0', '007', '-3', 'x', true, [], {}, 1e20, '99999999999999999999999']);
const maybe = (p, f) => (r() < p ? odd() : f());
const NAMES = ['Built-in', ' A  B\u200e\n', 'é\u00a0x', '', 'x'.repeat(80), '中 文'];
const look = (clean) => {
  const p = clean ? 0 : 0.04, n = clean ? int(1, 3) : int(0, 4), big = r() < 0.03;
  const displays = many(big ? 11 : n, (k) => {
    const spaces = many(int(clean ? 1 : 0, r() < 0.03 ? 70 : 4), (m) => maybe(p, () => String((r() < 0.05 ? 1 : k + 1) * 100 + m)));
    return { uuid: maybe(p, () => `U${k}`), cgId: maybe(p, () => (r() < 0.8 ? k + 1 : String(k + 1))), current: maybe(p, () => pick(spaces.length ? spaces : ['5'])), spaces: r() < p ? odd() : spaces };
  });
  return { ax: r() < (clean ? 0.97 : 0.8), composed: r() < (clean ? 0.95 : 0.7), spans: r() < 0.1, inputHeld: r() < 0.08, holdWhy: pick(['overview', 'accessibility', '', null]), overview: pick(clean ? ['hidden', 'hidden', 'hidden', 'hidden', 'visible'] : ['hidden', 'visible', 'unknown']), displays: r() < p ? odd() : displays };
};
const viewed = () => pick([null, () => ({ id: maybe(0.1, () => pick([1, 2, '1', 3])), ...(r() < 0.8 ? { generation: maybe(0.1, () => int(0, 3)) } : {}), ...(r() < 0.8 ? { session: maybe(0.1, () => int(0, 3)) } : {}) })].map((x) => (typeof x === 'function' ? x() : r() < 0.2 ? x : { id: int(1, 3), generation: 1, session: 1 })));
const named = () => many(int(0, 11), (k) => maybe(0.04, () => ({ id: maybe(0.05, () => pick([k + 1, String(k + 1), 1])), [pick(['name', 'label'])]: pick(NAMES), primary: k === 0 })));
const shown = () => many(int(0, 11), (k) => maybe(0.04, () => ({ id: maybe(0.08, () => pick([k + 1, String(k + 1), `-${k}`])), label: pick(NAMES), name: 'N', primary: pick([true, 0, 1, 'y']), virtual: r() < 0.1, ...(r() < 0.5 ? { pixelWidth: pick([1920, '2560', 'x', 0, 20000, 99.5]) } : { w: 1440.4 }), h: 900 })));
const cat = () => (r() < 0.1 ? null : S.desktopCatalog(look(r() < 0.8), viewed(), named(), { offerDisplays: r() < 0.7 }));
const request = () => {
  const l = look(r() < 0.8), v = viewed(), n = named(), offerDisplays = r() < 0.5, c = S.desktopCatalog(l, v, n, { offerDisplays });
  const d = c && pick(c.displays), at = d ? int(0, Math.max(0, d.spaces.length - 1)) : 0;
  return [l, { displayId: maybe(0.05, () => (d ? d.id : '1')), spaceId: maybe(0.05, () => (d ? d.spaces[at] : '100')), index: maybe(0.05, () => at), count: maybe(0.05, () => (d ? d.count : 1)), rev: maybe(0.08, () => (c ? c.rev : 1)), viewed: v, named: n, offerDisplays }];
};
const jpeg = () => { const b = Buffer.alloc(pick([3, 4, 40, 24 * 1024, 24 * 1024 + 1]), 7); if (r() < 0.9) { b[0] = 0xff; b[1] = 0xd8; } if (r() < 0.9) { b[b.length - 2] = 0xff; b[b.length - 1] = 0xd9; } const s = b.toString('base64'); return r() < 0.1 ? pick([s + '===', '=', s.slice(1), s + '\n', '*' + s]) : s; };
const kept = () => [...new Map(many(int(0, 5), () => [String(int(1, 3)), String(int(1, 3) * 100 + int(0, 2)), int(0, 9000)]).map((x) => [x[0] + x[1], x])).values()];
const shots = (l) => new Map(l.map(([d, s, at]) => [V.key(d, s), { at }]));
const FN = {
  dir: [() => [{ dir: pick(['prev', 'next', 1, -1, '1', null, 0]) }], S.dirOf],
  absolute: [() => { const m = { t: 'screen.space', ...(r() < 0.9 ? { spaceId: maybe(0.1, () => '5') } : {}), index: maybe(0.1, () => 1), count: maybe(0.1, () => 2), rev: maybe(0.1, () => 77), displayId: maybe(0.2, () => 3) }; if (r() < 0.3) m.dir = pick(['prev', null, '']); if (r() < 0.1) return [pick([null, [], { dir: 1 }])]; return [m]; }, S.absoluteRequest],
  viewed: [() => [{ ...(r() < 0.5 ? { viewer: r() < 0.8 } : {}), waitingPolicy: r() < 0.1, sharing: r() < 0.9, choiceMode: pick(['none', 'mirror', null]), activeId: pick([1, 1, '1', null]), want: pick([{ id: 1, generation: 2 }, { id: 1 }, null, { id: null }, { id: '1' }]) }], S.viewedDisplay],
  resolve: [() => [{ id: maybe(0.3, () => 2) }, r() < 0.3 ? {} : { displayId: maybe(0.3, () => pick([2, '2', 3])) }], S.resolveTarget],
  token: [() => [viewed()], S.viewToken],
  same: [() => [S.viewToken(viewed()), S.viewToken(viewed())], S.sameView],
  fence: [() => [pick([false, S.viewToken(viewed())]), pick([false, S.viewToken(viewed())])], (a, b) => S.fenceView(a === false ? undefined : a, b === false ? undefined : b)],
  switch: [() => [look(r() < 0.7), { displayId: maybe(0.05, () => int(1, 3)), dir: pick([1, -1, 1, -1, 0]) }], S.planSwitch],
  select: [request, S.planSelect],
  catalog: [() => [look(r() < 0.6), viewed(), named(), r() < 0.6], (a, b, c, d) => S.desktopCatalog(a, b, c, { offerDisplays: d })],
  offer: [() => [shown(), { ...(r() < 0.5 ? { mesh: r() < 0.5 } : {}), ...(r() < 0.5 ? { remote: r() < 0.5 } : {}), ...(r() < 0.5 ? { held: r() < 0.5 } : {}) }], S.catalogOffer],
  spaces: [() => [look(r() < 0.8), viewed()], S.offerSpaces],
  hold: [() => [look()], S.spaceHold],
  gens: [() => [many(6, () => pick(['', 'a', 'b', 'a']))], (l) => { const s = {}; return l.map((k) => S.noteGeneration(s, k)); }],
  targets: [() => [cat()], V.currentTargets],
  current: [() => [look(r() < 0.7), String(int(1, 3))], V.currentSpaceId],
  choose: [() => [V.currentTargets(cat()), kept(), 10000, r() < 0.9], (a, b, c, d) => V.choose(a, shots(b), c, d)],
  due: [() => [V.currentTargets(cat()), kept(), 10000], (a, b, c) => V.dueIn(a, shots(b), c)],
  epoch: [() => [pick([1, 0, -1, 2 ** 48 - 1, 2 ** 48, 1.5, '1', null])], V.askEpoch],
  jpeg: [() => [maybe(0.05, jpeg), pick([480, 481, 1, 0, 1.5, '5']), pick([480, 300, 0])], (a, b, c) => { const j = V.decodeJpeg(a); return j && [j.toString('base64'), V.acceptJpeg(j, b, c)]; }],
};
for (let k = 0; k < 6000; k++) {
  const f = pick(Object.keys(FN)), args = J(FN[f][0]()), v = FN[f][1](...J(args));
  lines.push(JSON.stringify(['pure', f, ...args])), want.push(json(v));
  if (v && v.ok) note(`${f} ok`); else if (v && v.why) note(`${f} ${v.why}`);
}

// ---- viewers ----
let x;
const conn = (n) => x.conns.get(n) || null, nameOf = (c) => [...x.conns].find(([, v]) => v === c)?.[0] || '';
const DO = {
  new(mesh) {
    T.fresh();
    x = { conns: new Map(), socks: new Map(), mesh, session: null, current: null, enabled: true, offer: false, target: null, names: [], sample: null };
    const y = x, helper = { request: (cmd, args) => T.ask(cmd, args), send: (cmd) => say('send', cmd) };
    const authorize = (c) => (y.mesh ? S.meshGate(() => y.session, c) : S.streamInputGate(c, () => y.current)), reply = (c, m) => say('to', nameOf(c), m);
    const view = () => { if (y.target === 'broken') throw new Error('gone'); return y.target; };
    new SpaceSwitch({ listen: (f) => { y.sw = f; }, helper, enabled: () => y.enabled, authorize, targetFor: view, reply, names: () => { if (y.names === null) throw new Error('gone'); return y.names; }, offerDisplays: () => y.offer });
    y.look = new SpaceLook(helper, () => say('changed', y.look.current()));
    new DesktopRefresh({ listen: (f) => { y.refresh = f; }, authorize, viewFor: (c) => S.viewToken(view(c)), spaceLook: y.look, reply });
    y.shots = new DisplayShots({ helper, readLocked: () => T.ask('locked', {}), freshLook: () => T.ask('look', {}), sample: () => (y.sample ? { ...y.sample, conn: conn(y.sample.conn) } : null), send: reply });
  },
  conn(n, v) {
    const sock = (s) => { if (!s) return null; if (!x.socks.has(s)) x.socks.set(s, { s }); return x.socks.get(s); }, c = x.conns.get(n) || {};
    Object.assign(c, { authed: v.authed, released: v.released, ws: sock(v.ws), alt: sock(v.alt), deviceId: v.device });
    if (c.ws) c.ws.readyState = v.open ? 1 : 3;
    x.conns.set(n, c);
  },
  session(v) { x.session = Object.assign(x.session || {}, { ...v, link: conn(v.link), ctx: conn(v.ctx) }); },
  state(v) { Object.assign(x, v, { current: conn(v.current) }); },
  switch(n, m) { x.sw(m, conn(n)); }, refresh(n, m) { x.refresh(m, conn(n)); }, look(force) { x.look.refresh({ force }); },
  sample(v) { x.sample = v; }, watch(n, e) { x.shots.watch(conn(n), e); }, cancel(s) { x.shots.cancel(s ? 'session' : 'close'); }, kick() { x.shots.kick(); },
  answer: T.answer, tick: T.tick,
};
async function step(...q) {
  q = J(q);
  w.log = [];
  lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1));
  await quiet();
  if (q[0] !== 'tick') await T.tick(10); // today's watch over who asked runs at every turn, the new one every 5 ms
  for (const [a, b, c] of w.log) note(a === 'ask' ? `ask ${c}` : a === 'to' ? `${c.t} ${c.why || c.ok || c.unavailable || c.clear || c.jpeg?.length > 0}` : `${a} ${a === 'send' ? b : ''}`);
  want.push(w.log);
}
(async () => {
  for (let k = 0; k < count; k++) {
    const mesh = r() < 0.4, conns = {};
    let l = look(true), gen = 1, epoch = 0, input = true;
    const put = async (n, v) => { conns[n] = { ...conns[n], ...v }; await step('conn', n, conns[n]); };
    const state = () => step('state', { enabled: r() < 0.97 && input, offer: r() < 0.7, current: pick(['a', 'a', 'a', 'a', 'a', 'a', 'b']), target: r() < 0.02 ? pick([null, 'broken']) : { id: 1, generation: gen, session: 1 }, names: r() < 0.02 ? null : [{ id: 1, name: 'One', primary: true }, { id: '2', name: 'Two' }] });
    const catalog = () => S.desktopCatalog(l, { id: 1, generation: gen, session: 1 }, [{ id: 1, name: 'One', primary: true }, { id: '2', name: 'Two' }], { offerDisplays: true });
    const sample = () => step('sample', r() < 0.02 ? null : { conn: r() < 0.96 ? 'a' : 'b', sharing: r() < 0.98, ...(r() < 0.9 ? {} : { input }), catalog: r() < 0.98 ? catalog() : null, capture: 1, viewGen: gen });
    await step('new', mesh);
    for (const n of ['a', 'b']) await put(n, { authed: true, released: false, open: true, ws: `${n}1`, alt: '', device: n });
    if (mesh) await step('session', { connected: true, linkUp: false, hostUp: true, link: 'b', ctx: 'a' });
    await state(); await sample();
    const reply = (a) => {
      switch (a.what) {
        case 'spacesLook': case 'look': return r() < 0.03 ? odd() : { ...l, overview: r() < 0.93 ? 'hidden' : l.overview };
        case 'spacesSwitch': return { phase: r() < 0.95 ? 'armed' : 'x', token: r() < 0.95 ? a.args.token : '0' };
        case 'locked': return r() < 0.03 ? pick([true, null]) : false;
        case 'displayShot': return r() < 0.08 ? { unavailable: pick(['os', 'permission', 'x']) } : r() < 0.03 ? null : { displayId: r() < 0.96 ? a.args.displayId : 9, width: pick([480, 300]), height: 270, jpeg: r() < 0.05 ? jpeg() : Buffer.from([0xff, 0xd8, ...many(int(0, 30), () => int(0, 255)), 0xff, 0xd9]).toString('base64') };
        default: return null;
      }
    };
    for (let n = int(20, 60); n--;) {
      const what = r();
      if (what < 0.5) {
        const open = [...w.asked.keys()];
        if (open.length) { const id = pick(open), a = w.asked.get(id); await step('answer', id, r() < 0.06 ? pick(['shared', 'overview', 'timeout', 'stale']) : '', reply(a)); continue; }
        await step('tick', pick([100, 1000, 2500, 8000]));
      } else if (what < 0.62) {
        const c = catalog(), d = c && pick(c.displays);
        await step('switch', r() < 0.95 ? 'a' : 'b', { t: 'screen.space', ...(r() < 0.5 || !d ? { dir: pick(['prev', 'next', 'next', 1, 'up']), ...(r() < 0.3 ? { displayId: pick([1, '1', 2, 'x']) } : {}) } : { spaceId: pick(d.spaces), index: d.spaces.length > 1 ? int(0, 1) : 0, count: d.count, rev: r() < 0.95 ? c.rev : 5, displayId: r() < 0.9 ? 1 : d.id }) });
      } else if (what < 0.68) await step('refresh', r() < 0.95 ? 'a' : 'b', { t: 'screen.desktops', epoch: pick([1, 7, -1, 'x', 2 ** 33]) });
      else if (what < 0.72) await step('look', r() < 0.3);
      else if (what < 0.84) await step('watch', r() < 0.95 ? 'a' : 'b', r() < 0.95 ? (r() < 0.6 ? epoch || 1 : ++epoch) : pick([0, null, 1.5]));
      else if (what < 0.86) await step('cancel', r() < 0.4);
      else if (what < 0.9) await step('kick');
      else if (what < 0.93) { l = r() < 0.5 ? look(true) : { ...l, displays: l.displays.map((d) => ({ ...d, current: pick(d.spaces) })) }; await sample(); }
      else if (what < 0.95) { if (r() < 0.5) gen++; input = r() < 0.9; await state(); await sample(); }
      else if (what < 0.965) { await put('a', pick([{ ws: `a${int(1, 3)}` }, { open: r() < 0.7 }, { authed: r() < 0.8 }, { released: r() < 0.3 }, { alt: 'a9' }])); }
      else if (what < 0.975 && mesh) { await step('session', { connected: r() < 0.9, linkUp: r() < 0.2, hostUp: r() < 0.9, link: 'b', ctx: 'a' }); }
      else if (mesh) { // whose socket, which way out
        const s = pick(['a1', 'a9', 'b1', 'zz']), [p, q] = [pick(['a', 'b']), pick(['a', 'b'])];
        lines.push(JSON.stringify(['who', s, p, q]));
        want.push([nameOf(S.meshSource(x.session, x.socks.get(s))), nameOf(V.outbound(x.session)), !!V.authorizeWant(conn(p), conn(q))]);
      } else await step('tick', pick([300, 9000]));
    }
  }
  T.compare(process.argv[2], lines, want);
  for (const k of ['select ok', 'switch ok', 'ask spacesCommit', 'ask spacesAbort', 'ask displayShot', 'screen.space.result true', 'screen.space.result stale', 'screen.preview true', 'screen.desktops true', 'screen.desktops stale']) assert.ok(seen[k] > 0, `never: ${k} ${JSON.stringify(seen)}`);
  console.log(`spaces: 6000 questions, ${count} scripts, ${lines.length} lines the same (seed ${seed})`, process.env.SEEN ? seen : '');
  process.exit(0);
})();
