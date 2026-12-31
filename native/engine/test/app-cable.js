// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js, Multi-device on, and phones on its USB cables, made up here: an Android phone is asked onto its cable and its
// session goes through it, the relay for its picture is there; an iPhone's app reaches the session's port through usbmuxd and is linked to
// its cable; another computer shows both screens and touches them, and one that's connected to it shows here.
//   node native/engine/test/app-cable.js [twindesk-engine]   Linux; needs Xvfb and the helper built; the iPhone: /var/run/usbmuxd, as root
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), https = require('https'), net = require('net'), os = require('os'), path = require('path'), tls = require('tls');
const { Win, until, sleep } = require('./app-window.js'), { Phone } = require('./fakephone.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdcable-')), data = path.join(home, 'data'), DISPLAY = ':121', PORT = 48290, UDID = '00008140001122334455667788', MUX = '/var/run/usbmuxd';
const mine = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal); // "over Wi-Fi"
fs.mkdirSync(data);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${(e.stack || e.message || e).slice(0, 1800)}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };

class Other { // a device with TwinDesk
  constructor(name, id, kind) { Object.assign(this, { name, id, kind, token: id.slice(0, 2).repeat(32), heard: [] }); }
  get kept() { return { id: this.id, name: this.name, os: this.kind, tokenHash: crypto.createHash('sha256').update(this.token).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }; }
  send(m) { this.ws.send(JSON.stringify(m)); }
  told(what, fn, ms) { return until(`${this.name} ${what}: ${JSON.stringify(this.heard.slice(-5)).slice(0, 800)}`, () => this.heard.find(fn), ms); }
  async connect(host = '127.0.0.1', port = PORT) {
    this.heard = [];
    this.ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket(`wss://${host}:${port}`); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    this.ws.onmessage = (e) => { const m = JSON.parse(e.data); this.heard.push(m); if (m.t === 'ping') this.send({ t: 'pong', ts: m.ts }); };
    this.send({ t: 'hello', v: 1, id: this.id, name: this.name, os: this.kind, token: this.token, fx: 1, ...(this.kind === 'win' ? { mesh: 1 } : {}) });
    this.welcome = await this.told('welcomed', (m) => m.t === 'welcome');
  }
}
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const packets = (b, l = []) => { // scrcpy's: a size, or a picture
  for (let at = 0; at + 12 <= b.length;) {
    if (b[at] === 0x80 && !(b.readUInt32BE(at) & 0x7fffffff)) { l.push({ w: b.readUInt32BE(at + 4), h: b.readUInt32BE(at + 8) }); at += 12; continue; }
    const n = b.readUInt32BE(at + 8); if (at + 12 + n > b.length) break;
    l.push({ config: !!(b[at] & 0x40), key: !!(b[at] & 0x20), data: b.subarray(at + 12, at + 12 + n) }); at += 12 + n;
  }
  return l;
};

