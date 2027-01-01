// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonemount.cpp and usbadb.cpp against shared/phonedrive.js, shared/usbadb.js and what */phonedrive.js tells them to hide: made-up phones,
// cables and volumes; then (on Linux, whose stat is the phone's) the same WebDAV requests to both servers, each over a folder that's the same,
// through an adb that runs its commands here.
// node phonemount.js <program> [scenes] [seed]
'use strict';
const cp = require('child_process');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const readline = require('readline');
const [bin, count = '120', seed = '1'] = process.argv.slice(2);
const { r, pick, chance } = require('./fakenet.js').random(seed);
const int = (n) => Math.floor(r() * n);
const ROOT = path.join(__dirname, '../../..');
const usbadb = require(path.join(ROOT, 'shared/usbadb.js'));
const { PhoneDrive, typeOf } = require(path.join(ROOT, 'shared/phonedrive.js'));
const SYSTEMS = Object.fromEntries(['linux', 'windows', 'mac'].map((s) => [s, require(path.join(ROOT, s, 'phonedrive.js')).mounter]));
const plain = (x) => JSON.parse(JSON.stringify(x === undefined ? null : x));
const tick = () => new Promise((ok) => setImmediate(() => setImmediate(ok)));
const die = (...l) => { console.error(...l); process.exit(1); };
const lineOf = (child) => { const l = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator](); return async () => { const x = await l.next(); if (x.done) die('the program ended'); return JSON.parse(x.value); }; };

