// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen on a Wayland desktop: Weston without a screen for its monitor, a real PipeWire, and portalstand.cpp as the
// portal. Two engines (both.cpp): one shares through the picker, the other shows it on an X11 screen, read back. How often
// the person is asked is what linux/pcscreen.js is careful about: once until sharing is stopped here.
// node screen/test/portal.js <both-test> <tdscreen> <pixels> <portalstand>
'use strict';

const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const [program, tdscreen, pixels, stand] = process.argv.slice(2).map((p) => path.resolve(p));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const started = [], all = [];
process.on('exit', () => { for (const p of started) p.kill('SIGKILL'); });

function start(file, args, env, piped = 'pipe') {
  const p = cp.spawn(file, args, { env, stdio: ['pipe', piped, 'pipe'] });
  started.push(p);
  p.err = '';
  p.stderr.on('data', (d) => { p.err += d; });
  p.on('error', (e) => { p.err += e; });
  return p;
}
// Says a JSON line at a time.
class Talks {
  constructor(name, file, args, env) {
    this.name = name; this.said = []; this.at = 0; all.push(this);
    this.p = start(file, args, env);
    this.gone = new Promise((ok) => this.p.on('close', (code, signal) => ok(signal || code)));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.said.push(JSON.parse(l)));
  }
  op(op, more) { this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }
  tell(l) { this.p.stdin.write(`${l}\n`); }
  async hear(what, fits, ms = 15000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
      for (; this.at < this.said.length; this.at++) if (fits(this.said[this.at])) return this.said[this.at++];
      if (this.p.exitCode !== null) break;
    }
    throw new Error(`${this.name}: never ${what}\n${this.said.slice(-14).map((x) => JSON.stringify(x)).join('\n')}\n${this.p.err.slice(-3000)}`);
  }
  view(what, fits, ms) { return this.hear(what, (m) => m[0] === 'view' && fits(m[1]), ms).then((m) => m[1]); }
}
async function until(what, fn, ms = 10000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if ((last = await fn()) === true) return;
  throw new Error(`never ${what}: ${JSON.stringify(last)}`);
}
const COLOURS = [[0xc0, 0x20, 0x20], [0x20, 0xa0, 0x40], [0x20, 0x40, 0xc0], [0xd0, 0xc0, 0x20]];

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdportal-'));
  fs.chmodSync(dir, 0o700);
  try {
    // ---- the desktop ----
    const env = { ...process.env, XDG_RUNTIME_DIR: dir, XDG_CONFIG_HOME: dir, XDG_STATE_HOME: dir, HOME: dir, LIBGL_ALWAYS_SOFTWARE: '1', DBUS_SYSTEM_BUS_ADDRESS: `unix:path=${dir}/none` };
    delete env.DISPLAY; delete env.WAYLAND_DISPLAY; delete env.XDG_SESSION_TYPE;
    const bus = start('dbus-daemon', ['--session', '--nofork', '--print-address=1'], env);
    env.DBUS_SESSION_BUS_ADDRESS = String(await new Promise((ok) => bus.stdout.once('data', ok))).trim();
    const pipe = start('pipewire', [], env, 'ignore');
    await until('PipeWire', () => fs.existsSync(`${dir}/pipewire-0`) || pipe.err);
    const weston = start('weston', ['--backend=headless', '--socket=wl', '--width=640', '--height=360', '--scale=2', '--idle-time=0'], env, 'ignore');
    await until('Weston', () => fs.existsSync(`${dir}/wl`) || weston.err.slice(-600));
    const desk = { ...env, XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wl' };
    const portal = new Talks('the portal', stand, [], env);
    await portal.hear('ready', (m) => m[0] === 'ready');

    // Its monitor: in the desktop's own pixels, as Electron's screen module has it.
    const seen = JSON.parse(cp.spawnSync(tdscreen, ['monitors'], { env: desk, encoding: 'utf8' }).stdout).monitors;
    assert.strictEqual(seen.length, 1, JSON.stringify(seen));
    const [m] = seen;
    assert.deepStrictEqual([m.x, m.y, m.w * m.scale, m.h * m.scale, m.scale, m.hz, m.primary, m.internal], [0, 0, m.w * 2, m.h * 2, 2, 60, true, false], JSON.stringify(m));
    assert(m.id && m.label && m.w === 640 && m.h === 360, JSON.stringify(m));

    // ---- shared ----
    const xs = start('Xvfb', ['-displayfd', '1', '-screen', '0', '1280x720x24', '-nolisten', 'tcp'], process.env);
    const display = `:${String(await new Promise((ok) => xs.stdout.once('data', ok))).trim()}`;
    const ssl = cp.spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`, '-days', '3', '-subj', '/CN=t'], { encoding: 'utf8' });
    assert.strictEqual(ssl.status, 0, ssl.stderr);
    fs.writeFileSync(`${dir}/fp`, new (require('crypto').X509Certificate)(fs.readFileSync(`${dir}/cert.pem`)).fingerprint256.replace(/:/g, '').toLowerCase());
    const host = new Talks('Host', program, ['host', dir, tdscreen], desk), guest = new Talks('Guest', program, ['guest', '-', tdscreen], { ...process.env, DISPLAY: display, XDG_SESSION_TYPE: '' });
    const port = (await host.hear('listening', (x) => x[0] === 'listening'))[1];
    guest.op('pair', { port });
    await guest.hear('a code', (x) => x[0] === 'pair' && x[2]);
    await host.hear('a request', (x) => x[0] === 'request');
    host.op('respond'); guest.op('confirm');
    await Promise.all([host, guest].map((c) => c.hear('connected', (x) => x[0] === 'connected')));

    const picture = async (what) => {
      await guest.view(what, (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      await until(`${what}, right`, () => {
        const t = cp.spawnSync(pixels, ['look', 'Host'], { encoding: 'utf8', env: { ...process.env, DISPLAY: display } }).stdout.trim(), [, , ...c] = t.split(' ');
        return (c.length === 4 && c.every((v, k) => COLOURS[k].every((o, i) => Math.abs(o - parseInt(v.slice(i * 2, i * 2 + 2), 16)) < 24))) || t;
      });
    };
    const asked = () => portal.said.filter((x) => x[0] === 'asked').length, restored = () => portal.said.filter((x) => x[0] === 'restored').length;
    const none = (what) => until(what, () => { const l = portal.said.filter((x) => x[0] === 'closed').pop(); return (l && l[1] === 0) || l; });

    // Nobody picks for a while: nothing is lost, and nothing else waits for it.
    portal.tell('wait');
    guest.op('open');
    await portal.hear('asked', (x) => x[0] === 'asked' && x[1] === 'nothing');
    await sleep(1200);
    assert.strictEqual(asked(), 1);
    portal.tell('go');
    await picture('the screen picked');
    assert.deepStrictEqual([asked(), restored()], [1, 0]);
    // A setting, the capture broken, the viewer's Close and Open: without asking.
    host.op('config', { maxHeight: 360 });
    await guest.view('a smaller one', (v) => v.watch.height === 360);
    await picture('the smaller one');
    host.op('config', { maxHeight: 0 });
    await picture('its own size');
    cp.spawnSync('pkill', ['-KILL', '-P', String(host.p.pid), '-f', 'tdscreen share']);
    await guest.view('nothing', (v) => v.watch.state === 'off');
    await picture('it again');
    guest.op('close');
    await guest.view('told it’s off', (v) => v.watch.remote && !v.watch.remote.on);
    await none('its sessions over');
    guest.op('open');
    await picture('it again, opened there');
    assert.strictEqual(asked(), 1);
    assert(restored() >= 4 && restored() <= 6, String(restored()));
    // Through WebRTC too.
    guest.op('disconnect');
    await none('its sessions over');
    host.at = host.said.length;
    guest.op('connect');
    const { session } = (await host.hear('an offer', (x) => x[0] === 'sent' && x[1].t === 'tds.offer'))[1];
    host.op('hear', { m: { t: 'tds.leave', session, why: 'the line didn’t come up' } });
    await host.hear('WebRTC', (x) => x[0] === 'sent' && x[1].t === 'rtc2.offer');
    await picture('it through WebRTC');
    assert.strictEqual(asked(), 1);
    // Stopped here: the next start asks. Dismissed: off, with why, and not asked again by itself.
    host.op('mode', { mode: 'off' });
    await none('its sessions over');
    portal.tell('no');
    host.op('mode', { mode: 'mirror' });
    await host.view('told why', (v) => v.share.error === 'No screen was picked to share' && v.share.status === 'off');
    await sleep(2600); // a try again would have been at 2 s
    assert.strictEqual(asked(), 2);
    portal.tell('yes');
    host.op('mode', { mode: 'mirror' });
    await picture('the screen picked again');
    assert.strictEqual(asked(), 3);
    // Ended in the desktop's own bar: seen here, and there again as today, without a token by asking.
    portal.tell('end');
    await guest.view('nothing', (v) => v.watch.state === 'off');
    await picture('it again after the desktop ended it');
    assert.strictEqual(asked(), 3);
    // The program that holds what was picked is gone, and its tokens with it: it's picked again.
    cp.spawnSync('pkill', ['-KILL', '-P', String(host.p.pid), '-f', 'tdscreen portal']);
    await until('asked again', () => asked() === 4, 15000);
    await picture('it after the picker’s program was gone');
    // Quit in the middle: nothing is left behind, here or in the desktop.
    host.p.stdin.end(); guest.p.stdin.end();
    assert.deepStrictEqual(await Promise.all([host.gone, guest.gone]), [0, 0], host.p.err.slice(-3000) + guest.p.err.slice(-3000));
    await none('its sessions over at the end');

    // A portal of before tokens, and none at all.
    portal.tell('old');
    const alone = new Talks('tdscreen portal', tdscreen, ['portal'], desk);
    alone.op('pick', { n: 7 });
    const [p] = [await alone.hear('picked', () => true)];
    assert(p.n === 7 && /^portal:\d+$/.test(p.id) && p.at, JSON.stringify(p));
    assert.strictEqual(portal.said.filter((x) => x[0] === 'asked').pop()[1], 'nothing');
    alone.tell('{"op":"pick"'); alone.tell('nonsense');
    // Whoever asks its socket for what isn't there is told so.
    const net = require('net'), ask = (text) => new Promise((ok) => { let got = ''; const s = net.connect(`\0${p.at}`, () => s.write(text)); s.on('data', (d) => { got += d; }); s.on('close', () => ok(got)); s.on('error', (e) => ok(String(e))); });
    assert.strictEqual(await ask('portal:99\n'), '{"error":"it has to be picked again"}\n');
    assert(/^(|Error: read ECONNRESET)$/.test(await ask('x'.repeat(100))));
    alone.op('pick', { n: 9, window: true });
    const win = await alone.hear('a single window', (r) => r.n === 9);
    assert(/^portal:window:\d+$/.test(win.id) && win.at && win.name === 'Window', JSON.stringify(win));
    portal.tell('wrong');
    await portal.hear('wrong source mode', (x) => x[0] === 'wrong');
    alone.op('pick', { n: 10, window: true });
    const refused = await alone.hear('a monitor refused', (r) => r.n === 10);
    assert(!refused.id && refused.why, JSON.stringify(refused));
    portal.p.kill();
    await portal.gone;
    alone.op('pick', { n: 8 });
    const q = await alone.hear('told there is none', () => true, 20000);
    assert(q.n === 8 && !q.id && q.why, JSON.stringify(q));
    alone.p.stdin.end();
    assert.strictEqual(await alone.gone, 0, alone.p.err.slice(-3000));
    console.log(`portal: a screen picked, kept, picked again; monitor ${m.id} ${m.w} × ${m.h} at ${m.scale}`);
  } catch (e) {
    e.message += `\n---- ${[...all].map((c) => `${c.name}\n${c.said.slice(-14).map((x) => JSON.stringify(x)).join('\n')}`).join('\n')}`;
    if (process.env.LOOK) console.error(cp.spawnSync('sh', ['-c', process.env.LOOK], { encoding: 'utf8', env: { ...process.env, XDG_RUNTIME_DIR: dir } }).stdout);
    for (const p of started) if (p.err) console.error(path.basename(p.spawnfile), p.err.slice(-1500));
    throw e;
  } finally {
    for (const p of started) p.kill('SIGKILL');
    await sleep(100);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