// usbmuxd with one iPhone on it, whose app is `serve(line, socket)`: a connection to its port, after its first line.
function usbmuxd(serve) {
  const plist = (o) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${Object.entries(o).map(([k, v]) => `<key>${k}</key>${typeof v === 'object' ? plist(v).replace(/^.*?<dict>/s, '<dict>').replace('</plist>', '') : typeof v === 'number' ? `<integer>${v}</integer>` : `<string>${v}</string>`}`).join('')}</dict></plist>`;
  const all = new Set(), srv = net.createServer((c) => {
    all.add(c); c.on('close', () => all.delete(c)); c.on('error', () => {});
    const say = (o) => { const b = Buffer.from(plist(o)), h = Buffer.alloc(16); [16 + b.length, 1, 8, 1].forEach((v, i) => h.writeUInt32LE(v, 4 * i)); c.write(Buffer.concat([h, b])); };
    let b = Buffer.alloc(0), raw = false;
    const on = (d) => {
      b = Buffer.concat([b, d]);
      if (raw) { const n = b.indexOf(10); if (n < 0) return; c.off('data', on); const rest = b.subarray(n + 1); if (rest.length) c.unshift(rest); return serve(b.subarray(0, n).toString(), c); }
      if (b.length < 4 || b.length < b.readUInt32LE(0)) return;
      const m = b.subarray(16, b.readUInt32LE(0)).toString(); b = b.subarray(b.readUInt32LE(0));
      if (/<string>Listen</.test(m)) { say({ MessageType: 'Result', Number: 0 }); say({ MessageType: 'Attached', DeviceID: 5, Properties: { ConnectionType: 'USB', DeviceID: 5, SerialNumber: UDID } }); }
      else if (/<string>Connect</.test(m)) { say({ MessageType: 'Result', Number: 0 }); raw = true; }
    };
    c.on('data', on);
  });
  srv.stop = () => { srv.close(); for (const c of all) c.destroy(); };
  return new Promise((ok) => srv.once('error', () => ok(null)).listen(MUX, () => ok(srv)));
}

(async () => {
  const a = new Other('Ann', 'a1'.repeat(16), 'android'), i = new Other('iPad', 'e5'.repeat(16), 'ios'), pc = new Other('Office', 'c3'.repeat(16), 'win');
  const phone = new Phone(home, null, ['USB1']);
  await phone.up();
  let nonce = '';
  phone.answers.push([/pm path/, { out: 'package:/data/app/x.apk\n' }], [/service\.adb\.tcp\.port/, { out: '5555\n' }], [/reverse --list/, { out: '' }],
    [/am broadcast/, (l) => { nonce = /--es nonce (\w+)/.exec(l)[1]; return { out: 'Broadcasting…\nBroadcast completed: result=0\n' }; }]);
  // ios-control: one iPhone on iOS 27, its screen two pictures, what it's told in a file.
  const ctl = path.join(home, 'tree/ios-control/bin', process.arch === 'arm64' ? 'arm64' : 'x64'), told = path.join(home, 'ios-told');
  fs.mkdirSync(ctl, { recursive: true }); fs.writeFileSync(told, '');
  fs.writeFileSync(path.join(ctl, 'twindesk-ios-control'), `#!${process.execPath}
const u = (...l) => { const b = Buffer.alloc(4 * l.length); l.forEach((v, i) => b.writeUInt32BE(v >>> 0, 4 * i)); return b; }, a = process.argv[2], l = JSON.stringify([{ id: '${UDID}', name: 'My iPad', model: 'iPad', version: '27.0' }]) + '\\n';
if (a === 'list') return process.stdout.write(l);
process.stdin.on('end', () => process.exit(0)).on('data', (d) => a !== 'watch' && require('fs').appendFileSync(${JSON.stringify(told)}, d));
if (a === 'watch') return process.stdout.write(l);
process.stderr.write('{"event":"started"}\\n'); process.stdout.write(Buffer.concat([u(0x80000000, 1170, 2532), u(0x40000000, 0, 3), Buffer.from('cfg')])); let n = 0;
setInterval(() => process.stdout.write(Buffer.concat([u(0x20000000, ++n, 4), Buffer.from('pic!')])), 50);
`, { mode: 0o755 });
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([a.kept, i.kept, pc.kept]));
  fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: PORT, udpPort: PORT + 1 }, updates: { auto: false }, phone: { mirror: 'adb', adbHold: true } }));
  const opens = [], link = []; // what the app on the iPad does with each connection
  const mux = fs.existsSync(MUX) ? null : await usbmuxd((line, c) => (/^TDUSB1 /.test(line) ? opens.push(c) : (link.push(line), c.write(`LINKED ${i.id} iPad\n`))));
  const x = cp.spawn('Xvfb', [DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const w = new Win(exe, phone.app, data, { TWINDESK_SHELL_QUIET: '1', DISPLAY, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/none', ...phone.env, TWINDESK_ADB_SERIAL: '' });
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); phone.stop(); if (mux) mux.stop(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-3500)); clean(); process.exit(2); }, 90000).unref();
  const tile = (p) => w.state.phone.nearby.find((t) => t.id === p.id) || {};
  const log = () => w.log.split('\n').filter((l) => /wired|relay|ios|iosusb/.test(l)).slice(-12).join('\n');
  const fetched = []; // a screen on its way to the other computer
  const watch = (id) => { // … which asks for it there
    const key = crypto.randomBytes(16).toString('hex'), o = { key, b: Buffer.alloc(0) };
    pc.send({ t: 'ios.screen.want', on: true, id, key, pull: true });
    const get = (n) => { const r = https.request({ host: '127.0.0.1', port: PORT, path: '/twindesk/iosscreen', headers: { 'x-twindesk-mirror': key }, agent: false }, (s) => { o.status = s.statusCode; if (s.statusCode !== 200) return n && setTimeout(get, 200, n - 1); s.on('data', (d) => { o.b = Buffer.concat([o.b, d]); }).on('error', () => {}); s.on('close', () => { o.over = true; }); }); r.on('error', () => {}); r.end(); o.req = r; };
    get(10); fetched.push(o);
    return o;
  };
  try {
    await w.up();
    await step('a phone on Wi-Fi with its cable in is asked onto it, the relay there for it', async () => {
      if (!mine) return 'no network here: not tried';
      await a.connect(mine.address); is(!tile(a).usb, tile(a));
      await until('asked: ' + phone.ran.slice(-8).join('\n') + log(), () => nonce, 15000);
      for (const p of [PORT, 47802]) is(phone.ran.some((l) => new RegExp(`^-s USB1 reverse tcp:${p} tcp:${p}$`).test(l)), phone.ran);
      await new Promise((ok, no) => { const s = net.connect(47802, '127.0.0.1', () => { s.destroy(); ok(); }); s.on('error', no); });
    });
    await step('through it, it’s “USB”, and wireless debugging isn’t needed', async () => {
      if (a.ws) a.ws.close();
      await a.connect(); a.send({ t: 'phone.wired', nonce });
      a.send({ t: 'phone.info', model: 'Pixel 9', maker: 'Google', sdk: 35, battery: 80, display: { w: 1080, h: 2400, dpi: 420 }, caps: [] });
      a.send({ t: 'adb.state', devOptions: true, wifi: false, canEnable: true, address: '', port: 0 });
      await until(`its tile: ${JSON.stringify(w.state.phone.nearby)} ${log()}`, () => tile(a).connected && tile(a).usb);
      await until(`ready: ${JSON.stringify(w.state.phone.bridge)} ${log()}`, () => w.state.phone.bridge.state === 'ready' && w.state.phone.bridge.serial === 'USB1', 15000);
    });
    await step('another computer hears of its screen, sees it and touches it', async () => {
      await pc.connect();
      await pc.told('hears', (m) => m.t === 'phone.screens' && m.phones.some((p) => p.id === a.id && p.name === 'Ann'));
      const o = watch(a.id), l = await until(`a picture: ${o.status} ${log()}`, () => { const l = packets(o.b); return l.some((p) => p.key) && l; });
      is(l[0].w === 270 && l[0].h === 600 && l.some((p) => p.config && p.data.equals(phone.video.config)), l);
      await pc.told('is told it’s on', (m) => m.t === 'ios.screen.state' && m.key === o.key && m.on);
      const s = phone.find((v) => v.kinds.includes('video')), n = s.got.length;
      is(!s.kinds.includes('audio'), s.line);
      for (const act of [0, 1]) pc.send({ t: 'ios.input', key: o.key, op: 'touch', a: act, x: 0.5, y: 0.25 });
      await until('a touch', () => s.got.length >= n + 64); const b = s.got.subarray(n); is(b[0] === 2 && b.readInt32BE(10) === 135 && b.readInt32BE(14) === 150, b.toString('hex').slice(0, 80));
      pc.send({ t: 'ios.screen.want', on: false, key: o.key }); await until('over', () => o.over);
    });
    await step('nobody gets one without its key', async () => {
      const code = await new Promise((ok) => https.get({ host: '127.0.0.1', port: PORT, path: '/twindesk/iosscreen', headers: { 'x-twindesk-mirror': '0'.repeat(32) }, agent: false }, (r) => { r.resume(); ok(r.statusCode); }));
      is(code === 403, code);
    });
    await step('a phone connected to the other computer: its screen here, from there', async () => {
      pc.send({ t: 'phone.screens', phones: [{ id: 'f6'.repeat(16), name: 'Bob', os: 'android' }] });
      await until('listed', () => (w.state.iosScreens || []).some((p) => p.id === 'f6'.repeat(16) && p.name === 'Bob' && p.os === 'android'));
      await w.call('iosScreen', 'f6'.repeat(16));
      const m = await pc.told('is asked', (m) => m.t === 'ios.screen.want' && m.on && m.id === 'f6'.repeat(16)); is(!m.pull, m);
      const r = https.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/twindesk/mirror', headers: { 'x-twindesk-mirror': m.key, 'content-type': 'application/octet-stream' }, agent: false }, (s) => s.resume()); r.on('error', () => {});
      pc.send({ t: 'ios.screen.state', key: m.key, on: true });
      const pic = (flags, d) => r.write(Buffer.concat([u32(flags), u32(1), u32(d.length), d]));
      r.write(Buffer.concat([u32(0x80000000), u32(270), u32(600)])); pic(0x40000000, phone.video.config); pic(0x20000000, phone.video.frames[0].data);
      const v = await until('a window', () => [...w.small.values()].find((s) => /phoneview\.html\?kind=screen&/.test(s.url)));
      w.event({ e: 'state', id: v.id, bounds: { x: 0, y: 0, width: 400, height: 760 }, inset: { x: 0, y: 28, width: 0, height: 28 }, focused: true, max: false, min: false, full: false, visible: true });
      await until(`its picture: ${v.said.map((s) => s.c)} ${log()}`, () => v.said.some((s) => s.c === 'phoneview:video' && s.a[0].key));
      v.say('phoneview:in', { t: 'touch', action: 0, pointer: -1, x: 135, y: 300, w: 270, h: 600, buttons: 1, actionButton: 1 });
      const t = await pc.told('gets the touch', (m) => m.t === 'ios.input' && m.op === 'touch' && m.a === 0); is(t.key.length === 32, t);
      w.event({ e: 'close', id: v.id }); await pc.told('is told it’s over', (q) => q.t === 'ios.screen.want' && q.on === false && q.key === m.key); await until('gone', () => v.gone); r.destroy();
    });
    if (mux) {
      await step('an iPad’s app comes through its cable, and is linked to it', async () => {
        const c = await until('a connection waits at its app ' + log(), () => opens.shift()); c.write('OPEN 47800\n');
        const near = net.createServer((s) => { s.pipe(c); c.pipe(s); s.on('error', () => {}); c.on('error', () => {}); }); // the app's own end
        await new Promise((ok) => near.listen(0, '127.0.0.1', ok));
        await i.connect('127.0.0.1', near.address().port); near.close();
        await until('linked: ' + log(), () => link.length && (w.state.iosScreens || []).some((p) => p.id === i.id));
        await until('its tile', () => tile(i).connected && tile(i).usb);
        await pc.told('hears of the cable', (m) => m.t === 'ios.cable' && m.phones.some((p) => p.phone === i.id && p.control));
        is(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).iosLinks[UDID].phone === i.id, 'not kept');
      });
      await step('its screen on the other computer, touched from there', async () => {
        const o = watch(i.id), l = await until(`a picture: ${o.status} ${log()}`, () => { const l = packets(o.b); return l.some((p) => p.key) && l; });
        is(l[0].w === 1170 && l.some((p) => p.config && String(p.data) === 'cfg'), l);
        pc.send({ t: 'ios.input', key: o.key, op: 'touch', a: 0, x: 0.5, y: 0.25 }); await until('the touch', () => /"touch".*"down"/.test(fs.readFileSync(told, 'utf8')));
        pc.send({ t: 'ios.screen.want', on: false, key: o.key }); await until('over', () => o.over);
      });
      await step('… and in a window here', async () => {
        await w.call('iosScreen', i.id);
        const v = await until('a window', () => [...w.small.values()].find((s) => /phoneview\.html\?kind=screen&/.test(s.url)));
        await until('its size: ' + log(), () => v.said.some((s) => s.c === 'phoneview:size' && s.a[0].width === 1170));
        w.event({ e: 'close', id: v.id }); await until('gone', () => v.gone);
      });
    } else console.log('ok   an iPhone on a cable, no /var/run/usbmuxd to be here: not tried');
    await step('unplugged, the phone is nobody’s cable any more', async () => {
      phone.serials = []; a.ws.close(); await until('its tile gone: ' + JSON.stringify(w.state.phone.nearby) + log(), () => !tile(a).usb, 20000);
    });
    await step('quitting', async () => { const c = await w.quit(); is(c === 0, `it ended with ${c}: ${w.log.slice(-900)}`); });
  } catch (e) { bad++; console.log('FAIL ' + e.stack + '\n' + w.log.slice(-3000)); }
  clean(); process.exit(bad ? 1 : 0);
})();
