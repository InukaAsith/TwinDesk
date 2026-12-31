// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Both real modules against meshmgr.cpp, then each pair of implementations talking to one another.
'use strict';
const assert = require('node:assert/strict'), { spawn } = require('node:child_process'), { createInterface } = require('node:readline');
const { MeshMgr } = require('../../../shared/mesh-mgr.js'), { MeshView } = require('../../../shared/mesh-view.js');
const scenes = +process.argv[3] || 200, seed = +process.argv[4] || 1;
let state = seed;
const rand = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) % n);
const pick = a => a[rand(a.length)], yes = () => rand(101) < 50;
const children = [];
function native() {
  const child = spawn(require('path').resolve(process.argv[2]), [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  children.push({ child, exit: new Promise(resolve => child.once('exit', resolve)) });
  return async x => {
    child.stdin.write(JSON.stringify(x) + '\n');
    const line = await lines.next();
    assert(!line.done, 'native test stopped');
    return JSON.parse(line.value);
  };
}

let world;
const print = console.log;
console.log = s => world.events.push(['log', s]);
Date.now = () => world.now;
Math.random = () => 0.123456;
global.setTimeout = (fn, ms) => {
  const t = { at: world.now + ms, fn };
  world.timers.push(t);
  return t;
};
global.clearTimeout = t => { world.timers = world.timers.filter(x => x !== t); };

function original(Manager = MeshMgr, View = MeshView) {
  let w, m, v, settings, links, handlers, peers;
  const event = (...args) => w.events.push(structuredClone(args));
  function start(o) {
    settings = { mgr: o.cfg };
    links = []; handlers = {}; peers = { welcome: [], closed: [] };
    const bus = {
      on: (t, fn) => { handlers[t] = fn; }, onPeer: (t, fn) => peers[t].push(fn),
      connectedIds: () => links, send: (id, msg) => { event('send', id, msg); return true; },
    };
    const mesh = { peers: () => links.map(id => ({ id, mesh: true, send: msg => bus.send(id, msg) })) };
    const common = { bus, mesh, selfId: o.self, name: () => o.self, os: o.os, isPhone: id => id === 'P', devices: () => o.devices };
    v = new View({ ...common, battery: () => w.battery });
    m = new Manager({ ...common, settings: () => settings, save: () => event('save', settings.mgr),
      pro: o.pro, canManage: o.manage, onChange: () => event('change'), wakes: () => ['B', 'bad!'],
      wake: id => { event('wake', id); return id === 'B'; }, local: { can: () => o.can, do: a => event('power', a) } });
  }
  return async ([op, a, b, c]) => {
    if (op === 'start') w = { now: 1700000000000, timers: [], battery: a.battery };
    world = w;
    w.events = [];
    let result = null;
    switch (op) {
      case 'start': start(a); break;
      case 'welcome': links.push(a); peers.welcome.forEach(f => f(a)); break;
      case 'closed': links = links.filter(id => id !== a); peers.closed.forEach(f => f(a)); break;
      case 'tick': w.battery = a; v.tick(); m.tick(); break;
      case 'advance': {
        const end = w.now + a;
        w.timers.sort((x, y) => x.at - y.at);
        while (w.timers.length && w.timers[0].at <= end) {
          const t = w.timers.shift(); w.now = t.at; t.fn(); await Promise.resolve();
        }
        w.now = end; break;
      }
      case 'msg': handlers[b.t](b, a); break;
      case 'on': result = m.setOn(a); break;
      case 'pick': result = m.pick(a, b); break;
      case 'answer': result = m.answer(a, b, c); break;
      case 'unlock': result = m.setUnlock(a, b); break;
      case 'revoke': result = m.revoke(a); break;
      case 'act': m.act(a, b).then(r => event('result', r)); break;
      default: assert.fail(op);
    }
    await Promise.resolve();
    const view = m.view();
    return [w.events, result, settings.mgr, view, v.view(), ['A', 'B', 'C', 'P'].map(id => m.mayUnlock(id))];
  };
}
const start = (self = 'A', pro = true, os = 'win', cfg = {}) => ['start', {
  self, pro, os, cfg, manage: pro || os === 'mac', can: { lock: true, sleep: true, restart: true, shutdown: false, extra: true },
  devices: ['A', 'B', 'C', 'P'].map(id => ({ id, name: id === 'C' ? '' : id + ' desk', online: id !== 'C', os: 'linux' })),
  battery: { battery: 44, charging: true },
}];
const offer = (perm, on = true, from = 'B') => ['msg', from, { t: 'mgr.offer', perm, on }];
const cmd = (what, from = 'B') => ['msg', from, { t: 'mgr.cmd', rid: 'r'.repeat(50), do: what }];
const dev = (mgr, power = true) => ['msg', 'B', { t: 'mgr.dev', mgr, pro: true, grants: { A: { power } }, can: { lock: true, sleep: 'yes' } }];

async function compare(cpp) {
  const js = original();
  let count = 0;
  async function step(x) {
    const expected = await js(structuredClone(x)), got = await cpp(x);
    try { assert.deepEqual(got, expected); } catch (e) { console.error('FAIL', seed, count, x); throw e; }
    ++count;
    return got[0];
  }
  for (const x of [start(), ['welcome','B'], ['welcome','P'], ['welcome','C'], ['act','B','lock'], ['on',true],
    ['act','B','unknown'], ['act','B','lock'], ['pick','P',true], ['pick','A',true], ['pick','!',true],
    ['pick','B',true], ['unlock','B',true], cmd('lock'), dev(true), cmd('sleep'), cmd('wake'), cmd('lock','P'),
    offer('unlock'), offer('power',true,'P'), offer('bad'), offer('power'), ['answer','B','power',false], cmd('lock'),
    offer('power'), ['answer','B','power',true], cmd('lock','C'), cmd('shutdown'), cmd('lock'), cmd('sleep'),
    ['advance',1499], ['advance',1], offer('unlock'), ['answer','B','unlock',true], ['unlock','B',true],
    ['pick','B',true], ['act','B','wake'], ['closed','B'], ['act','B','wake'], ['act','B','restart'],
    ['welcome','B'], ['msg','P',{t:'mesh.ask'}], ['msg','P',{t:'mesh.do',rid:'a'}],
    ['msg','B',{t:'mesh.dev',batt:{level:52}}], ['advance',90000], ['tick',{level:0}], ['advance',1], ['tick',{level:100}]]) await step(x);
  await step(["act","B","lock"]); // same millisecond and random suffix as the next one
  const rid = (await step(['act','B','lock'])).find(e => e[0] === 'send')[2].rid;
  await step(['msg','C',{t:'mgr.res', rid, ok:true}]);
  await step(['advance',7999]); await step(['advance',1]);
  for (const x of [offer('power',false),cmd('restart'),offer('power'),['answer','B','power',true],dev(false),cmd('lock'),
    ['revoke','B'], ['on',false], start('A',false,'linux',{on:true,grants:{B:{power:true}}}), ['on',true], offer('unlock')]) await step(x);
  for (let i=0;i<12;i++) await step(offer('power',true,'peer'+i));
  for (let i=0;i<scenes;i++) {
    const pro=yes();
    await step(start('A',pro,pro?'win':pick(['linux','mac']),{on:yes(),picked:{B:{unlock:yes()}},grants:{B:{power:yes(),at:'3'},'!':{unlock:true}}}));
    await step(['welcome','B']); await step(['welcome','P']);
    for (let j=0;j<28;j++) {
      const id=pick(['B','B','C','P']), perm=pick(['power','unlock']), action=pick(['lock','sleep','shutdown','restart','wake','unknown']);
      await step(pick([offer(perm,yes(),id),dev(yes(),yes()),cmd(action,id),['answer',id,perm,yes()],['revoke',id],
        ['on',yes()],['pick',id,yes()],['unlock',id,yes()],['act',id,action],['advance',pick([1,1500,8000,60000,90001])],
        ['tick',{level:rand(120),charging:yes()}],['msg',id,{t:'mesh.ask'}],['msg',id,{t:'mesh.dev',o:'C',s:rand(3),batt:{battery:rand(105)}}]]));
    }
  }
  print(scenes+' random scenes, '+count+' steps the same, seed '+seed);
}
async function pair(a,b) {
  const run = { A:a, B:b };
  async function play(id,x) {
    const queue=[[id,x]], events=[];
    while(queue.length) {
      const [from,step]=queue.shift();
      const r=await run[from](step);
      events.push(...r[0]);
      for(const [kind,to,msg] of r[0]) if(kind==='send') queue.push([to,['msg',from,msg]]);
    }
    return events;
  }
  await a(start()); await b(start('B'));
  await play('A',['welcome','B']); await play('B',['welcome','A']); await play('A',['on',true]);
  await play('A',['pick','B',true]); await play('B',['answer','A','power',true]);
  await play('A',['unlock','B',true]); await play('B',['answer','A','unlock',true]);
  assert((await b(['advance',1]))[5][0]);
  const lock=await play('A',['act','B','lock']);
  assert.deepEqual(lock.filter(e=>e[0]==='power'||e[0]==='result'),[['power','lock'],['result',{ok:true,why:''}]]);
  await play('B',['revoke','A']);
  assert.deepEqual(await play('A',['act','B','lock']),[['change'],['result',{ok:false,why:'revoked'}]]);
}
// Older clients that already speak mgr.*. Keep their Pool and protocol with them.
async function releases(a, b) {
  const cp = require('node:child_process'), fs = require('node:fs'), path = require('node:path');
  const root = path.resolve(__dirname, '../../..');
  for (const tag of ['v3.4.2', 'v3.6.5']) {
    if (cp.spawnSync('git', ['cat-file','-e',tag+':shared/mesh-mgr.js'], {cwd:root}).status) {
      print('Release sources unavailable: ' + tag);
      continue;
    }
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'td-mgr-'));
    try {
      for (const file of ['mesh-mgr.js', 'mesh-view.js', 'mesh.js', 'protocol.js'])
        fs.writeFileSync(path.join(dir,file),cp.execFileSync('git',['show',tag+':shared/'+file],{cwd:root}));
      const old = () => original(require(path.join(dir,'mesh-mgr.js')).MeshMgr, require(path.join(dir,'mesh-view.js')).MeshView);
      await pair(a,old());
      await pair(old(),b);
      print('Both manager directions passed with ' + tag);
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  }
}
(async () => {
  const a=native(), b=native();
  try {
    await compare(a);
    for (const left of [a,original()]) for (const right of [b,original()]) await pair(left,right);
    print('Mesh managers: all four pairings passed');
    await releases(a,b);
  } finally {
    children.forEach(c=>c.child.stdin.end());
    for (const c of children) assert.equal(await c.exit,0);
  }
})().catch(e=>{ console.error(e); process.exitCode=1; });
