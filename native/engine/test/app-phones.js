// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js, Multi-device on, and two Android phones at once, made up here (fakephone.js): each has its wireless
// debugging, screen, pointer and chats; the pages show the one that's selected; calls stay with their phone until they end; one
// goes and the other keeps its windows.
//   node native/engine/test/app-phones.js [twindesk-engine]   Linux; needs Xvfb and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js'), { Phone } = require('./fakephone.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdphones-')), data = path.join(home, 'data'), DISPLAY = ':102';
fs.mkdirSync(data);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };

class One { // a phone's TwinDesk
  constructor(name, id, model, address) { Object.assign(this, { name, id, model, address, serial: address + ':5555', token: id.slice(0, 2).repeat(32), heard: [] }); }
  get kept() { return { id: this.id, name: this.name, os: 'android', tokenHash: crypto.createHash('sha256').update(this.token).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }; }
  send(m) { this.ws.send(JSON.stringify(m)); }
  told(what, fn, ms) { return until(`${this.name} ${what}: ${JSON.stringify(this.heard.slice(-5)).slice(0, 600)}`, () => this.heard.find(fn), ms); }
  async connect() {
    this.ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:48280'); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    this.heard = [];
    this.ws.onmessage = (e) => { const m = JSON.parse(e.data); this.heard.push(m); if (m.t === 'ping') this.send({ t: 'pong', ts: m.ts }); };
    this.send({ t: 'hello', v: 1, id: this.id, name: this.name, os: 'android', token: this.token });
    await this.told('welcomed', (m) => m.t === 'welcome');
    this.send({ t: 'phone.info', model: this.model, maker: 'Google', sdk: 35, battery: this.name.length * 10, display: { w: 1080, h: 2400, dpi: 420 }, caps: [] });
    this.send({ t: 'adb.state', devOptions: true, wifi: true, canEnable: true, address: this.address, port: 5555 });
    this.send({ t: 'phone.apps', apps: [{ id: 'com.' + this.name.toLowerCase(), name: this.name + 's' }] });
    this.send({ t: 'hub.state', calls: { perm: 'ok' }, messages: { perm: 'ok' }, media: { perm: 'ok' }, files: { perm: 'ok' } });
  }
}