// ---- made-up phones ----
async function scenes() {
  let said = [], env = {}, asked = new Map(), asks = 0, now = 0, timers = new Map(), ids = 0;
  const real = { setInterval, clearInterval, present: usbadb.present, now: Date.now };
  const say = (...l) => said.push(plain(l));
  const ask = () => new Promise((ok) => asked.set(++asks, ok));
  usbadb.present = async () => { say('present'); return !!(await ask()).yes; };
  const make = (sys) => {
    const adb = {
      get available() { return env.available; },
      run: async (a, o) => { say('adb', a.join(' '), o.timeout); return { code: 0, out: (await ask()).out || '' }; },
      shell: (serial, cmd, o) => adb.run(['-s', serial, 'shell', cmd], o),
    };
    const mounter = {
      ...SYSTEMS[sys],
      mount: async (url, o) => { say('mount', url, o.user, o.password, o.volume, o.port); const a = await ask(); if (!a.at) throw new Error(a.error); return a.at; },
      mountedAt: async (port) => { say('mountedAt', port); return (await ask()).at; },
      unmount: async (at) => { say('unmount', at); await ask(); },
      unmountSync: (at) => say('unmountNow', at), reveal: (at) => say('reveal', at),
    };
    const bridge = { get state() { return env.wifi ? 'ready' : 'off'; }, get serial() { return env.wifi || null; }, server: { get current() { return env.name ? { name: env.name } : {}; } } };
    const d = new PhoneDrive({ adb, bridge, phone: { get connected() { return env.linked; } }, mounter });
    d.password = 'pass';
    if (d.secret) d.secret = 'cafe';
    let ports = 5000;
    d._listen = async () => { if (d.server) return; d.server = { close: () => say('close') }; d.port = ++ports; say('listen', d.port); };
    d.on('change', () => say('change'));
    return d;
  };
  const child = cp.spawn(bin, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const next = lineOf(child);
  let steps = 0, js = null, trail = [];
  const kinds = {};
  // The helper's cable: a fresh copy of today's, its system's answer made up
  let usb = null;
  const step = async (s, more = {}) => {
    steps++;
    trail.push([s, more]);
    said = [];
    if (more.env) env = more.env;
    let value = null;
    const [w, a, b] = s;
    global.setInterval = (fn, ms) => { timers.set(++ids, { fn, ms, at: now + ms }); return ids; };
    global.clearInterval = (id) => timers.delete(id);
    if (w === 'new') { timers = new Map(); asked = new Map(); asks = 0; js = make(a); }
    else if (['mount', 'unmount', 'stop', 'reveal', 'shutdown'].includes(w)) { const p = js[w](); if (p) p.catch((e) => die(e)); }
    else if (w === 'pass') {
      now += a;
      for (const t of [...timers.values()]) if (t.at <= now) { t.at += t.ms; t.fn(); }
    } else if (w === 'answer') { const fn = asked.get(a); asked.delete(a); fn(b); }
    else if (w === 'names') value = a.map((n) => [typeOf(n), ...['linux', 'windows', 'mac'].flatMap((k) => [SYSTEMS[k].hide.test(n), SYSTEMS[k].sidecar.test(n)])]);
    else if (w === 'ioreg') value = a.split('+-o ').some((x) => /"bInterfaceClass" = 255\b/.test(x) && /"bInterfaceSubClass" = 66\b/.test(x) && /"bInterfaceProtocol" = 1\b/.test(x));
    else if (w === 'count') { const m = /Count\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(a); value = !!(m && parseInt(m[1], 16) > 0); }
    else if (w === 'usb') usb = cable(say, () => env);
    else if (w === 'helper') await usb.helper(a);
    else if (w === 'event') usb.event(a);
    else if (w === 'present') say('here', await usb.present());
    await tick();
    global.setInterval = real.setInterval; global.clearInterval = real.clearInterval;
    for (const x of said) kinds[x[0]] = (kinds[x[0]] || 0) + 1;
    const mine = { did: said, value };
    if (js) mine.view = plain(js.view);
    child.stdin.write(JSON.stringify({ step: s, ...more }) + '\n');
    const theirs = await next();
    if (JSON.stringify(mine) !== JSON.stringify(theirs)) die(`different at step ${steps} (seed ${seed}):\n js  ${JSON.stringify(mine)}\n c++ ${JSON.stringify(theirs)}\n${trail.slice(-14).map((x) => JSON.stringify(x)).join('\n')}`);
    return said;
  };
  const cable = (say2, e) => {
    // usbadb.js again, for itself: its ask() goes by the system, so that is what's made up here
    const src = fs.readFileSync(path.join(ROOT, 'shared/usbadb.js'), 'utf8').replace(/\nfunction ask\(\) \{[\s\S]*?\n\}\n/, "\nfunction ask() { return asks(); }\n");
    const mod = { exports: {} };
    let at = 1e6;
    new Function('require', 'module', 'asks', 'Date', src)(require, mod, async () => { say2('system'); return !!e().cable; }, { now: () => at + now });
    let answer = null;
    const helper = Object.assign(new EventEmitter(), { request: async () => { if (answer === null) throw new Error('older'); return { present: answer }; } });
    mod.exports.watch(helper);
    mod.exports.on('change', (on) => say2('usb', on));
    return { present: mod.exports.present, helper: async (a) => { answer = a; helper.emit(a === null ? 'exit' : 'ready'); await tick(); }, event: (on) => helper.emit('event', 'usbAdb', { present: on }) };
  };
  const theEnv = () => ({ available: chance(0.9), linked: chance(0.6), wifi: chance(0.5) ? '192.168.1.5:5555' : '', name: pick(['POCO F5', 'My: phone/2  x', '', '%#?', 'Ärger 😀'.repeat(12), 'a\u00a0\t b']), cable: chance(0.5) });
  const devices = () => 'List of devices attached\n' + Array.from({ length: int(4) }, () => `${pick(['R5CT', 'R5CT', 'X9', '192.168.1.5:5555', 'adb-R5CT-x (2)._adb-tls-connect._tcp', 'emulator-5554', ' '])}${pick(['\t', '\t', '\t', ' '])}${pick(['device', 'device', 'device', 'unauthorized', 'offline', ''])}${pick(['', ' product:x model:POCO_F5 device:y transport_id:1', ' usb:1-1 transport_id:2'])}`).join(pick(['\n', '\r\n'])) + '\n';
  const asking = (x) => ['mount', 'mountedAt', 'unmount', 'adb', 'present'].includes(x[0]);
  for (let n = 0; n < Number(count); n++) {
    trail = [];
    await step(['new', pick(['linux', 'windows', 'mac'])], { env: theEnv() });
    const open = new Map();
    const note = (l) => { let k = asks - l.filter(asking).length; for (const x of l) if (asking(x)) open.set(++k, x); };
    const reply = async (k) => {
      const x = open.get(k);
      open.delete(k);
      const a = x[0] === 'mount' ? (chance(0.8) ? { at: pick(['Z:', '/run/gvfs/x']) } : { error: pick(['no such\nthing', 'refused']) }) : x[0] === 'mountedAt' ? { at: chance(0.8) ? 'Z:' : '' }
        : x[0] === 'present' ? { yes: chance(0.7) } : x[0] !== 'adb' ? {} : { out: /getprop/.test(x[1]) ? pick(['POCO F5\n23049\n', '\nSM-A1\r\n', '', '\n\n']) : devices() };
      note(await step(['answer', k, a]));
    };
    for (let k = 10 + int(40); k > 0; k--) {
      const roll = r();
      if (open.size && roll < 0.55) await reply(pick([...open.keys()]));
      else if (roll < 0.75) note(await step(['mount'], chance(0.2) ? { env: theEnv() } : {}));
      else if (roll < 0.87) note(await step(['pass', pick([1000, 3000, 3000])], chance(0.3) ? { env: theEnv() } : {}));
      else if (roll < 0.93) note(await step(['unmount']));
      else if (roll < 0.95) note(await step(['reveal']));
      else { // switched off while it's being mounted, today's leaves the volume without its server: *Found on the way*
        while (open.size) await reply([...open.keys()][0]);
        note(await step(['stop']));
        while (open.size) await reply([...open.keys()][0]);
      }
    }
    while (open.size) await reply([...open.keys()][0]);
    await step(['shutdown']);
  }
  const parts = ['.Trash', '.Trash-1000', '.Trash-', '.Trash-1a', '.directory', '.DS_Store', '._a', '._', 'desktop.ini', 'Desktop.INI', 'Thumbs.db', 'ehthumbs.db', 'EHTHUMBS_vista.db', 'ehthumbs_x.db', '$Recycle.Bin', 'System Volume Information', 'autorun.inf', '.metadata_never_index', '.metadata_never_index_x', '.Spotlight-V100', '.Trashes', '.fseventsd', '.hidden', '.localized', 'Backups.backupdb', '.ql_disablethumbnails', '.VolumeIcon.icns', '.com.apple.timemachine', 'com.apple.x', 'mach_kernel', '.TemporaryItems',
    'a.jpg', 'A.JPEG', 'png', '.png', 'x.y.mkv', 'b.apk', 'c.', 'ä.pdf', 'z.heic', 'q.zip ', 'x.mp3', 'x.txt'];
  await step(['names', parts]);
  const props = ['"bInterfaceClass" = 255', '"bInterfaceClass" = 2550', '"bInterfaceSubClass" = 66', '"bInterfaceSubClass" = 6', '"bInterfaceProtocol" = 1', '"bInterfaceProtocol" = 11'];
  for (let n = 0; n < 60; n++) {
    await step(['ioreg', Array.from({ length: int(12) }, () => pick(['+-o iface@0 <class>\n', ...props.map((p) => `  | ${p}\n`), ...props.filter((_, k) => !(k % 2)).map((p) => `  | ${p}\n`)])).join('')]);
    await step(['count', pick(['', '\r\nHKEY_LOCAL_MACHINE\\x\r\n    Count    REG_DWORD    0x1\r\n', '    Count    REG_DWORD    0x0\r\n', 'count reg_dword 0x00a', 'Count REG_SZ 0x1', 'Count\tREG_DWORD\t0xg'])]);
    await step(['usb'], { env: theEnv() });
    for (let k = 0; k < 12; k++) await step(pick([['helper', chance(0.5)], ['helper', null], ['event', chance(0.5)], ['present'], ['present'], ['pass', pick([1000, 31000])]]), chance(0.2) ? { env: theEnv() } : {});
  }
  child.stdin.end();
  usbadb.present = real.present;
  return `${steps} steps, ${JSON.stringify(kinds)}`;
}

// ---- the same requests to both servers ----
const agents = [0, 1].map(() => new http.Agent({ keepAlive: true, maxSockets: 1 }));
const request = (port, o, body, agent) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, agent, ...o }, (res) => { const l = []; res.on('data', (d) => l.push(d)); res.on('end', () => ok({ code: res.statusCode, headers: res.headers, body: Buffer.concat(l) })); res.on('error', no); });
  req.on('error', no);
  req.end(body || undefined);
});
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const inOrder = (s) => { const l = s.split(/(?=<D:response>)/); return [l[0], ...l.slice(1).map((x) => x.replace('</D:multistatus>', '')).sort()].join('\n'); };
const tree = (d) => { const o = []; const walk = (p) => { for (const n of fs.readdirSync(p).sort()) { const f = path.join(p, n); if (!fs.existsSync(f)) { o.push(`${path.relative(d, f)} a link to nothing`); continue; } const s = fs.statSync(f); o.push(`${path.relative(d, f)} ${s.isDirectory() ? 'dir' : crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex')}`); if (s.isDirectory()) walk(f); } }; walk(d); return o.join('\n'); };

