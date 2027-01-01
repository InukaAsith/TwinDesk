// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js and an Android phone on wireless debugging, both ends made up here (fakephone.js): it's set up, its screen, an
// app and its camera open in windows, clicks and keys go there, the pointer crosses onto it, what it copies comes; its screen without
// wireless debugging; apps put on it; it goes and comes back.
//   node native/engine/test/app-android.js [twindesk-engine]   Linux; needs Xvfb, xclip and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), https = require('https'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js'), { Phone, SERIAL } = require('./fakephone.js');
const ROOT = path.join(__dirname, '../../..'), exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdandroid-')), data = path.join(home, 'data'), ID = 'c'.repeat(32), TOKEN = 'cd'.repeat(32);
fs.mkdirSync(data);
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); if (bad > 2) throw new Error('that’s enough'); } };

(async () => {
  const now = Date.now(), phone = new Phone(home);
  await phone.up();
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Pixel', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  if (process.env.SEVERAL) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}'); // Multi-device
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 48270, udpPort: 48271 }, updates: { auto: false }, phone: { mirror: 'adb', soundVia: 'adb', adbHold: true, wallpaper: false } }));
  const x = cp.spawn('Xvfb', [':98', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  // A speaker, and a microphone in which somebody talks.
  const pulse = { PULSE_SERVER: `unix:${home}/pulse`, PULSE_RUNTIME_PATH: path.join(home, 'pulse-run') }, pa = [];
  const sound = (cmd, args, out) => { const c = cp.spawn(cmd, args, { stdio: ['ignore', out || 'ignore', 'ignore'], env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', ...pulse } }); pa.push(c); return c; };
  const tone = (hz, rate, secs, loud, bytes) => { const b = Buffer.alloc(rate * secs * bytes); for (let k = 0; k < rate * secs; k++) { const v = loud * Math.max(0, Math.sin(14.5 * k / rate + Math.sin(k / rate))) * [1, 2, 3].reduce((s, h) => s + Math.sin(2 * Math.PI * hz * h * k / rate) / h, 0); if (bytes === 2) b.writeInt16LE(Math.round(v * 32767), k * 2); else b.writeFloatLE(v, k * 4); } return b; };
  sound('pulseaudio', ['-n', '--daemonize=no', '--exit-idle-time=-1', '--use-pid-file=no', '--disable-shm=yes', '-L', `module-native-protocol-unix socket=${home}/pulse auth-anonymous=1`,
    '-L', 'module-null-sink sink_name=spk rate=48000', '-L', 'module-null-sink sink_name=room rate=48000', '-L', 'module-remap-source master=room.monitor source_name=mic']);
  await until('PulseAudio', () => cp.spawnSync('pactl', ['set-default-sink', 'spk'], { env: { ...process.env, ...pulse } }).status === 0 && cp.spawnSync('pactl', ['set-default-source', 'mic'], { env: { ...process.env, ...pulse } }).status === 0);
  const w = new Win(exe, phone.app, data, { ...pulse, TWINDESK_SHELL_QUIET: '1', DISPLAY: ':98', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', MACSHARE_HELPER_TEST_XTEST: '1', ...phone.env });
  const clean = () => { for (const c of pa) c.kill('SIGKILL'); if (w.code === null) w.p.kill('SIGKILL'); x.kill(); phone.stop(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 80000).unref();
  let ws, heard = [];
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn, ms) => until(`${what}: ${JSON.stringify(heard.slice(-5)).slice(0, 600)}`, () => heard.find(fn), ms);
  const connect = async () => {
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket('wss://127.0.0.1:48270'); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    heard = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); };
    send({ t: 'hello', v: 1, id: ID, name: 'Pixel', os: 'android', token: TOKEN });
    await told('welcomed', (m) => m.t === 'welcome');
    send({ t: 'phone.info', model: 'Pixel 9', maker: 'Google', sdk: 35, battery: 80, display: { w: 1080, h: 2400, dpi: 420 }, caps: ['mirror'] });
    send({ t: 'adb.state', devOptions: true, wifi: true, canEnable: true, address: '', port: 0 });
  };
  const bridge = () => w.state.phone.bridge, view = (kind) => [...w.small.values()].find((s) => new RegExp(`phoneview\\.html\\?kind=${kind}&`).test(s.url));
  const shown = (s, c, fn = () => true) => until(`${c} in its window: ${w.log.slice(-900)}`, () => s.said.filter((m) => m.c === 'phoneview:' + c).map((m) => m.a[0]).find(fn));
  const state = (s, m = {}) => w.event({ e: 'state', id: s.id, bounds: { x: 0, y: 0, width: 400, height: 760 }, inset: { x: 0, y: 28, width: 0, height: 28 }, focused: true, max: false, min: false, full: false, ...m });
  try {
    await w.up(); await connect();
    await step('it’s connected through wireless debugging', async () => {
      await told('asked for its apps', (m) => m.t === 'phone.apps.list');
      await until(`ready: ${JSON.stringify(bridge())} ${phone.ran.join('\n')}`, () => bridge().state === 'ready', 15000);
      if (!phone.control() || !phone.ran.some((l) => /pm grant com\.twindesk\.android/.test(l))) throw new Error('not set up');
      if (w.state.phone.info.model !== 'Pixel 9' || w.state.phone.info.battery !== 80) throw new Error(JSON.stringify(w.state.phone.info));
      if (!fs.readFileSync(path.join(data, 'phone-adb-known.json'), 'utf8').includes(ID)) throw new Error('not remembered');
    });
    let s, win;
    await step('its screen, in a window', async () => {
      await w.call('phoneScreen');
      win = await until('a window', () => view('screen')); state(win);
      const size = await shown(win, 'size'); if (size.width !== 270 || size.height !== 600) throw new Error(JSON.stringify(size));
      if ((await shown(win, 'video', (v) => v.config)).data.$b !== phone.video.config.toString('base64')) throw new Error('another picture');
      await shown(win, 'video', (v) => v.key); await shown(win, 'status', (v) => v.ready);
      await until('listed', () => bridge().windows.some((v) => v.kind === 'screen'));
      s = phone.find((v) => v.kinds.includes('video'));
    });
    await step('a click and a key in it go to the phone', async () => {
      const n = s.got.length;
      win.say('phoneview:in', { t: 'touch', action: 0, pointer: -1, x: 100, y: 200, buttons: 1, actionButton: 1 }); win.say('phoneview:in', { t: 'touch', action: 1, pointer: -1, x: 100, y: 200, buttons: 0, actionButton: 1 });
      await until('two touches', () => s.got.length >= n + 64);
      const b = s.got.subarray(n); if (b[0] !== 2 || b.readInt32BE(10) !== 100 || b.readInt32BE(14) !== 200) throw new Error(b.toString('hex').slice(0, 130));
      const k = s.got.length; win.say('phoneview:in', { t: 'key', code: 'KeyA', down: true, key: 'a' }); win.say('phoneview:in', { t: 'key', code: 'KeyA', down: false, key: 'a' });
      await until('a key', () => s.got.length > k);
    });
    await step('a picture of it is saved', async () => {
      const png = Buffer.alloc(200); Buffer.from('89504e470d0a1a0a0000000d49484452000000020000000208060000', 'hex').copy(png);
      win.say('phoneview:in', { t: 'shot', save: true, png: { $b: png.toString('base64') } });
      await until('the file', () => fs.existsSync(path.join(data, 'TwinDesk')) && fs.readdirSync(path.join(data, 'TwinDesk')).some((f) => /^Phone .*\.png$/.test(f)));
      win.say('phoneview:in', { t: 'rec', begin: true, id: 'r', ext: 'webm' }); win.say('phoneview:in', { t: 'rec', id: 'r', part: { $b: 'AAAA' } }); win.say('phoneview:in', { t: 'rec', id: 'r', end: true });
      await until('the film', () => fs.readdirSync(path.join(data, 'TwinDesk')).some((f) => /\.webm$/.test(f) && fs.statSync(path.join(data, 'TwinDesk', f)).size === 3));
    });
    await step('its strip of files: a photo of it dragged out', async () => {
      const real = w._on.bind(w), b = crypto.randomBytes(90000), ok = { perm: 'ok' }, tray = (m) => win.say('phoneview:in', { t: 'tray', ...m });
      w._on = (m) => { if (m.op === 'win.drag') w.dragged = m; real(m); };
      const said = (fn) => until('said in the strip: ' + JSON.stringify(win.said.filter((m) => m.c === 'phoneview:tray').slice(-3)).slice(0, 500), () => win.said.filter((m) => m.c === 'phoneview:tray').map((m) => m.a[0]).reverse().find(fn));
      tray({ a: 'open' });
      await said((m) => m.sections && m.sections.find((s) => s.id === 'photos').state === 'off'); // Photos is off here
      tray({ a: 'on', what: 'media' });
      await told('the policy', (m) => m.t === 'hub.policy' && m.media);
      send({ t: 'hub.state', calls: ok, messages: ok, media: { ...ok, backup: true }, files: { ...ok, one: true } });
      const q = await told('its photos', (m) => m.t === 'media.list' && m.kind === 'all');
      send({ t: 'media.list', before: q.before, items: [{ id: 'i9', name: 'dog.jpg', size: b.length, video: false }] });
      const key = (await said((m) => m.sections && m.sections.find((s) => s.id === 'photos' && s.items.length))).sections.find((s) => s.id === 'photos').items[0].key;
      tray({ a: 'drag', key });
      const r = await told('asked for it', (m) => m.t === 'media.backup' && m.id === 'i9');
      send({ t: 'file.offer', id: 'tr', name: 'dog.jpg', size: b.length, index: 0, count: 1, drop: 'backup', batch: r.batch, rel: 'dog.jpg', bytes: b.length });
      await told('taken', (m) => m.t === 'file.accept' && m.id === 'tr');
      for (let k = 0, n = 0; k < b.length; k += 65536) send({ t: 'file.chunk', id: 'tr', seq: n++, data: b.subarray(k, k + 65536).toString('base64') });
      send({ t: 'file.end', id: 'tr', sha256: crypto.createHash('sha256').update(b).digest('hex') });
      const d = await until('the drag', () => w.dragged);
      if (d.id !== win.id || !/TwinDesk Tray.*dog\.jpg$/.test(d.files[0]) || !fs.readFileSync(d.files[0]).equals(b)) throw new Error(JSON.stringify(d).slice(0, 300));
      const n = heard.length; win.say('phoneview:drop', d.files); await sleep(300); // let go of over its own window
      if (heard.slice(n).some((m) => m.t === 'file.offer')) throw new Error('it was sent back');
      w._on = real;
    });
    await step('closed, its session ends', async () => {
      w.event({ e: 'close', id: win.id }); await until('gone', () => win.gone && s.over && !bridge().windows.length);
    });
    await step('an app, in a window with a display of its own', async () => {
      send({ t: 'phone.apps', apps: [{ id: 'com.zed', name: 'Zed' }, { id: 'com.chat', name: 'Chat' }, { id: 'bad id', name: 'x' }] });
      await until('its apps', () => w.state.phone.apps === 2);
      const a = await w.call('phoneAssets'); if (a.apps[0].name !== 'Chat') throw new Error(JSON.stringify(a));
      await w.call('phoneOpenApp', { id: 'com.chat', name: 'Chat' });
      const v = await until('a window', () => view('app')), t = await until('its session', () => phone.find((q) => /new_display=/.test(q.line)));
      await until('it started', () => t.got.includes('com.chat') || phone.ran.some((l) => /com\.chat/.test(l)), 15000);
      await w.call('phoneCloseView', bridge().windows[0].id); await until('gone', () => v.gone && t.over);
    });
    await step('the Phone apps page: a cloned app, its details, and managing it', async () => {
      const ask = (o) => w.call('phoneApps', o), is = (x, why) => { if (!x) throw new Error(why); };
      phone.answers.push([/pm list users/, { out: 'Users:\n\tUserInfo{0:Owner:4c13} running\n\tUserInfo{999:XSpace:800010} running\n' }], [/query-activities --brief --user 999/, { out: '1 activities found:\n  com.chat/.Main\n  com.other.app/.Main\n' }], [/pm list packages -3 --user 999/, { out: 'package:com.chat\n' }],
        [/dumpsys package com\.chat/, { out: 'Packages:\n  Package [com.chat] (a):\n    versionName=2.1\n    flags=[ HAS_CODE ]\n    User 0: installed=true stopped=false enabled=0\n' }], [/dumpsys diskstats/, { out: 'Package Names: ["com.chat"]\nApp Sizes: [10]\nApp Data Sizes: [4]\nCache Sizes: [1]\n' }],
        [/resolve-activity --brief --user 0 -a android.intent.action.MAIN -c android.intent.category.HOME/, { out: 'com.home/.Home\n' }], [/default_input_method/, { out: 'com.keys/.Ime\n' }], [/sms_default_application/, { out: 'com.sms.app\n' }], [/dialer_default_application/, { out: 'com.dial.app\n' }], [/am force-stop/, { out: '' }]);
      const u = await ask({ a: 'users' }); is(u.ok && u.users[0].kind === 'clone' && u.apps.length === 1 && u.apps[0].id === 'com.chat@999' && u.apps[0].name === 'Chat', JSON.stringify(u));
      const i = await ask({ a: 'info', id: 'com.chat' }); is(i.ok && i.version === '2.1' && i.state === 'on' && i.size.app === 10 && i.size.data === 5 && !i.manage, JSON.stringify(i));
      is((await ask({ a: 'stop', id: 'com.chat' })).needsSwitch, 'it ran without the switch');
      is((await ask({ a: 'manage', on: true })).on, 'the switch'); is((await ask({ a: 'info', id: 'com.chat' })).manage, 'the switch wasn’t kept');
      is((await ask({ a: 'stop', id: 'com.keys' })).error === 'The phone needs this one', 'its keyboard was stopped');
      const s = await ask({ a: 'stop', id: 'com.chat' }); is(s.ok && phone.ran.some((l) => /am force-stop --user 0 com\.chat/.test(l)), JSON.stringify(s));
      is(!(await ask({ a: 'pin', id: 'com.chat' })).ok, 'Linux has no pins');
    });
    await step('a notification of its opens the app', async () => {
      await w.call('setNotifs', { receive: true }); send({ t: 'notif', id: 'n1', app: 'com.chat', appName: 'Chat', title: 'Eve', text: 'Hi' });
      const n = await until('it here', () => w.notes[0]); w.event({ e: 'note', id: n.id, what: 'click' });
      await told('its screen on', (m) => m.t === 'phone.wake'); send({ t: 'phone.awake', unlocked: true });
      const v = await until('the app', () => view('app')); w.event({ e: 'close', id: v.id }); await until('gone', () => v.gone);
    });
    await step('its camera: its window only hides', async () => {
      await w.call('setCamera', { on: true }); await w.call('phoneCamera', true, { facing: 'back' });
      const v = await until('a window', () => view('camera')); await until('its session', () => phone.find((q) => /video_source=camera/.test(q.line)));
      w.event({ e: 'close', id: v.id }); await sleep(200); if (v.gone) throw new Error('it closed');
      await w.call('phoneCamera', false); await until('gone', () => v.gone);
    });
    await step('what it copies comes here', async () => {
      await w.call('setClipboard', { enabled: true });
      phone.control().copied('from the phone'); await until('it', () => /from the phone/.test(cp.spawnSync('xclip', ['-selection', 'clipboard', '-o'], { encoding: 'utf8', timeout: 1500, env: { ...process.env, DISPLAY: ':98' } }).stdout), 8000);
    });
    await step('the pointer on it, and home', async () => {
      const c = phone.control(), n = c.got.length;
      await w.call('setKvm', { mouse: true, linked: true, driveOther: true });
      const by = (px) => cp.spawnSync('xdotool', ['mousemove_relative', '--', String(px), '0'], { env: { ...process.env, DISPLAY: ':98' } });
      if (by(1).error) return 'no xdotool here: not tried';
      const left = () => ((w.state.kvmState || {}).edges || {}).left === ID; // with several, where it is goes by the two ids, and this computer's is random
      const over = () => { for (let k = 0; k < 12; k++) by(left() ? -150 : 150); };
      await until(`it driven: ${JSON.stringify(w.state.kvm).slice(0, 500)}`, async () => { over(); await sleep(150); return bridge().driving; }, 8000);
      await until('the mouse there', () => c.got.length > n);
    });
    await step('without wireless debugging: the phone sends its screen itself', async () => {
      await w.call('setPhone', { mirror: 'native' }); await w.call('phoneScreen');
      const v = await until('a window', () => view('screen')), m = await told('asked', (q) => q.t === 'phone.mirror.want' && q.on);
      const post = (key) => { const r = https.request({ host: '127.0.0.1', port: 48270, path: '/twindesk/mirror', method: 'POST', headers: { 'x-twindesk-mirror': key, 'content-type': 'application/octet-stream' } }); r.on('error', () => {}); r.flushHeaders(); return r; };
      if (await new Promise((ok) => { const r = post('0'.repeat(32)); r.on('response', (a) => { ok(a.statusCode); r.destroy(); }); r.on('error', () => ok(0)); }) !== 403) throw new Error('anyone may');
      send({ t: 'phone.mirror.state', on: true, w: 540, h: 1200, sw: 1080, sh: 2400 });
      const r = post(m.key), f = (flags, d) => { const h = Buffer.alloc(12); h.writeBigUInt64BE(flags, 0); h.writeUInt32BE(d.length, 8); r.write(Buffer.concat([h, d])); };
      { const h = Buffer.alloc(12); h.writeUInt32BE(0x80000000, 0); h.writeUInt32BE(540, 4); h.writeUInt32BE(1200, 8); r.write(h); }
      f(1n << 62n, phone.video.config); f(1n << 61n, Buffer.from([0, 0, 0, 1, 0x65, 9]));
      await shown(v, 'size', (q) => q.width === 540); await shown(v, 'video', (q) => q.key);
      w.event({ e: 'close', id: v.id }); await told('ended', (q) => q.t === 'phone.mirror.want' && !q.on); r.destroy(); await w.call('setPhone', { mirror: 'adb' });
    });
    await step('apps put on it', async () => {
      const good = path.join(home, 'Good.apk'), no = path.join(home, 'Old.apk'); fs.writeFileSync(good, 'x'); fs.writeFileSync(no, 'x');
      phone.answers.push([/install -r .*Good\.apk/, { out: 'Success\n' }], [/install -r .*Old\.apk/, { code: 1, out: 'Failure [INSTALL_FAILED_VERSION_DOWNGRADE]\n' }]);
      w.answers.dialog = [good, no]; await w.call('phoneInstallApps');
      await until('both tried', () => bridge().appInstall && bridge().appInstall.state === 'failed' && bridge().appInstall.done === 2);
    });
    await step('its cameras; a QR code to pair with', async () => {
      phone.answers.push([/list_cameras/, { out: '    --camera-id=0    (back, 4032x3024, fps=[15, 30])\n        - 1920x1080\n' }]);
      const l = await w.call('phoneListCameras'); if (l.length !== 1 || l[0].facing !== 'back') throw new Error(JSON.stringify(l));
      await w.call('adbQr', true); await until('it', () => /^WIFI:T:ADB;S:twindesk-/.test((w.state.adbQr || {}).text)); await w.call('adbQr', false); await until('gone', () => !w.state.adbQr);
    });
    await step('a call’s sound here, through the connection, and back to the phone', async () => {
      send({ t: 'hub.state', calls: { perm: 'ok' }, messages: { perm: 'ok' }, media: { perm: 'ok' }, files: { perm: 'ok' } }); await until('its calls', () => w.state.hub.supported);
      await w.call('hub', { do: 'set', what: 'calls', on: true }); await w.call('hub', { do: 'opt', callVia: 'link' }); send({ t: 'call.state', state: 'offhook', number: '+1555', name: 'Eve', dir: 'in' }); await until('a call', () => w.state.hub.call);
      await w.call('hub', { do: 'audio', a: 'here' });
      const c = await until('the helper', () => phone.calls.find((q) => q.up)).catch((e) => { throw new Error(e.message + JSON.stringify(w.state.hub.link)); }); await until('it on', () => w.state.hub.link && w.state.hub.link.state === 'on').catch((e) => { throw new Error(e.message + JSON.stringify(w.state.hub)); });
      fs.writeFileSync(path.join(home, 'talk'), tone(300, 48000, 12, 0.2, 4)); sound('pacat', ['--raw', '--format=float32le', '--rate=48000', '--channels=1', '-d', 'room', path.join(home, 'talk')]);
      await until('our microphone', () => c.got.length, 8000); // PulseAudio's made-up devices give nothing for their first two seconds, to anybody
      const heard = [], rec = sound('parec', ['--raw', '--format=float32le', '--rate=48000', '--channels=1', '--latency-msec=20', '-d', 'spk.monitor'], 'pipe'), voice = tone(440, 16000, 3, 0.3, 2); rec.stdout.on('data', (d) => heard.push(d));
      for (let k = 0; k < voice.length; k += 640) { c.sock.write(voice.subarray(k, k + 640)); await sleep(18); }
      const loud = (b, n, at) => { let s = 0; for (let k = 0; k < n; k++) s += at(k) ** 2; return Math.sqrt(s / Math.max(1, n)); }, h = Buffer.concat(heard), g = c.got.subarray(Math.max(0, c.got.length - 48000) & ~1);
      const here = loud(h, h.length >> 2, (k) => h.readFloatLE(k * 4)), there = loud(g, g.length >> 1, (k) => g.readInt16LE(k * 2) / 32768);
      if (!(here > 0.03 && there > 0.02 && c.got.length > 50000)) throw new Error(`theirs is ${here.toFixed(3)} here, ours ${there.toFixed(3)} there, ${c.got.length} bytes`);
      await w.call('hub', { do: 'chat', a: 'find' }); await until('who’s in a chat: ' + JSON.stringify(w.state.hub.link), () => ((w.state.hub.link.chats || {}).items || []).some((q) => q.name === 'Chat now'));
      send({ t: 'call.state', state: 'idle' }); await until('all over', () => c.over);
      return `theirs ${here.toFixed(3)}, ours ${there.toFixed(3)}`;
    });
    await step('its connection breaks: it’s made again', async () => {
      const c = phone.control(); c.end(); await until('another', () => phone.control() && phone.control() !== c && bridge().state === 'ready', 15000);
    });
    await step('it goes, and comes back', async () => {
      const c = phone.control(); ws.close(); await until('ended', () => c.over && !w.state.phone.connected, 40000);
      await connect(); await until('ready again', () => bridge().state === 'ready', 15000);
    });
    await step('quitting with its screen open', async () => {
      await w.call('phoneScreen'); await until('a window', () => view('screen')); await until('its session', () => phone.find((v) => v.kinds.includes('video')));
      const code = await w.quit(); if (code !== 0) throw new Error(`it ended with ${code}: ${w.log.slice(-900)}`);
      await until('nothing left running', () => phone.sessions.every((v) => v.over || !v.kinds), 5000);
    });
  } catch (e) { bad++; console.log('FAIL ' + e.message); }
  if (bad) console.log(w.log.slice(-2500));
  clean(); process.exit(bad ? 1 : 0);
})();
