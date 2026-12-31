// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js and what an Android phone gives and takes beside its pages (AppPhone's parts, the Mount page): this computer's folder read
// by the phone, the phone's folder and its storage as drives here, Internet over USB, the phone's internet here, both backups, a photo dragged out.
// The phone, adb, gio and gsettings are made up.   node native/engine/test/app-drive.js [twindesk-engine] [several]
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), http = require('http'), https = require('https'), net = require('net'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js'), { Phone } = require('./fakephone.js');
const args = process.argv.slice(2), several = args.includes('several'), ROOT = path.join(__dirname, '../../..');
const exe = args.find((a) => a !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tddrive-')), data = path.join(home, 'data'), run = path.join(home, 'run'), mine = path.join(home, 'Shared'), pics = path.join(home, 'Pictures'), docs = path.join(home, 'Documents');
const DISPLAY = several ? ':124' : ':123', PORT = several ? 48340 : 48330, ID = 'a7'.repeat(16), TOKEN = 'a7'.repeat(32), PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkM9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const lan = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal);
for (const d of [data, path.join(run, 'gvfs'), mine, pics, docs]) fs.mkdirSync(d, { recursive: true });
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${(e.stack || e.message || e).slice(0, 1500)}`); } };
const is = (ok, what) => { if (!ok) throw new Error(typeof what === 'string' ? what : JSON.stringify(what)); };
const get = (url, o = {}) => new Promise((ok, no) => { const r = (url.startsWith('https') ? https : http).request(url, { agent: false, ...o }, (s) => { const l = []; s.on('data', (d) => l.push(d)).on('end', () => ok({ code: s.statusCode, body: Buffer.concat(l) })); }); r.on('error', no); r.end(o.body); });

(async () => {
  const phone = new Phone(home, null, ['USB1']), bin = path.join(home, 'bin'), said = path.join(home, 'said'), gs = path.join(home, 'gs.json');
  await phone.up();
  let nonce = '';
  phone.answers.push([/pm path/, { out: 'package:/data/app/x.apk\n' }], [/service\.adb\.tcp\.port/, { out: '5555\n' }], [/reverse --list/, { out: '' }], [/ro\.product\.marketname/, { out: 'Pixel 9\n' }],
    [/am broadcast/, (l) => { nonce = /--es nonce (\w+)/.exec(l)[1]; return { out: 'Broadcasting…\nBroadcast completed: result=0\n' }; }]);
  fs.writeFileSync(said, '');
  // gio: a mounted share is a folder in GVFS's own, named after the address.
  fs.writeFileSync(path.join(bin, 'gio'), `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), dir = ${JSON.stringify(path.join(run, 'gvfs'))};
fs.appendFileSync(${JSON.stringify(said)}, 'gio ' + a.join(' ') + '\\n');
if (a[0] !== 'mount') process.exit(1);
if (a[1] === '-u') fs.rmSync(a[2], { recursive: true, force: true });
else { const u = new URL(a[1].replace(/^dav:/, 'http:')); fs.mkdirSync(dir + '/dav:host=127.0.0.1,port=' + u.port + ',ssl=false,prefix=' + encodeURIComponent(u.pathname)); }
`, { mode: 0o755 });
  fs.writeFileSync(gs, '{}');
  fs.writeFileSync(path.join(bin, 'gsettings'), `#!${process.execPath}
