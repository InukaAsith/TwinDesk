// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One screen shared start to finish between two engines (both.cpp) on this computer: paired, asked for by the viewer,
// captured, sent through TdStream, shown in the viewer's window and read back from its screen. Both ways round.
// node screen/test/both.js <tds|rtc> <both-test> <tdscreen> [pixels]   Linux: with pixels each has an X11 screen of its own (Xvfb).
'use strict';

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [which, ...files] = process.argv.slice(2);
const [program, tdscreenAt, pixels] = files.map((p) => path.resolve(p));
let tdscreen = ''; // under a name of this run's own, to see whether one is left
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const started = [];
process.on('exit', () => { for (const p of started) p.kill('SIGKILL'); });

const heard = pixels ? require('./sound.js')() : null; // Linux: each with a PulseAudio of its own
const all = [];
class Computer {
  constructor(role, dir, display, env = {}) {
    this.name = role; this.display = display; this.said = []; this.at = 0; this.err = '';
    this.p = cp.spawn(program, [role, dir, tdscreen], { env: { ...process.env, ...(display ? { DISPLAY: display } : {}), ...env } });
    started.push(this.p); all.push(this);
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.gone = new Promise((ok) => this.p.on('close', (code, signal) => ok(signal || code)));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.said.push(JSON.parse(l)));
  }
  op(op, more) { this.p.stdin.write(`${JSON.stringify({ op, ...more })}\n`); }
  // The next thing it says that fits, from where the last one was found.
  async hear(what, fits, ms = 20000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
      for (; this.at < this.said.length; this.at++) if (fits(this.said[this.at])) return this.said[this.at++];
      if (this.p.exitCode !== null) break;
    }
    throw new Error(`${this.name}: never ${what}\n${this.said.slice(-12).map((x) => JSON.stringify(x)).join('\n')}\n${this.err.slice(-3000)}`);
  }
  view(what, fits, ms) { return this.hear(what, (m) => m[0] === 'view' && fits(m[1]), ms).then((m) => m[1]); }
  sent(t, more = () => true) { return this.hear(`sent ${t}`, (m) => m[0] === 'sent' && m[1].t === t && more(m[1])).then((m) => m[1]); }
  children() { // the programs of ours it has running
    return cp.spawnSync('ps', ['-A', '-o', 'ppid=,args='], { encoding: 'utf8' }).stdout.split('\n').map((l) => /^\s*(\d+) (.*)$/.exec(l)).filter((m) => m && Number(m[1]) === this.p.pid && m[2].includes('tdscreen')).map((m) => m[2].split(' ').pop());
  }
  async end() { this.p.stdin.end(); assert.strictEqual(await this.gone, 0, this.err.slice(-4000)); }
}
async function until(what, fn, ms = 10000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if ((last = await fn()) === true) return;
  throw new Error(`never ${what}: ${JSON.stringify(last)}`);
}
const x = (display, ...a) => cp.spawnSync(pixels, a, { encoding: 'utf8', env: { ...process.env, DISPLAY: display } }).stdout.trim();
const COLOURS = [[0xc0, 0x20, 0x20], [0x20, 0xa0, 0x40], [0x20, 0x40, 0xc0], [0xd0, 0xc0, 0x20]];
// The four colours of the shared screen, each in its corner of the viewer's window, below its title bar.
function right(display, name) {
  const t = x(display, 'look', name), [w, h, ...c] = t.split(' ');
  if (c.length !== 4) return t;
  const near = c.every((v, k) => COLOURS[k].every((o, i) => Math.abs(o - parseInt(v.slice(i * 2, i * 2 + 2), 16)) < 24));
  return near && Math.abs(w / (h - 36) - 16 / 9) < 0.05 ? true : t;
}

