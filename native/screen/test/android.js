// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's screen (Xvfb, in four colours) shared by the C++ engine with the Android app on an emulator:
// TdPictureTest.kt pairs, looks and taps, this reads what the engine did. After run.sh both, and with both APKs installed.
// node native/screen/test/android.js       what the tablet showed goes into seen/
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const out = path.join(__dirname, '../out');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdandroid-'));
const started = [];
const run = (cmd, args, o) => { const p = cp.spawn(cmd, args, o); started.push(p); return p; };
process.on('exit', () => { for (const p of started) p.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });
const adb = (...a) => cp.spawnSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;

(async () => {
  const x = run('Xvfb', ['-displayfd', '3', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  const { computer, tone } = require('./sound.js')(), pulse = await computer('a');
  pulse.pactl('load-module', 'module-null-sink', 'sink_name=twindesk_cap', 'rate=48000');
  pulse.pactl('load-module', 'module-remap-source', 'master=twindesk_cap.monitor', 'source_name=twindesk_sound', 'source_properties=device.description=TwinDesk-Sound');
  pulse.pactl('set-default-sink', 'twindesk_cap');
  tone(pulse.env);
  const env = { ...process.env, ...pulse.env, DISPLAY: ':' + await new Promise((ok) => x.stdio[3].once('data', (d) => ok(String(d).trim()))) };
  run(path.join(out, 'pixels'), ['paint', '900'], { env, stdio: 'ignore' });
  cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', `${dir}/key.pem`, '-out', `${dir}/cert.pem`, '-days', '3', '-subj', '/CN=t'], { stdio: 'ignore' });
  fs.writeFileSync(`${dir}/fp`, new (require('crypto').X509Certificate)(fs.readFileSync(`${dir}/cert.pem`)).fingerprint256.replace(/:/g, '').toLowerCase());

  const host = run(path.join(out, 'both-test'), ['host', dir, path.join(out, 'tdscreen')], { env });
  const said = [];
  let err = '', port;
  host.stderr.on('data', (d) => { err += d; });
  const listening = new Promise((ok) => require('readline').createInterface({ input: host.stdout }).on('line', (l) => {
    const m = JSON.parse(l);
    said.push(m);
    if (m[0] === 'listening') ok(m[1]);
    if (m[0] === 'request' && m[1]) host.stdin.write('{"op":"respond"}\n');
  }));
  port = await listening;
  host.stdin.write('{"op":"config","sound":"TwinDesk-Sound"}\n');

  adb('logcat', '-c');
  const t = run('adb', ['shell', 'am', 'instrument', '-w', '-e', 'port', String(port), 'com.twindesk.android.preview.test/androidx.test.runner.AndroidJUnitRunner']);
  let test = '';
  t.stdout.on('data', (d) => { test += d; });
  await Promise.race([new Promise((ok) => t.on('close', ok)), new Promise((ok) => setTimeout(ok, 240000))]);
  fs.mkdirSync('seen', { recursive: true });
  adb('pull', '/sdcard/Android/data/com.twindesk.android.preview/files/.', 'seen');
  fs.writeFileSync('seen/logcat.txt', adb('logcat', '-d'));
  fs.writeFileSync('seen/engine.txt', said.map((m) => JSON.stringify(m)).join('\n') + '\n' + err);
  console.log(test.trim());
  for (const f of fs.readdirSync('seen').filter((x) => x.endsWith('.png'))) { // small in the log too
    const small = cp.spawnSync('ffmpeg', ['-v', 'error', '-i', `seen/${f}`, '-vf', 'scale=-1:700', '-q:v', '6', '-f', 'mjpeg', '-'], { maxBuffer: 1 << 26 }).stdout;
    if (small) console.log(`SEEN ${f} ${small.toString('base64')}`);
  }
  console.log(adb('logcat', '-d', '-s', 'TdTest').trim());

  const sent = (type) => said.filter((m) => m[0] === 'sent' && m[1].t === type).length;
  const views = said.filter((m) => m[0] === 'view' && m[1].out && m[1].out.encoded).map((m) => m[1].out);
  if (views.length) { const v = views[views.length - 1]; console.log(`the engine: ${v.codec}, encoded in ${Number(v.encodeMs).toFixed(1)} ms, round trip ${Number(v.rtt).toFixed(1)} ms, ${v.encoded} pictures, ${said.filter((m) => m[0] === 'log').map((m) => m[1]).join(' | ')}`); }
  try {
    assert.match(test, /OK \(1 test\)/);
    assert.ok(sent('tds.offer') >= 1, 'TdStream was never offered');
    assert.strictEqual(sent('rtc2.offer'), 0, 'it went through WebRTC');
    const taps = said.filter((m) => m[0] === 'input' && m[1].t === 'in.md').map((m) => m[1]);
    assert.ok(taps.some((m) => Math.abs(m.x - 0.25) < 0.01 && Math.abs(m.y - 0.75) < 0.01), `the tap: ${JSON.stringify(said.filter((m) => m[0] === 'input').slice(-5))}`);
    console.log('ok   the tablet shows the computer’s screen through TdStream, and its tap lands');
  } catch (e) { console.error('FAIL', e.message); console.error(adb('shell', 'dumpsys', 'activity', 'exit-info', 'com.twindesk.android.preview').split('\n').slice(0, 24).join('\n')); const told = adb('logcat', '-b', 'crash', '-d').trim(), tomb = adb('shell', 'dumpsys', 'dropbox', '--print', 'data_app_native_crash'); console.error(told.split('\n').slice(-60).join('\n')); console.error(tomb.split('\n').slice(0, 90).join('\n')); const end = fs.readFileSync('seen/logcat.txt', 'utf8').split('\n'), died = end.findIndex((l) => /twindesk\S* .*has died|ViewerActivity.*app died/.test(l)); if (died > 0) console.error(end.slice(Math.max(0, died - 90), died + 5).map((l) => l.slice(0, 220)).join('\n')); console.error(adb('logcat', '-b', 'crash,system,main', '-d').split('\n').filter((l) => / (F DEBUG|E AndroidRuntime|F libc|I lowmemorykiller|E chromium|F chromium|I am_crash|I am_kill|W libc)/.test(l) || /lmkd|Fatal signal|has died|Error showing notification|W ActivityManager: (java|Caused|\s+at )/.test(l)).slice(-60).join('\n')); console.error(fs.readFileSync('seen/logcat.txt', 'utf8').split('\n').filter((l) => /ActivityTaskManager|TwinDesk|TdTest|AndroidRuntime|chromium/.test(l)).slice(-60).map((l) => l.slice(0, 260)).join('\n')); console.error(said.slice(-25).map((m) => JSON.stringify(m)).join('\n')); console.error(err.slice(-3000)); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