const fs = require('fs'), [op, s, k, v] = process.argv.slice(2), f = ${JSON.stringify(gs)}, all = JSON.parse(fs.readFileSync(f));
if (op === 'get') console.log(all[s + ' ' + k] || (k === 'port' ? '0' : k === 'mode' ? "'none'" : "''")); else { all[s + ' ' + k] = v; fs.writeFileSync(f + process.pid, JSON.stringify(all)); fs.renameSync(f + process.pid, f); }
`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'xdg-open'), `#!/bin/sh\necho "xdg-open $1" >> '${said}'\n`, { mode: 0o755 });
  const lines = (re) => fs.readFileSync(said, 'utf8').split('\n').filter((l) => re.test(l)), mode = () => JSON.parse(fs.readFileSync(gs))['org.gnome.system.proxy mode'];
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Ann', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: PORT, udpPort: PORT + 1 }, updates: { auto: false }, phone: { mirror: 'adb', adbHold: true } }));
  const x = cp.spawn('Xvfb', [DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const start = async () => {
    const w = new Win(exe, phone.app, data, { TWINDESK_SHELL_QUIET: '1', DISPLAY, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/none', HOME: home, XDG_RUNTIME_DIR: run, XDG_CURRENT_DESKTOP: 'GNOME', ...phone.env, TWINDESK_ADB_SERIAL: '' });
    const real = w._on.bind(w);
    w._on = (m) => { if (m.op === 'folder') w.answers.folder = { pictures: pics, documents: docs }[m.name] || home; if (m.op === 'win.drag') w.dragged = m; real(m); };
    return w;
  };
  let w = await start(), ws, heard = [];
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); phone.stop(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-3500)); clean(); process.exit(2); }, 60000).unref();
  const send = (m) => ws.send(JSON.stringify(m)), told = (what, fn, ms) => until(`${what}: ${JSON.stringify(heard.slice(-6)).slice(0, 900)}`, () => heard.find(fn), ms);
  const B = crypto.randomBytes(70000), CONTACT = { name: 'Eve', phones: [{ n: '+1555' }] };
  // What it's asked for, as the app there answers.
  const ANSWERS = {
    'media.index': (m) => send({ t: 'media.index', album: m.album, before: m.before || '', items: [{ key: 'k1', id: 'i1', name: 'cat.jpg', size: B.length }], more: false }),
    'contacts.dump': (m) => send({ t: 'contacts.dump', ref: m.ref, after: m.after, stamp: 's1', items: [CONTACT], total: 1, done: true }),
    'media.backup': async (m) => {
      const id = 'f' + m.batch.slice(0, 8);
      send({ t: 'file.offer', id, name: 'cat.jpg', size: B.length, index: 0, count: 1, drop: 'backup', batch: m.batch, rel: 'cat.jpg', bytes: B.length });
      const a = await told('an answer to its file', (q) => /^file\.(accept|refuse)/.test(q.t) && q.id === id);
      if (a.t !== 'file.accept') return;
      for (let k = 0, s = 0; k < B.length; k += 65536) send({ t: 'file.chunk', id, seq: s++, data: B.subarray(k, k + 65536).toString('base64') });
      send({ t: 'file.end', id, sha256: crypto.createHash('sha256').update(B).digest('hex') });
    },
  };
  const connect = async (host) => {
    ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket(`wss://${host}:${PORT}`); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    heard = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') { heard.pop(); send({ t: 'pong', ts: m.ts }); } if (ANSWERS[m.t]) ANSWERS[m.t](m); };
    send({ t: 'hello', v: 1, id: ID, name: 'Ann', os: 'android', token: TOKEN });
    await told('welcomed', (m) => m.t === 'welcome');
  };
  const hub = () => w.state.hub, act = (o) => w.call('hub', o), ok = { perm: 'ok' };
  const able = () => send({ t: 'hub.state', calls: ok, messages: ok, media: { ...ok, backup: true }, files: ok, contacts: { on: true, perm: 'ok' } });
  try {
    await w.up();
    await step('none of it before a phone is here', async () => { is(!hub().share && !hub().tether && !hub().phoneNet, hub()); is(w.state.mount && w.state.mount.mounted === '', w.state.mount); });
    if (lan) {
      await connect(lan.address); able();
      await step('this computer’s folder, read and written by the phone', async () => {
        fs.writeFileSync(path.join(mine, 'plan.txt'), 'tea');
        w.answers.dialog = [mine]; await act({ do: 'share', a: 'choose' }); await until('chosen', () => (hub().share || { mine: {} }).mine.folder === mine);
        await act({ do: 'share', a: 'serve', on: true });
        const m = await told('where', (q) => q.t === 'share.host' && q.on), at = `https://${lan.address}:${m.port}/${m.token}/`;
        is(/^Shared on /.test(m.name), m);
        const l = JSON.parse((await get(at + 'list?p=')).body); is(l.items.length === 1 && l.items[0].name === 'plan.txt', l);
        is((await get(at + 'file?p=plan.txt')).body.toString() === 'tea', 'not the file');
        is((await get(at + 'file?p=new.txt', { method: 'PUT', body: 'milk' })).code < 300 && fs.readFileSync(path.join(mine, 'new.txt'), 'utf8') === 'milk', 'not written');
        is((await get(at.replace(m.token, 'x'.repeat(32)) + 'list?p=')).code === 404, 'anyone may');
        heard = []; await act({ do: 'share', a: 'serve', on: false }); await told('off', (q) => q.t === 'share.host' && !q.on);
        is(await get(at + 'list?p=').then(() => false, () => true), 'still there');
        is(JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).hub.shareFolder === mine, 'not kept');
      });
      await step('the phone’s folder is opened here, and let go', async () => {
        send({ t: 'share.offer', on: true, port: 40000, secret: 'ab'.repeat(16), name: 'Download', cert: crypto.randomBytes(120).toString('base64') });
        await until('offered', () => hub().share && hub().share.phone.offered && hub().share.phone.name === 'Download');
        await act({ do: 'share', a: 'mount' });
        await until('mounted: ' + JSON.stringify(hub().share.phone), () => hub().share.phone.mounted);
        is(lines(/^gio mount dav:/).length && fs.existsSync(hub().share.phone.mounted), lines(/./));
        await act({ do: 'share', a: 'unmount' }); await until('gone', () => !hub().share.phone.mounted); is(!fs.readdirSync(path.join(run, 'gvfs')).length, 'left there');
      });
      await step('its internet here: this computer’s proxy, and as it was again', async () => {
        send({ t: 'phonenet.state', can: true, state: 'off' }); await until('it can', () => hub().phoneNet && hub().phoneNet.can);
        await act({ do: 'phonenet', a: 'set', on: true });
        await told('asked', (m) => m.t === 'phonenet' && m.on && m.token.length === 64);
        send({ t: 'phonenet.state', can: true, state: 'on', port: 40001, addrs: ['127.0.0.1'] });
        const v = await until('on: ' + JSON.stringify(hub().phoneNet), () => hub().phoneNet.state === 'on' && mode() === "'manual'" && fs.existsSync(path.join(data, 'phonenet-proxy.json')) && hub().phoneNet);
        is(JSON.parse(fs.readFileSync(gs))['org.gnome.system.proxy.http port'] === String(v.port) && fs.existsSync(path.join(data, 'phonenet-proxy.json')), v);
        await new Promise((ok, no) => { const s = net.connect(v.port, '127.0.0.1', () => { s.destroy(); ok(); }); s.on('error', no); });
        await act({ do: 'phonenet', a: 'set', on: false });
        await until('as it was', () => mode() === "'none'" && !fs.existsSync(path.join(data, 'phonenet-proxy.json')));
      });
    } else console.log('ok   no network here: the shared folders and the phone’s internet weren’t tried');
    await step('its cable: asked onto it, and its app there', async () => {
      if (!nonce && !lan) await connect('127.0.0.1');
      if (lan) await until('asked: ' + phone.ran.slice(-8).join('\n'), () => nonce, 15000);
      ws.close(); await connect('127.0.0.1'); send({ t: 'phone.wired', nonce }); able();
      send({ t: 'phone.info', model: 'Pixel 9', maker: 'Google', sdk: 35, battery: 80, display: { w: 1080, h: 2400, dpi: 420 }, caps: [] });
      send({ t: 'adb.state', devOptions: true, wifi: false, canEnable: true, address: '', port: 0 });
      await until('it here', () => hub().supported);
    });
    await step('Internet over USB: offered, and taken by what knows the secret', async () => {
      send({ t: 'tether.state', can: true, state: 'off' }); await until('it can', () => hub().tether && hub().tether.can);
      await act({ do: 'tether', a: 'set', on: true });
      const m = await told('the offer', (q) => q.t === 'tether' && q.on, 15000), rev = phone.ran.find((l) => new RegExp(`reverse \\S+ tcp:`).test(l) && !/4833|4834|47802/.test(l));
      is(rev, phone.ran.slice(-6));
      const c = net.connect(Number(rev.split('tcp:').pop()), '127.0.0.1'), n = crypto.randomBytes(16).toString('hex'), hmac = (s) => crypto.createHmac('sha256', Buffer.from(m.token, 'hex')).update(s).digest('hex'), utf = (s) => crypto.createHmac('sha256', m.token).update(s).digest('hex');
      c.write(`TDT1 ${n}\n`);
      const [proof, ours] = String(await new Promise((ok, no) => { c.once('data', ok); c.on('error', no); setTimeout(no, 5000, new Error('no answer')).unref(); })).trim().split(' ');
      const by = [hmac, utf].find((f) => f('r' + n) === proof); is(by, 'a wrong proof');
      c.write(by('p' + ours) + '\n'); send({ t: 'tether.state', can: true, state: 'on' });
      await until('on: ' + JSON.stringify(hub().tether), () => hub().tether.state === 'on');
      c.destroy(); heard = []; await act({ do: 'tether', a: 'set', on: false }); await told('off', (q) => q.t === 'tether' && !q.on);
    });
    await step('Mount: its storage as a drive here, let go when the page is off', async () => {
      await w.call('setMount', { on: true }); await until('on', () => w.state.mount.on);
      await w.call('phoneMount');
      const v = await until('mounted: ' + JSON.stringify(w.state.mount), () => w.state.mount.mounted && w.state.mount, 15000);
      is(v.via === 'usb' && v.name === 'Pixel 9' && fs.existsSync(v.mounted), v);
      const url = lines(/^gio mount dav:/).pop().slice(10).replace(/^dav:/, 'http:');
      phone.answers.unshift([/stat|ls /, { out: '' }]);
      is((await get(url, { method: 'OPTIONS' })).code === 200 && (await get(url.replace(/\/[0-9a-f]{32}\//, '/' + '0'.repeat(32) + '/'), { method: 'PROPFIND' })).code >= 400, url);
      await w.call('setMount', { on: false }); await until('gone', () => !w.state.mount.mounted && !w.state.mount.on); is(!fs.readdirSync(path.join(run, 'gvfs')).length, 'left there');
      is(await get(url, { method: 'OPTIONS' }).then(() => false, () => true), 'its server is still there');
    });
    await step('Photo backup: into its folder, nothing said', async () => {
      await act({ do: 'set', what: 'media', on: true }); await act({ do: 'backup', a: 'load' }); await until('its settings', () => hub().backup && hub().backup.loaded !== false);
      await act({ do: 'backup', a: 'set', on: true, albums: { cam: 'Camera' } });
      await told('it’s wanted', (m) => m.t === 'hub.policy' && m.backup);
      const f = await until(() => 'the photo: ' + JSON.stringify([hub().backup, heard.slice(-4)]), () => fs.readdirSync(pics, { recursive: true }).find((q) => /cat\.jpg$/.test(q)) || null, 5000);
      await until('whole', () => fs.readFileSync(path.join(pics, f)).equals(B)); is(!w.notes.some((q) => /cat/.test(JSON.stringify(q))), w.notes);
      return f;
    });
    await step('Contacts backup: a file only we can read', async () => {
      await act({ do: 'contacts', a: 'load' }); await act({ do: 'contacts', a: 'now' });
      const f = await until('the file: ' + JSON.stringify(hub().contacts), () => fs.readdirSync(docs, { recursive: true }).find((q) => /\.vcf$/.test(q)));
      const t = fs.readFileSync(path.join(docs, f), 'utf8'); is(/BEGIN:VCARD/.test(t) && !(fs.statSync(path.join(docs, f)).mode & 0o77), t);
      await until('said', () => hub().contacts.last && hub().contacts.last.count === 1);
    });
    await step('a photo dragged out: fetched, then the drag with its picture', async () => {
      w.answers.image = PNG;
      await act({ do: 'out', a: 'drag', what: 'media', items: [{ id: 'i9', name: 'cat.jpg', size: B.length }], thumb: 'data:image/png;base64,' + PNG });
      const d = await until(() => 'a drag: ' + JSON.stringify([w.said.slice(-3), heard.slice(-3)]), () => w.dragged, 5000); is(d.files.length === 1 && fs.readFileSync(d.files[0]).equals(B) && d.icon === PNG && d.id === w.id, d);
      w.dragged = null; await act({ do: 'out', a: 'drag', what: 'media', items: [{ id: 'i8', name: 'dog.jpg', size: B.length }] }); await act({ do: 'out', a: 'up' });
      await until('it here', () => w.said.some((m) => m.c === 'hub' && m.a[0].t === 'phone.out' && m.a[0].state === 'ready' && m.a[0].dragging === false)); is(!w.dragged, 'dragged with no button down');
    });
    await step('ended with a drive and the proxy on: all put back', async () => {
      await w.call('setMount', { on: true }); await w.call('phoneMount'); await until('mounted', () => w.state.mount.mounted, 15000);
      send({ t: 'phonenet.state', can: true, state: 'off' }); await act({ do: 'phonenet', a: 'set', on: true }); await told('asked', (m) => m.t === 'phonenet' && m.on);
      send({ t: 'phonenet.state', can: true, state: 'on', port: 40001, addrs: ['127.0.0.1'] }); await until('the proxy', () => mode() === "'manual'");
      const c = await w.quit(); is(c === 0, `${c} ${w.log.slice(-1500)}`);
      is(mode() === "'none'" && !fs.readdirSync(path.join(run, 'gvfs')).length, [mode(), fs.readdirSync(path.join(run, 'gvfs'))]);
    });
    await step('killed with the proxy on: the next start puts it back', async () => {
      const g = JSON.parse(fs.readFileSync(gs)); g['org.gnome.system.proxy mode'] = "'manual'"; fs.writeFileSync(gs, JSON.stringify(g));
      fs.writeFileSync(path.join(data, 'phonenet-proxy.json'), JSON.stringify({ gs: { 'org.gnome.system.proxy mode': "'none'" } }));
      w = await start(); await w.up(); await until('as it was', () => mode() === "'none'" && !fs.existsSync(path.join(data, 'phonenet-proxy.json')));
      const c = await w.quit(); is(c === 0, `${c}`);
    });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(w.log.slice(-3000));
  clean();
  process.exit(bad ? 1 : 0);
})();
