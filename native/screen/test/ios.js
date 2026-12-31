// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This Mac's screen, in four colours, shared by the C++ engine with the iPhone app in a simulator: ios/tests/TdPictureTest.swift
// pairs, looks and taps, this reads what the engine and the app say. After run.sh both, paint and the app built for testing (tdstream.yml).
// node native/screen/test/ios.js <xctestrun> [device, a regular expression …]       what they showed goes into seen/
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [xctestrun, ...names] = process.argv.slice(2);
const out = path.join(__dirname, '../out');
const started = [];
const run = (cmd, args, o) => { const p = cp.spawn(cmd, args, o); started.push(p); return p; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdios-'));
process.on('exit', () => { for (const p of started) p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
const sim = (...a) => cp.spawnSync('xcrun', ['simctl', ...a], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
const lines = (p, fn) => require('readline').createInterface({ input: p.stdout }).on('line', fn);
const seen = path.resolve('seen');

async function look(device, size, address) {
  const to = path.join(seen, device.name.replace(/\W+/g, '-'));
  fs.mkdirSync(to, { recursive: true });
  const host = run(path.join(out, 'both-test'), ['host', dir, path.join(out, 'tdscreen')]);
  const said = [];
  let err = '';
  host.stderr.on('data', (d) => { err += d; });
  const port = await new Promise((ok) => lines(host, (l) => {
    const m = JSON.parse(l);
    said.push(m);
    if (m[0] === 'listening') ok(m[1]);
    if (m[0] === 'request' && m[1]) host.stdin.write('{"op":"respond"}\n');
  }));
  host.stdin.write(`${JSON.stringify({ op: 'config', sound: String(process.pid) })}\n`);
  sim('boot', device.udid); sim('bootstatus', device.udid, '-b');
  let log = '';
  const reader = run('xcrun', ['simctl', 'spawn', device.udid, 'log', 'stream', '--style', 'compact', '--predicate', 'process == "TwinDesk" AND (eventMessage CONTAINS "TwinDesk:" OR eventMessage CONTAINS "TdTest")']);
  reader.stdout.on('data', (d) => { log += d; });
  const t = run('xcodebuild', ['test-without-building', '-xctestrun', xctestrun, '-destination', `id=${device.udid}`, '-resultBundlePath', path.join(dir, `${device.udid}.xcresult`)],
    { env: { ...process.env, TEST_RUNNER_TD_HOST: `${address}:${port}`, TEST_RUNNER_TD_SIZE: size, TEST_RUNNER_TD_SEEN: to } });
  let test = '';
  for (const s of [t.stdout, t.stderr]) s.on('data', (d) => { test += d; });
  await Promise.race([new Promise((ok) => t.on('close', ok)), new Promise((ok) => setTimeout(ok, 600000))]);
  reader.kill(); host.kill();
  fs.writeFileSync(`${to}/log.txt`, log);
  fs.writeFileSync(`${to}/xcodebuild.txt`, test);
  fs.writeFileSync(`${to}/engine.txt`, `${said.map((m) => JSON.stringify(m)).join('\n')}\n${err}`);
  for (const f of fs.readdirSync(to).filter((x) => x.endsWith('.png'))) { // small in the log too
    cp.spawnSync('sips', ['-Z', '700', '-s', 'format', 'jpeg', '-s', 'formatOptions', '40', `${to}/${f}`, '--out', `${dir}/small.jpg`]);
    console.log(`SEEN ${path.basename(to)}/${f} ${fs.readFileSync(`${dir}/small.jpg`).toString('base64')}`);
  }
  const shown = [...log.matchAll(/TdTest (\d+) (\d+x\d+) pictures (\d+) refused (\d+) bytes (\d+) sounds (\d+) loud (\d+)/g)].map((m) => ({ session: +m[1], size: m[2], pictures: +m[3], refused: +m[4], sounds: +m[6], loud: +m[7] }));
  const sent = (type) => said.filter((m) => m[0] === 'sent' && m[1].t === type).length;
  const views = said.filter((m) => m[0] === 'view' && m[1].out && m[1].out.encoded).map((m) => m[1].out);
  if (views.length) { const v = views[views.length - 1]; console.log(`the engine: ${v.codec}, encoded in ${Number(v.encodeMs).toFixed(1)} ms, round trip ${Number(v.rtt).toFixed(1)} ms, ${v.encoded} pictures, ${said.filter((m) => m[0] === 'log').map((m) => m[1]).join(' | ')}`); }
  for (const id of new Set(shown.map((x) => x.session))) { const s = shown.filter((x) => x.session === id), l = s[s.length - 1]; console.log(`${device.name}, session ${id}: ${l.size}, ${l.pictures} pictures, ${l.refused} refused, ${l.sounds} packets of sound, loudest ${Math.max(...s.map((x) => x.loud))}`); }
  try {
    assert.match(test, /Executed 1 test, with 0 failures/);
    assert.ok(sent('tds.offer') >= 2, 'TdStream was not offered twice');
    assert.strictEqual(sent('rtc2.offer'), 0, 'it went through WebRTC');
    const taps = said.filter((m) => m[0] === 'input' && m[1].t === 'in.md').map((m) => m[1]);
    assert.ok(taps.some((m) => Math.abs(m.x - 0.25) < 0.02 && Math.abs(m.y - 0.75) < 0.02), `the tap: ${JSON.stringify(said.filter((m) => m[0] === 'input').slice(-5))}`);
    const first = shown.filter((x) => x.session === shown[0].session), last = shown.filter((x) => x.session === shown[shown.length - 1].session);
    assert.ok(first.every((x) => x.loud === 0), 'heard with Sound off');
    assert.ok(last[last.length - 1].pictures > 20, 'it stood still');
    if (process.env.TONE) assert.ok(last.some((x) => x.loud >= 15), `the tone was not heard: ${JSON.stringify(last.slice(-4))}`);
    console.log(`ok   ${device.name} shows the computer’s screen through TdStream, and its tap lands`);
    return true;
  } catch (e) {
    console.error(`FAIL ${device.name}: ${e.message}`);
    console.error(test.split('\n').filter((l) => /error|failed|Failing|t = /.test(l)).slice(-40).join('\n'));
    console.error(said.filter((m) => m[0] !== 'view').slice(-25).map((m) => JSON.stringify(m)).join('\n')); console.error(err.slice(-3000)); console.error(log.split('\n').slice(-30).join('\n'));
    return false;
  } finally { sim('shutdown', device.udid); }
}

(async () => {
  // Not 127.0.0.1: that's the cable to the app, and the cable carries no UDP.
  const address = Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal).address;
  cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`, '-days', '3', '-subj', '/CN=t'], { stdio: 'ignore' });
  fs.writeFileSync(`${dir}/fp`, new (require('crypto').X509Certificate)(fs.readFileSync(`${dir}/cert.pem`)).fingerprint256.replace(/:/g, '').toLowerCase());
  const size = await new Promise((ok) => lines(run(path.join(out, 'paint'), []), ok));
  console.log(`this Mac's screen: ${size}, at ${address}`);
  // A tone all along, by a program that isn't TwinDesk's (soundreal's second copy plays for five seconds).
  if (process.env.TONE) (function tone() { run(process.env.TONE, ['440'], { stdio: 'ignore' }).on('close', () => setTimeout(tone, 1)); })();
  const all = Object.values(JSON.parse(sim('list', 'devices', 'available', '-j')).devices).flat();
  let ok = true;
  for (const n of names) {
    const d = all.filter((x) => new RegExp(`^${n}$`).test(x.name)).pop();
    if (!d) { console.log(`no ${n} here: ${all.map((x) => x.name).join(', ')}`); ok = false; continue; }
    ok = await look(d, size, address) && ok;
  }
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