async function screenOf(size) {
  const p = cp.spawn('Xvfb', ['-displayfd', '3', '-screen', '0', `${size}x24`, '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  started.push(p);
  const n = await new Promise((ok, no) => { p.stdio[3].once('data', (d) => ok(String(d).trim())); p.once('exit', () => no(new Error('no Xvfb'))); });
  return `:${n}`;
}

async function pair(host, guest) {
  const port = (await host.hear('listening', (m) => m[0] === 'listening'))[1];
  guest.op('pair', { port });
  await guest.hear('a code', (m) => m[0] === 'pair' && m[2]);
  await host.hear('a request', (m) => m[0] === 'request');
  host.op('respond'); guest.op('confirm');
  await Promise.all([host.hear('connected', (m) => m[0] === 'connected'), guest.hear('connected', (m) => m[0] === 'connected')]);
}

// from shares, to looks.
// The capture's program is killed, a few times: it goes on by itself, with a picture.
async function breaks(from, to) {
  for (let k = 0; k < (process.env.KILLS || 3); k++) {
    cp.spawnSync('pkill', ['-KILL', '-P', String(from.p.pid), '-f', 'tdscreen share']);
    await to.view('nothing', (v) => v.watch.state === 'off');
    await to.view(`it again (${k})`, (v) => v.watch.state === 'on' && v.in && v.in.fps > 0).catch((e) => {
      throw new Error(`${e.message}\n---- ${from.name}, which shares:\n${from.said.slice(-12).map((x) => JSON.stringify(x)).join('\n')}\n${from.err.slice(-3000)}`);
    });
  }
}

async function share(from, to, title) {
  to.op('open'); // nothing shared yet: it asks for it
  await to.sent('screen.ctl', (m) => m.share === true);
  await from.view('live', (v) => v.share.status === 'live');
  const seen = await to.view('a picture', (v) => v.watch.state === 'on' && v.watch.width > 100);
  if (pixels) await until('the right picture', () => right(to.display, title));
  await to.view('its numbers', (v) => v.in && v.in.fps > 0 && !v.in.refused);
  const out = await from.view('its numbers', (v) => v.out && v.out.encoded > 0);
  console.log(`${from.name} -> ${to.name}: ${seen.watch.width} × ${seen.watch.height} ${out.out.codec}, encoded in ${out.out.encodeMs.toFixed(1)} ms, round trip ${Number(out.out.rtt ?? out.out.rttMs).toFixed(2)} ms`);
  assert.deepStrictEqual(from.children(), ['share']); assert.deepStrictEqual(to.children(), ['view']);

  from.op('config', { maxHeight: 360 }); // a setting: a new stream in the same window
  await to.view('a smaller one', (v) => v.watch.height === 360);
  if (pixels) await until('the right picture again', () => right(to.display, title));
  // Stopped and started by the sharer: the window stays, empty, and has it again.
  from.op('mode', { mode: 'off' });
  await to.view('nothing', (v) => v.watch.state === 'off' && v.window);
  await until('gone', () => from.children().length === 0);
  if (pixels) await until('an empty window', () => (/( 000000){4}$/.test(x(to.display, 'look', title)) ? true : x(to.display, 'look', title)));
  from.op('mode', { mode: 'mirror' });
  await to.view('it again', (v) => v.watch.state === 'on');
  // What came from an earlier session, or isn't what it should be, changes nothing.
  for (const m of [{ t: 'tds.leave', session: 1 }, { t: 'tds.leave' }, { t: 'rtc2.answer', session: 1, sdp: 'v=0' }, { t: 'rtc2.answer', session: 'x' }, { t: 'rtc2.ice', session: 1, candidate: 'x' }, { t: 'rtc.detail', session: 1, height: 1 }, { t: 'tds.answer', session: 'x', port: 1 }, { t: 'tds.answer', port: 70000, session: 3 }]) from.op('hear', { m });
  for (const m of [{ t: 'tds.stop', session: 1 }, { t: 'rtc.offer', session: 'x', sdp: 'v=0' }, { t: 'rtc.offer', session: 5 }, { t: 'rtc.ice', session: 1, candidate: { candidate: 'x' } }, { t: 'tds.offer', session: 9, port: 5, key: 'zz' }, { t: 'tds.offer', session: -1, port: 5, key: '0'.repeat(64) }, { t: 'tds.offer' }]) to.op('hear', { m });
  await sleep(300);
  await to.view('still there', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
  // Closed by its button: the sharing it asked for ends, and both programs with it. (A Mac: by the engine.)
  from.op('config', { maxHeight: 0 });
  if (pixels) x(to.display, 'close', title); else to.op('close');
  await to.sent('screen.policy', (m) => m.accept === false);
  await until('all gone', () => from.children().length + to.children().length === 0);
  from.op('mode', { mode: 'off' });
}

// This computer's sound with its screen: a tone in the sharer's PulseAudio comes out of the viewer's, only when it's asked for.
async function sound(from, to, a, b) {
  const { record, tone, measure } = heard;
  a.pactl('load-module', 'module-null-sink', 'sink_name=twindesk_cap', 'rate=48000');
  a.pactl('load-module', 'module-remap-source', 'master=twindesk_cap.monitor', 'source_name=twindesk_sound', 'source_properties=device.description=TwinDesk-Sound');
  a.pactl('set-default-sink', 'twindesk_cap');
  from.op('config', { sound: 'TwinDesk-Sound' }); // a new stream, now with it
  await to.view('it with sound', (v) => v.watch.state === 'on' && v.watch.audio && v.in && v.in.fps > 0);
  const t = tone(a.env);
  await sleep(1500);
  const out = record(a.env, 'twindesk_cap.monitor'), got = record(b.env, 'spk.monitor');
  await sleep(6000);
  out.stop(); got.stop();
  const [x, y] = [out, got].map(measure), late = y.marks.map((m) => m - x.marks.filter((n) => n < m).pop()).filter((v) => v >= 0).sort((p, q) => p - q);
  console.log(`${which}: the sound with the screen: level ${y.level.toFixed(3)} of ${x.level.toFixed(3)}, off ${(y.off * 100).toFixed(2)}% (as played ${(x.off * 100).toFixed(2)}%), late ${Math.round(late[late.length >> 1])} ms`);
  assert(Math.abs(y.level - x.level) < 0.03 && y.off <= x.off + 0.03 && !y.mono && late.length > 2 && late[late.length >> 1] < 200, 'the sound isn’t what was played');
  to.op('config', { mute: true });
  await sleep(500);
  const none = record(b.env, 'spk.monitor');
  await sleep(1000);
  none.stop();
  assert(measure(none).level < 0.001, 'muted, and still heard');
  to.op('config', { mute: false });
  from.op('config', { sound: '' });
  await to.view('it without', (v) => v.watch.state === 'on' && !v.watch.audio && v.in && v.in.fps > 0);
  await until('nothing plays', () => (b.pactl('list', 'short', 'sink-inputs') === '' ? true : b.pactl('list', 'short', 'sink-inputs')));
  t.stop();
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdboth-'));
  fs.symlinkSync(tdscreenAt, tdscreen = path.join(dir, 'tdscreen'));
  try {
    const ssl = cp.spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`, '-days', '3', '-subj', '/CN=t'], { encoding: 'utf8' });
    assert.strictEqual(ssl.status, 0, ssl.stderr);
    fs.writeFileSync(`${dir}/fp`, new (require('crypto').X509Certificate)(fs.readFileSync(`${dir}/cert.pem`)).fingerprint256.replace(/:/g, '').toLowerCase());
    const a = pixels ? await screenOf('1280x720') : '', b = pixels ? await screenOf('1280x720') : '';
    if (pixels) for (const d of [a, b]) started.push(cp.spawn(pixels, ['paint', '600'], { env: { ...process.env, DISPLAY: d } }));
    const [pa, pb] = heard ? await Promise.all([heard.computer('a'), heard.computer('b')]) : [{}, {}];
    if (which === 'tds') {
      const host = new Computer('host', dir, a, pa.env), guest = new Computer('guest', '-', b, pb.env);
      await pair(host, guest);
      await share(host, guest, 'Host');
      await share(guest, host, 'Guest');

      // The capture breaks: it goes on by itself.
      guest.op('open');
      await guest.view('a picture', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      if (heard) await sound(host, guest, pa, pb);
      await breaks(host, guest);
      // The connection ends, and is there again: so is the picture.
      guest.op('disconnect');
      await guest.view('nothing', (v) => v.watch.state === 'off' && v.window);
      await until('gone', () => host.children().length === 0);
      guest.op('connect');
      await guest.view('it again', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      // A network that lets none of its packets through: WebRTC by itself, until they meet again.
      host.op('mode', { mode: 'off' });
      await guest.view('nothing', (v) => v.watch.state === 'off');
      host.at = host.said.length; // offers of before
      host.op('mode', { mode: 'mirror' });
      const { session } = await host.sent('tds.offer');
      const from = Date.now();
      host.op('hear', { m: { t: 'tds.leave', session, why: 'the line didn’t come up' } });
      await host.sent('rtc2.offer');
      assert(Date.now() - from < 1900, `WebRTC only after ${Date.now() - from} ms`); // not after the wait for a broken capture
      await guest.view('it through WebRTC', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      if (pixels) await until('the right picture through WebRTC', () => right(b, 'Host'));
      guest.op('disconnect');
      await guest.view('nothing', (v) => v.watch.state === 'off');
      guest.op('connect');
      await host.sent('tds.offer');
      await guest.view('it again', (v) => v.watch.state === 'on');
      // Chosen: WebRTC, while it's shared, and TdStream again.
      host.op('config', { webrtc: true });
      await host.sent('rtc2.offer');
      await guest.view('it through WebRTC, as chosen', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      host.op('config', { webrtc: false });
      await host.sent('tds.offer');
      // Chosen where it's watched: the same.
      guest.op('config', { viaRtc: true });
      await host.sent('rtc2.offer');
      await guest.view('it through WebRTC, as the viewer chose', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      guest.op('config', { viaRtc: false });
      await host.sent('tds.offer');
      // A phone's tap: has a text field the keys?
      host.op('hear', { m: { t: 'screen.field', n: 7 } });
      assert((await host.sent('screen.field')).text === true);
      // A line that breaks after it came up gets another try; twice in a minute, and it's WebRTC.
      // (Breaks less than 3 s apart are one: several windows' lines go at once.)
      let broke = 0;
      const breaking = async (next) => {
        await host.view('live', (v) => v.share.status === 'live');
        await guest.view('a picture', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
        await sleep(broke + 3200 - Date.now());
        broke = Date.now();
        const id = host.said.filter((m) => m[0] === 'sent' && m[1].t === 'tds.offer').pop()[1].session;
        host.at = host.said.length;
        host.op('hear', { m: { t: 'tds.leave', session: id, why: 'the other side has gone' } });
        await host.sent(next);
      };
      await breaking('tds.offer');
      await breaking('rtc2.offer');
      await guest.view('it through WebRTC', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      if (pixels) await until('the right picture after breaks', () => right(b, 'Host'));
      // Quit in the middle: nothing is left behind.
      await Promise.all([host.end(), guest.end()]);
    } else {
      // One without TdStream: nothing of it is offered, it goes through WebRTC.
      const old = new Computer('guest', '-', b, pb.env), host2 = new Computer('host', dir, a, pa.env);
      old.op('has', { on: false });
      await pair(host2, old);
      await share(host2, old, 'Host');
      await share(old, host2, 'Guest');
      old.op('open');
      await old.view('a picture', (v) => v.watch.state === 'on' && v.in && v.in.fps > 0);
      if (heard) await sound(host2, old, pa, pb);
      await breaks(host2, old);
      for (const c of [host2, old]) assert(!c.said.some((m) => m[0] === 'sent' && /^tds\./.test(m[1].t)));
      await Promise.all([host2.end(), old.end()]);
    }
    await sleep(2500);
    const left = cp.spawnSync('pgrep', ['-f', `^${tdscreen}`], { encoding: 'utf8' }).stdout.trim();
    assert.strictEqual(left, '', 'a tdscreen is left');
    for (const c of all) for (const l of c.err.split('\n')) if (/^capture: /.test(l)) console.log(`${c.name}: ${l}`);
    console.log(`${which}: both ways well`);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