(async () => {
  const a = new One('Ann', 'a1'.repeat(16), 'Pixel 9', '10.9.0.1'), b = new One('Robert', 'b2'.repeat(16), 'Galaxy', '10.9.0.2');
  const phone = new Phone(home, null, [a.serial, b.serial]);
  await phone.up();
  const xt = path.join(home, 'xt'); cp.spawnSync('sh', ['-c', `cc -O1 -o "${xt}" "${path.join(ROOT, 'linux-helper/dev/xt.c')}" -lX11 -lXtst`]);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([a.kept, b.kept]));
  fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48280, udpPort: 48281 }, updates: { auto: false }, clipboard: { enabled: true, mode: 'instant', keepHistory: false }, ui: { chats: true }, hub: { calls: true, messages: true, callAudio: false }, kvm: { mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true, resistancePx: 0, speed: 1 }, phone: { mirror: 'adb', soundVia: 'adb', adbHold: true, wallpaper: false, input: 'adb', inputPicked: true } }));
  const x = cp.spawn('Xvfb', [DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const w = new Win(exe, phone.app, data, { TWINDESK_SHELL_QUIET: '1', DISPLAY, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: '1', ...phone.env });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); phone.stop(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-3500)); clean(); process.exit(2); }, 100000).unref();
  const ph = () => w.state.phone, line = (p) => (ph().phones || []).find((q) => q.id === p.id) || {};
  const its = (p, fn) => phone.find((s) => s.line.includes(`-s ${p.serial} `) && fn(s)), control = (p) => its(p, (s) => s.kinds.length === 1 && s.kinds[0] === 'control'), video = (p) => its(p, (s) => s.kinds.includes('video'));
  const select = async (p) => { await w.call('setActivePeer', p.id); await until(p.name + ' shown', () => ph().activeId === p.id && ph().info && ph().info.model === p.model); };
  const screens = () => [...w.small.values()].filter((s) => /phoneview\.html\?kind=screen&/.test(s.url));
  const open = async (p) => {
    const was = screens(); await select(p); await w.call('phoneScreen');
    const s = await until('a window', () => screens().find((q) => !was.includes(q)));
    w.event({ e: 'state', id: s.id, bounds: { x: 0, y: 0, width: 400, height: 760 }, inset: { x: 0, y: 28, width: 0, height: 28 }, focused: false, max: false, min: false, full: false });
    await until('its picture', () => s.said.some((m) => m.c === 'phoneview:video')); await until('its session', () => video(p));
    return s;
  };
  try {
    await w.up();
    await step('both are connected through wireless debugging, each to its own', async () => {
      await a.connect(); await b.connect();
      await until('both ready: ' + JSON.stringify(ph()).slice(0, 1500), () => line(a).state === 'ready' && line(b).state === 'ready' && control(a) && control(b), 30000);
      is(line(a).battery === 30 && line(b).battery === 60, ph().phones);
      is(ph().nearby.filter((p) => p.connected).length === 2, ph().nearby);
      const l = JSON.parse(fs.readFileSync(path.join(data, 'phone-adb-known.json'))); is(l.includes(a.id) && l.includes(b.id), l);
    });
    await step('the pages show the one that connected last, then the one that’s selected', async () => {
      is(ph().activeId === b.id || w.state.mesh.selectedId === ph().activeId, [ph().activeId, w.state.mesh]);
      for (const p of [a, b, a]) { await select(p); is(ph().bridge.serial === p.serial, ph().bridge); is((await w.call('phoneAssets')).apps[0].name === p.name + 's', 'its apps'); }
    });
    let sa, sb;
    await step('both screens at once; a click goes to the phone it’s in', async () => {
      sa = await open(a); sb = await open(b);
      is(!video(a).over && !video(b).over && screens().length === 2, 'one closed');
      for (const [s, p, no] of [[sa, a, b], [sb, b, a], [sa, a, b]]) {
        const n = video(p).got.length, m = video(no).got.length;
        for (const action of [0, 1]) s.say('phoneview:in', { t: 'touch', action, pointer: -1, x: 100, y: 200, buttons: action ? 0 : 1, actionButton: 1 });
        await until('the click', () => video(p).got.length >= n + 64); await sleep(80); is(video(no).got.length === m, 'the other one too');
      }
      await select(a); is(ph().bridge.windows.length === 1, ph().bridge.windows);
    });
    await step('a setting reaches both', async () => { await w.call('setPhone', { bitrateMbps: 6 }); is(!video(a).over && !video(b).over, 'a screen closed'); await until('it', () => ph().settings.bitrateMbps === 6); });
    await step('the pointer: over one side to one phone, over the other to the other', async () => {
      await until('all on the map', () => w.state.layout && [a, b].every((p) => w.state.layout.map.world[p.id]));
      const me = w.state.device.id, at = () => w.state.layout.map.world[me], mouse = (...l) => cp.spawnSync(xt, l.map(String), { env: { ...process.env, DISPLAY } });
      const put = async (p, side) => { const o = at(), s = w.state.layout.map.world[p.id]; is(await w.call('moveOnMap', p.id, side < 0 ? o.x - (s.w || 1080) : o.x + (o.w || 1280), o.y, 0), 'not moved'); await sleep(200); };
      for (let k = 0; k < 2; k++) { await put(a, -1); await put(b, 1); }
      const kvm = () => w.state.kvmState; await until('one on each side', () => kvm().edges.left === a.id && kvm().edges.right === b.id, 5000).catch((e) => { throw new Error(e.message + JSON.stringify([kvm().edges, w.state.layout.map.world])); });
      for (const [p, no, dx] of [[a, b, -40], [b, a, 40], [a, b, -40]]) {
        mouse('move', 640, 400); await sleep(100);
        const n = control(p).got.length, m = control(no).got.length;
        for (let k = 0; k < 60 && kvm().mode !== 'driving'; k++) { mouse('rel', dx, 0); await sleep(50); }
        await until('there: ' + JSON.stringify(kvm()).slice(0, 700), () => kvm().mode === 'driving' && kvm().partnerName === p.name, 5000);
        for (let k = 0; k < 3; k++) mouse('rel', dx / 4, 5);
        await until('the mouse there', () => control(p).got.length > n); is(control(no).got.length === m, 'the other one too');
        for (let k = 0; k < 120 && kvm().mode !== 'home'; k++) { mouse('rel', -dx, 0); await sleep(25); }
        await until('home', () => kvm().mode === 'home', 5000);
      }
    });
    await step('what’s copied on one is here, and on the other', async () => {
      control(a).copied('from Ann'); await until('here', () => cp.spawnSync('xclip', ['-selection', 'clipboard', '-o'], { env: { ...process.env, DISPLAY }, encoding: 'utf8', timeout: 2000 }).stdout === 'from Ann', 8000); await b.told('has it', (m) => m.t === 'clip' && m.text === 'from Ann', 8000);
    });
    await step('calls: the selected one’s; one that has a call keeps them until it’s over', async () => {
      const hub = () => w.state.hub, off = (p) => p.heard.filter((m) => m.t === 'hub.policy').pop();
      await select(a); await until('hers', () => hub().name === 'Ann' || hub().connected); await until('she’s asked for calls', () => off(a) && off(a).calls);
      await until('his are off', () => off(b) && !off(b).calls);
      a.send({ t: 'call.state', state: 'offhook', number: '+1555', name: 'Eve', dir: 'in' }); await until('a call', () => hub().call && hub().call.name === 'Eve');
      await select(b); await sleep(200); is(hub().call && hub().call.name === 'Eve' && off(a).calls, 'it went');
      b.send({ t: 'call.state', state: 'ringing', number: '+1', name: 'Max', dir: 'in' }); await sleep(200); is(hub().call.name === 'Eve', hub().call);
      await w.call('hub', { do: 'call', a: 'end' }); await a.told('ended', (m) => m.t === 'call.do' && m.a === 'end'); is(!b.heard.some((m) => m.t === 'call.do'), 'the other one too');
      a.send({ t: 'call.state', state: 'idle' });
      await until('they move on', () => !off(a).calls && off(b).calls && !hub().call);
    });
    await step('chats: each phone’s own, answered there', async () => {
      for (const p of [a, b]) { await p.told('wanted', (m) => m.t === 'chat.want' && m.on); p.send({ t: 'chat.conv', key: 'wa:1', app: 'com.whatsapp', appName: 'WhatsApp', name: 'With ' + p.name, id: 'n' + p.name, reply: true, items: [{ at: Date.now(), from: 'Eve', text: 'Lunch?', me: false }] }); }
      const list = () => { const v = w.state.chats; return Array.isArray(v) ? v : (v && (v.items || v.list || v.convs)) || []; };
      for (const p of [a, b]) {
        await select(p); const c = await until('its chat: ' + JSON.stringify(w.state.chats).slice(0, 500), () => list().length === 1 && list()[0].name === 'With ' + p.name && list()[0]);
        await w.call('notifReply', { chat: c.key, text: 'Yes ' + p.name }); await p.told('has the answer', (m) => m.t === 'notif.reply' && m.id === 'n' + p.name && m.text === 'Yes ' + p.name);
      }
    });
    await step('files dropped on a phone’s window go to that phone', async () => {
      const f = path.join(home, 'list.txt'); fs.writeFileSync(f, 'milk'); await select(b);
      sa.say('phoneview:drop', [f]); await a.told('offered', (m) => m.t === 'file.offer' && m.name === 'list.txt'); is(!b.heard.some((m) => m.t === 'file.offer'), 'the other one too');
    });
    await step('a pairing code is for the phone that’s shown, one at a time', async () => {
      await select(a); await w.call('adbQr', true); const t = await until('it', () => (w.state.adbQr || {}).text);
      await select(b); await w.call('adbQr', true); await until('another', () => (w.state.adbQr || {}).text && w.state.adbQr.text !== t); await w.call('adbQr', false); await until('gone', () => !w.state.adbQr);
    });
    await step('one is disconnected: the other keeps its screen, and the pages go to it', async () => {
      const vb = video(b); await select(a); await w.call('disconnectPhone');
      await until('gone: ' + JSON.stringify(ph().phones), () => !line(a).id && ph().activeId === b.id, 20000); await until('its window gone', () => sa.gone, 8000); is(!vb.over && !sb.gone && line(b).state === 'ready', 'the other one too');
      is(ph().info.model === 'Galaxy' && ph().nearby.filter((p) => p.connected).length === 1, ph());
    });
    await step('… and comes back', async () => {
      a.ws.close(); await a.connect(); await until('ready', () => line(a).state === 'ready' && control(a), 20000); is(line(b).state === 'ready' && !sb.gone, 'the other one went'); sa = await open(a);
    });
    await step('quitting with both screens open', async () => {
      const c = await w.quit(); is(c === 0, `it ended with ${c}: ${w.log.slice(-900)}`); await until('nothing left running', () => phone.sessions.every((s) => s.over || !s.kinds), 5000);
    });
  } catch (e) { bad++; console.log('FAIL ' + e.message); }
  if (bad) console.log(w.log.slice(-3500));
  clean(); process.exit(bad ? 1 : 0);
})();