async function served(how, base) {
  const secret = how === 'mac' ? '' : 'cafe';
  const homes = ['js', 'cp'].map((n) => path.join(base, how, n)), adbs = homes.map((h) => `${h}.adb`);
  const T = new Date('2024-05-06T07:08:09Z');
  homes.forEach((h, k) => {
    fs.mkdirSync(path.join(h, 'DCIM/Camera'), { recursive: true });
    fs.mkdirSync(path.join(h, "it's & <ö>"));
    const w = (n, b) => { fs.writeFileSync(path.join(h, n), b); };
    w('DCIM/Camera/a b.jpg', 'picture'.repeat(5000)); w('DCIM/x.mp4', crypto.createHash('sha512').update('v').digest()); w('empty.txt', ''); w("it's & <ö>/ünï '1'.pdf", 'pdf'); w('.png', 'x'); w('desktop.ini', 'on the phone');
    fs.symlinkSync('DCIM', path.join(h, 'link'));
    for (const n of ['DCIM/Camera/a b.jpg', 'DCIM/x.mp4', 'empty.txt', "it's & <ö>/ünï '1'.pdf", '.png', 'desktop.ini', 'DCIM/Camera', 'DCIM', "it's & <ö>", '.']) fs.utimesSync(path.join(h, n), T, T);
    fs.writeFileSync(adbs[k], `#!/bin/sh
root='${h}'
case "$*" in 'devices -l') printf 'List\\nR5CT\\tdevice model:X\\n'; exit;; *getprop*) echo "POCO & <Ä> 'x'"; exit;; esac
kind=$3; cmd=$(printf %s "$4" | sed "s#'/sdcard#'$root#g")
[ "$kind" = exec-in ] || exec </dev/null
exec sh -c "$cmd"
`, { mode: 0o755 });
  });
  let uses = 0;
  const run = (args, o = {}) => new Promise((ok) => cp.execFile(adbs[0], args, { timeout: o.timeout, maxBuffer: 1 << 26 }, (e, out) => ok({ code: e ? e.code || -1 : 0, out: String(out) })));
  const js = new PhoneDrive({ adb: { bin: adbs[0], available: true, run, shell: (s, c, o) => run(['-s', s, 'shell', c], o), use: { child: (s, c) => { uses++; c.once('exit', () => uses--); } } }, bridge: { state: 'off', server: {} }, phone: { connected: true }, mounter: { ...SYSTEMS[how], mount: async () => 'Z:', mountedAt: async () => 'Z:', reveal() {}, unmount: async () => {}, unmountSync() {} } });
  js.password = 'pass';
  if (secret) js.secret = secret;
  await js.mount();
  const child = cp.spawn(bin, [how, adbs[1], secret || '-'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const next = lineOf(child);
  const url = new URL((await next()).url), top = url.pathname;
  if (top !== new URL(js._url()).pathname) die('the address', top, js._url());
  const ports = [js.port, Number(url.port)];
  const auth = secret ? {} : { authorization: `Basic ${Buffer.from('twindesk:pass').toString('base64')}` };
  const trail = [];
  let asked = 0;
  const both = async (method, at, headers = {}, body = null, exact = false) => {
    asked++;
    trail.push([method, at, headers, body && body.length]);
    const [a, b] = await Promise.all([0, 1].map((k) => request(ports[k], { method, path: at, headers: { ...auth, ...headers } }, body, agents[k]).catch((e) => die(how, e, trail.slice(-3)))));
    const look = (x) => {
      const h = { ...x.headers };
      for (const n of ['date', 'keep-alive', 'connection']) delete h[n];
      let s = h['content-type'] && /xml/.test(h['content-type']) ? inOrder(x.body.toString()) : x.body.toString('base64');
      s = s.replace(/(available-bytes>|used-bytes>)\d+/g, '$1N').replace(/opaquelocktoken:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g, 'TOKEN');
      if (h['lock-token']) h['lock-token'] = h['lock-token'].replace(/:[0-9a-f-]{36}/, 'TOKEN');
      if (!exact) { s = s.replace(/<D:getlastmodified>[^<]*<\/D:getlastmodified><D:creationdate>[^<]*</g, 'T<').replace(/-[0-9a-f]+"</g, '-T"<'); delete h['last-modified']; }
      if (/quota/.test(s)) delete h['content-length'];
      return JSON.stringify([x.code, Object.entries(h).sort(), s]);
    };
    if (look(a) !== look(b)) die(`${how}: different answers (seed ${seed})\n js  ${look(a).slice(0, 1800)}\n c++ ${look(b).slice(0, 1800)}\n${trail.slice(-8).map((x) => JSON.stringify(x)).join('\n')}`);
    return b;
  };
  const same = () => { const [a, b] = homes.map(tree); if (a !== b) die(`${how}: different folders (seed ${seed})\n js\n${a}\n c++\n${b}\n${trail.slice(-12).map((x) => JSON.stringify(x)).join('\n')}`); };
  // What's there, to the letter
  for (const p of ['', '/', '/DCIM', '/DCIM/Camera/', '/DCIM/Camera/a b.jpg', "/it's & <ö>", "/it's & <ö>/ünï '1'.pdf", '/link', '/link/x.mp4', '/empty.txt', '/no', '/.png', '/desktop.ini', '/.DS_Store', '/.Trash', '/../DCIM', '/./DCIM//x.mp4'])
    for (const [m, h] of [['PROPFIND', { depth: '0' }], ['PROPFIND', { depth: '1' }], ['PROPFIND', {}], ['GET', {}], ['HEAD', {}], ['OPTIONS', {}], ['LOCK', {}], ['UNLOCK', {}], ['PROPPATCH', {}], ['PATCH', {}]]) if (m === 'PROPFIND' || chance(0.5)) await both(m, top + enc(p), h, null, !!p.replace('/', ''));
  for (const p of ['/', '/cafe', '/cafe/', '/caf', '/%ZZ', `${top}x`, '/x?y', `${top}/DCIM?x=/no`]) for (const m of ['PROPFIND', 'GET', 'HEAD', 'PUT', 'OPTIONS']) await both(m, p, {}, m === 'PUT' ? 'x' : null);
  for (const range of ['bytes=0-9', 'bytes=5-', 'bytes=-7', 'bytes=99999999-', 'bytes=3-2', 'bytes=0-99999999', 'bytes=-', 'items=0-1', 'bytes=0-1,3-4']) for (const p of ['/DCIM/Camera/a b.jpg', '/empty.txt', '/desktop.ini']) await both('GET', top + enc(p), { range }, null, true);
  for (const a of ['', 'Basic x', `Basic ${Buffer.from('twindesk:no').toString('base64')}`]) await both('GET', `${top}/DCIM/x.mp4`, { authorization: a });
  same();
  // And changed
  const names = ['DCIM', 'DCIM/new', 'DCIM/new/a.txt', 'b.txt', "c 'd'.txt", 'ö&<>.bin', 'desktop.ini', '.DS_Store', '._b.txt', '.directory', 'DCIM/Thumbs.db', '.Trash-1000', '.Trashes', 'autorun.inf', 'no/where.txt', 'empty.txt', "it's & <ö>", '', 'DCIM/x.mp4'];
  for (let k = 0; k < 150; k++) {
    const p = pick(names), at = top + (p ? `/${enc(p)}` : ''), q = pick(names), to = pick([`http://127.0.0.1:1${top}/${enc(q)}`, `${top}/${enc(q)}`, `http://localhost${top}/${enc(q)}/`]);
    if (q === p || q.startsWith(`${p}/`) || !p) { await both('PROPFIND', at, { depth: '1' }); continue; } // onto or into itself: cp and mv say different things to different folders
    await pick([
      () => both('PUT', at, {}, crypto.createHash('sha512').update(`${k}`).digest('hex').repeat(1 + int(50))), () => both('PUT', at, { 'content-length': '0' }),
      () => both('PUT', at, { 'transfer-encoding': 'chunked' }, 'in pieces'), () => both('MKCOL', at), () => both('DELETE', at),
      () => both('MOVE', at, { destination: to, ...pick([{}, { overwrite: 'F' }, { overwrite: 'T' }]) }), () => both('COPY', at, { destination: to, ...pick([{}, { overwrite: 'f' }]) }), () => both('MOVE', at, pick([{}, { destination: '/x' }, { destination: 'http://' }])),
      () => both('GET', at), () => both('PROPFIND', at, { depth: '1' }), () => both('PROPFIND', at, { depth: '0' }),
    ])();
    if (k % 10 === 9) same();
  }
  // Big ones, both ways; one that's left in the middle; one that's read slowly
  const big = crypto.randomBytes(20 << 20);
  await both('PUT', `${top}/big.bin`, {}, big);
  same();
  if (!(await both('GET', `${top}/big.bin`)).body.equals(big)) die('a big file');
  await both('GET', `${top}/big.bin`, { range: 'bytes=1000001-15000000' });
  homes.forEach((h) => { const f = fs.openSync(path.join(h, 'huge.bin'), 'w'); fs.ftruncateSync(f, 600 << 20); fs.closeSync(f); });
  const rss = () => Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, 'utf8'))[1]) / 1024;
  const before = rss();
  await new Promise((ok, no) => {
    const req = http.get({ host: '127.0.0.1', port: ports[1], path: `${top}/huge.bin`, headers: auth }, (res) => { res.pause(); setTimeout(() => { if (rss() - before > 60) no(new Error(`${rss() - before} MB for a file nobody reads`)); req.destroy(); ok(); }, 1200); });
    req.on('error', () => {});
  }).catch((e) => die(e));
  await new Promise((ok) => { const req = http.request({ host: '127.0.0.1', port: ports[1], method: 'PUT', path: `${top}/half.bin`, headers: { ...auth, 'content-length': 50 << 20 } }); req.on('error', () => {}); req.write(big.subarray(0, 5 << 20), () => setTimeout(() => { req.destroy(); ok(); }, 100)); });
  for (let k = 0; ; k++) { // nothing of ours is left on the phone
    child.stdin.write('\n');
    const x = await next();
    if (!x.uses) break;
    if (k > 50) die(`${x.uses} programs still run`);
    await new Promise((ok) => setTimeout(ok, 100));
  }
  await both('GET', `${top}/DCIM/Camera`);
  js.shutdown();
  child.stdin.end();
  await new Promise((ok) => child.on('close', (code) => (code ? die(`it ended with ${code}`) : ok())));
  if (uses < 0) die('today’s count');
  return asked;
}

(async () => {
  const log = console.log;
  console.log = () => {};
  const first = await scenes();
  let more = '';
  if (process.platform === 'linux') {
    const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-mount-')));
    const l = [];
    for (const how of ['linux', 'windows', 'mac']) l.push(await served(how, base));
    fs.rmSync(base, { recursive: true, force: true });
    more = `; ${l.join(', ')} requests to both servers as on Linux, Windows and the Mac`;
  }
  log(`phonemount: ${count} scenes the same, ${first}${more} (seed ${seed})`);
  process.exit(0);
})().catch((e) => die(e));
