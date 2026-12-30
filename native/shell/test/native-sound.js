// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js (native/engine/app.cpp) and a stand-in tablet (tdscreen's viewer, tdsound): this computer's sound with
// its screen, through TdStream and WebRTC; without a screen (Send); the tablet's here (Play), which isn't sent back. On Linux
// each has a PulseAudio of its own and a tone is measured. GitHub's Windows has no speakers: there it's what the two say.
// WS_MODULE=<folder of ws> node native/shell/test/native-sound.js <folder of tdscreen and tdsound> <program> [its arguments]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const WIN = process.platform === 'win32', ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; ; await sleep(20)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const [bin, exe, ...args] = process.argv.slice(2);
const program = (n) => path.resolve(bin, n + (WIN ? '.exe' : ''));
const lines = (p, fn) => require('readline').createInterface({ input: p.stdout }).on('line', (l) => { try { fn(JSON.parse(l)); } catch { /* not ours */ } });

(async () => {
  const kit = WIN ? null : require('../../screen/test/sound.js')(), pc = kit && await kit.computer('pc'), tab = kit && await kit.computer('tab');
  if (tab) { // what the tablet's own apps play, as a source
    tab.pactl('load-module', 'module-null-sink', 'sink_name=apps', 'rate=48000');
    tab.pactl('load-module', 'module-remap-source', 'master=apps.monitor', 'source_name=twindesk_sound', 'source_properties=device.description=TwinDesk-Sound');
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdsnd-')), data = path.join(home, 'TwinDesk 4 Native'), now = Date.now();
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 }, pcScreen: { sound: true }, audio: { send: true, receive: true } }));
  const p = cp.spawn(exe, args, { env: { ...process.env, ...(pc ? { PULSE_SERVER: pc.env.PULSE_SERVER } : {}), APPDATA: home, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0, heard = [], ws, sound = null, view = null;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  const send = (m) => ws.send(JSON.stringify(m)), env = { ...process.env, ...(tab ? { PULSE_SERVER: tab.env.PULSE_SERVER } : {}) };
  const connect = async (tds) => {
    ws = await until('a connection', () => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47820', { rejectUnauthorized: false }); w.on('open', () => ok(w)).on('error', () => ok(null)); }), 60000);
    heard = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      heard.push(m);
      if (m.t === 'ping') send({ t: 'pong', ts: m.ts });
      if (m.t === 'tds.offer' && view) view.tell({ op: 'join', session: m.session, key: m.key, ip: '127.0.0.1', port: m.port }), view.tell({ op: 'audio', on: true, volume: 1 });
      if ((m.t === 'rtc.offer' || m.t === 'rtc.ice') && view) view.tell(m), view.tell({ op: 'audio', on: true, volume: 1 });
      if (/^audio\.(offer|answer|ice|stop)$/.test(m.t) && sound) sound.tell({ ...m, id: 'x' });
    });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN, ...(tds ? { tds: 1 } : {}) });
    await until('a welcome', () => heard.find((m) => m.t === 'welcome'));
  };
  const child = (name, a, on) => {
    const c = cp.spawn(program(name), a, { env, stdio: ['pipe', 'pipe', 'inherit'] }), o = { said: [], tell: (m) => c.stdin.write(JSON.stringify(m) + '\n'), end: () => c.stdin.end() };
    lines(c, (m) => { o.said.push(m); on(m); });
    return o;
  };
  const level = async (at, ms = 2500) => { const r = kit.record(at.env, 'spk.monitor'); await sleep(ms); r.stop(); return kit.measure(r); };
  // The tone is to come out of these speakers, whole.
  const hear = async (at) => {
    if (WIN) return 'said';
    let x;
    await until('heard', async () => (x = await level(at, 400)).level > 0.2);
    await sleep(700), x = await level(at);
    if (Math.abs(x.level - 0.3) > 0.03 || x.off > 0.03) throw new Error(`level ${x.level.toFixed(3)} of 0.3, off ${(x.off * 100).toFixed(1)}%`);
    return `level ${x.level.toFixed(2)} of 0.3, off ${(x.off * 100).toFixed(1)}%`;
  };
  const step = async (what, fn) => { try { console.log(`ok   ${what}, ${await fn()}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}\n     ${heard.map((m) => m.t).join(' ').slice(-600)}`); } };
  try {
    let t = kit && kit.tone(pc.env);
    for (const tds of [true, false]) {
      await connect(tds);
      await step(`the computer’s sound with its screen, through ${tds ? 'TdStream' : 'WebRTC'}`, async () => {
        view = child('tdscreen', ['view'], (m) => {
          if (m.say === 'ready') send({ t: 'tds.answer', session: m.session, port: m.port });
          if (m.t === 'rtc.answer' || m.t === 'rtc.ice') send(m);
        });
        await until('the viewer’s window', () => view.said.find((m) => m.what === 'shown'));
        send({ t: 'screen.policy', accept: true, width: 1280, height: 800 }), send({ t: 'screen.ctl', share: true, mode: 'mirror' });
        const o = await until('an offer', () => heard.find((m) => m.t === (tds ? 'tds.offer' : 'rtc.offer')));
        if (tds ? o.audio !== true : !/m=audio/.test(o.sdp)) throw new Error('it has no sound');
        await until('a picture', () => view.said.find((m) => m.say === 'showing' || (m.say === 'stats' && m.width && m.fps)));
        return hear(tab);
      });
      send({ t: 'screen.ctl', share: false }), await sleep(300), view.end(), view = null, ws.terminate(), await sleep(300);
    }
    await connect(false);
    sound = child('tdsound', [], (m) => { if (m.t) send({ ...m, id: undefined }); });
    sound.tell({ t: 'open', id: 'x' });
    await until('the tablet’s sound', () => sound.said.find((m) => m.ready));
    sound.tell({ t: 'route', id: 'x', outs: null, sync: 0, volume: 1, buffer: 0 });
    await step('Send: without a screen', async () => {
      send({ t: 'audio.policy', accept: true });
      await until('an offer', () => heard.find((m) => m.t === 'audio.offer')), await until('playing', () => sound.said.find((m) => m.receiving));
      return hear(tab);
    });
    if (t) t.stop();
    t = kit && kit.tone({ ...tab.env, PULSE_SINK: 'apps' });
    await step('Play: the tablet’s sound here', async () => {
      const policy = heard.filter((m) => m.t === 'audio.policy').pop();
      if (!policy || policy.accept !== true) throw new Error('it isn’t wanted');
      sound.tell({ t: 'start-send', id: 'x', session: 1, label: WIN ? 'own' : 'TwinDesk-Sound' });
      await until('an answer', () => heard.find((m) => m.t === 'audio.answer'));
      return hear(pc);
    });
    if (kit) await step('and it isn’t sent back', async () => { const x = await level(tab); if (x.level > 0.01) throw new Error(`level ${x.level.toFixed(3)}`); return 'nothing is heard'; });
    if (t) t.stop();
    ws.terminate(), sound.end();
    if (kit) await step('gone: the speakers are as they were', async () => {
      await until('its sinks unloaded', () => !/twindesk/.test(pc.pactl('list', 'short', 'sinks')));
      if (pc.pactl('get-default-sink') !== 'spk') throw new Error(pc.pactl('get-default-sink'));
      return 'nothing is left';
    });
  } catch (e) { bad++; console.log('FAIL', e.stack); }
  if (bad) console.log(log.split('\n').slice(-50).join('\n'));
  if (WIN) cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); else p.kill('SIGTERM');
  await sleep(500);
  process.exit(bad ? 1 : 0);
})();
