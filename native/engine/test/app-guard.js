// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js and who's there: the lock when a phone goes, with its question and its Cancel; a phone that moved away; Lock
// together; the alerts of a battery, of a phone that dropped, and of a command that ended (bin/twindesk-notify in a terminal). The phone and
// the desktop's session (loginctl, gdbus) are made up here.
//   node native/engine/test/app-guard.js [twindesk-engine] [several]   Linux; needs Xvfb and the helper built
'use strict';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), more = process.argv.slice(2), several = more.includes('several');
const exe = more.find((x) => x !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdguard-')), data = path.join(home, 'data'), bin = path.join(home, 'bin'), locks = path.join(home, 'locks'), state = path.join(home, 'session'), said = path.join(home, 'said');
const PORT = several ? 48350 : 48280, SCREEN = several ? ':95' : ':94';
for (const d of [data, bin]) fs.mkdirSync(d);
fs.writeFileSync(locks, ''); fs.writeFileSync(state, 'false'); fs.writeFileSync(said, '');
const put = (name, text) => fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + text, { mode: 0o755 });
put('loginctl', `echo "$@" >> '${locks}'\n`);
put('gdbus', `case "$1 $*" in
monitor*) echo "The name org.freedesktop.login1 is owned by :1.1"; exec tail -n +1 -f '${said}' ;;
*GetSession*) echo "(objectpath '/org/freedesktop/login1/session/_31',)" ;;
*) echo "({'Id': <'1'>, 'Type': <'x11'>, 'Active': <true>, 'CanLock': <true>, 'LockedHint': <$(cat '${state}')>},)" ;;
esac
`);
const locked = () => fs.readFileSync(locks, 'utf8').split('\n').filter((l) => l === 'lock-session').length;
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const PHONE = { id: 'a'.repeat(32), name: 'Pixel', os: 'android', token: 'ab'.repeat(32) }, MAC = { id: 'b'.repeat(32), name: 'Laptop', os: 'win', token: 'cd'.repeat(32) };
// One that comes to us, through a wire that can be cut.
class Guest {
  constructor(who) { this.who = who; this.heard = []; }
  async come() {
    this.wire = net.createServer((c) => { const s = net.connect(PORT, '127.0.0.1'); this.cut = () => { c.destroy(); s.destroy(); }; c.on('error', () => {}).pipe(s).on('error', () => {}).pipe(c); });
    await new Promise((ok) => this.wire.listen(0, '127.0.0.1', ok));
    this.heard = [];
    this.ws = await until('a connection', () => new Promise((ok) => { const s = new WebSocket(`wss://127.0.0.1:${this.wire.address().port}`); s.onopen = () => ok(s); s.onerror = () => ok(null); }));
    this.ws.onmessage = (e) => { const m = JSON.parse(e.data); this.heard.push(m); if (m.t === 'ping') this.say({ t: 'pong', ts: m.ts }); };
    this.say({ t: 'hello', v: 1, ...this.who });
    await this.told('welcomed', (m) => m.t === 'welcome');
    return this;
  }
  say(m) { this.ws.send(JSON.stringify(m)); }
  told(what, fn, ms) { return until(`${what}: ${JSON.stringify(this.heard.slice(-6)).slice(0, 500)}`, () => this.heard.find(fn), ms); }
  gone() { this.cut(); this.wire.close(); }
}

(async () => {
  const now = Date.now(), entry = (d) => ({ id: d.id, name: d.name, os: d.os, tokenHash: hash(d.token), pairedAt: now, lastSeen: now });
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([PHONE, MAC].map(entry)));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: PORT, udpPort: PORT + 1 }, updates: { auto: false }, notifs: { batteryAlerts: true, disconnectAlerts: true } }));
  const x = cp.spawn('Xvfb', [SCREEN, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(700);
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { TWINDESK_SHELL_QUIET: '1', DISPLAY: SCREEN, GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', XDG_SESSION_ID: '1', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent', PATH: `${bin}:${process.env.PATH}` });
  w.answers.cursor = { x: 5, y: 5 };
  const clean = () => { if (w.code === null) w.p.kill('SIGKILL'); x.kill(); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long\n' + w.log.slice(-2500)); clean(); process.exit(2); }, 95000).unref();
  const ask = () => [...w.small.values()].find((s) => /proximity-lock\.html/.test(s.url)), note = (re) => w.notes.find((n) => re.test(n.title)), closed = (n) => w.closedNotes.includes(n.id);
  w.closedNotes = []; const on = w._on.bind(w); w._on = (m) => { if (m.op === 'note.close') w.closedNotes.push(m.id); on(m); };
  const here = () => (w.state.phone && w.state.phone.connected ? 1 : 0);
  const app = () => w.state.app;
  // The question, seen: its page is ready, and it counts.
  const asked = async () => { const s = await until('a question', ask); s.say('proximity-lock:ready'); await until('counted', () => s.said.some((m) => m.c === 'proximity-lock:tick')); return s; };
  let phone = new Guest(PHONE);
  const armed = async () => { phone = await new Guest(PHONE).come(); await sleep(300); };
  try {
    await w.up();
    await step('the switches: what General shows, and what turns them', async () => {
      if (w.state.proximityLockSupported !== true || app().proximityLock || app().proximityLockAway) throw new Error(JSON.stringify([w.state.proximityLockSupported, app()]));
      await w.call('setApp', { proximityLock: true }); if (app().proximityLock) throw new Error('setApp turned it on');
      await w.call('setProximityLock', true); await until('on', () => app().proximityLock && w.state.proximityLockSupported);
      if (!JSON.parse(fs.readFileSync(path.join(data, 'settings.json'))).app.proximityLock) throw new Error('not kept');
    });
    await step('a phone drops: the question, and its Cancel', async () => {
      await armed(); phone.gone();
      const s = await asked();
      s.say('proximity-lock:cancel'); await until('the question gone', () => !ask()); await sleep(300);
      if (locked()) throw new Error('it locked');
    });
    await step('it comes back: nothing is asked any more', async () => { await armed(); phone.gone(); await asked(); await armed(); await until('the question gone', () => !ask()); if (locked()) throw new Error('it locked'); });
    await step('one that says goodbye, or that was let go, asks nothing', async () => {
      phone.ws.close(); await until('it gone', () => !here()); await sleep(400); if (ask()) throw new Error('asked');
      await armed(); await until('it here', here); await w.call('disconnectPhone'); await until('it gone', () => !here()); await sleep(400); if (ask()) throw new Error('asked after Disconnect');
    });
    await step('nor over a lock screen', async () => {
      await armed(); fs.writeFileSync(state, 'true'); phone.gone(); await sleep(700); if (ask()) throw new Error('asked');
      fs.writeFileSync(state, 'false');
    });
    await step('nobody answers: it locks', async () => { await armed(); phone.gone(); await asked(); const at = Date.now(); await until('locked', () => locked() === 1, 17000); if (Date.now() - at < 13000) throw new Error('too soon'); });
    await step('a phone that dropped is told of after 5 s, and not once it’s back', async () => {
      const n = await until('a notification', () => note(/^Pixel disconnected$/), 7000);
      if (!/connects again/.test(n.body)) throw new Error(n.body);
      await armed(); await until('it away', () => closed(n));
    });
    await step('its battery: low, and full', async () => {
      phone.say({ t: 'phone.info', battery: 14, charging: false });
      const low = await until('low', () => note(/battery is low/)); if (low.title !== 'Pixel battery is low' || low.body !== '14% and not charging') throw new Error(JSON.stringify(low));
      phone.say({ t: 'phone.info', battery: 60, charging: true }); phone.say({ t: 'phone.info', battery: 100, charging: true });
      const full = await until('full', () => note(/fully charged/)); if (full.body !== 'Battery is at 100%') throw new Error(JSON.stringify(full));
      await w.call('setNotifs', { batteryAlerts: false });
    });
    await step('it moved away, and is still connected: the question; near again: none', async () => {
      await w.call('setProximityLock', { away: true }); await phone.told('asked to measure', (m) => m.t === 'near.lock' && m.on);
      const near = (is, why) => phone.say({ t: 'near.state', near: is, why, hold: false, screen: true, lock: { near: is, why } });
      phone.say({ t: 'near.want', on: true }); await phone.told('no announcement', (m) => m.t === 'near.key' && m.state === 'none');
      near(true, 'signal'); await until('near', () => JSON.stringify(w.state.phoneState || '').includes('signal'));
      near(false, 'far'); await asked(); near(true, 'signal'); await until('the question gone', () => !ask());
      near(false, 'permission'); await sleep(400); if (ask()) throw new Error('asked for a permission taken away');
      if (locked() !== 1) throw new Error('it locked');
      await w.call('setProximityLock', { away: false }); await w.call('setProximityLock', false); await until('off', () => !app().proximityLock && !app().proximityLockAway);
    });
    await step('a command in a terminal, and the phone hears how it ended', async () => {
      await w.call('setApp', { localApi: true });
      const run = await until('the launcher', () => w.state.localApi && w.state.localApi.notify); if (run !== path.join(data, 'bin/twindesk-notify')) throw new Error(run);
      const go = (...a) => cp.spawnSync(run, a, { encoding: 'utf8', timeout: 8000, input: 'typed' });
      let r = go('--title', 'Early', 'true'); if (!/turn on Task alerts/.test(r.stderr)) throw new Error(JSON.stringify(r)); // no phone wants them
      phone.say({ t: 'task.alert.policy', on: true }); await sleep(200);
      r = go('--title', 'Build', 'sh', '-c', 'read x; echo "$x out"; echo err >&2; exit 3');
      if (r.status !== 3 || r.stdout !== 'typed out\n' || r.stderr !== 'err\n') throw new Error(JSON.stringify(r));
      const m = await phone.told('the alert', (m) => m.t === 'task.alert'); if (m.title !== 'Build' || m.ok !== false) throw new Error(JSON.stringify(m));
      const p = cp.spawn(run, ['sh', '-c', 'kill -INT $$'], { stdio: 'ignore' }), end = await new Promise((ok) => p.on('exit', (c, s) => ok([c, s])));
      if (end[1] !== 'SIGINT') throw new Error('it ended with ' + end);
      const t = cp.spawnSync('script', ['-qec', `'${run}' sh -c 'test -t 0 && test -t 1 && echo a terminal'`, '/dev/null'], { encoding: 'utf8', timeout: 8000 });
      if (!t.error && !/a terminal/.test(t.stdout)) throw new Error('not a terminal there: ' + t.stdout);
      await w.call('setApp', { localApi: false }); await until('off', () => !w.state.localApi.on);
    });
    await step('Lock together: this one locked, the other hears it; and the other way', async () => {
      await w.call('disconnectPhone'); await until('it gone', () => !here());
      const mac = await new Guest(MAC).come(), told = () => mac.heard.filter((m) => m.t === 'lock.now').length;
      const hint = () => fs.appendFileSync(said, "/org/freedesktop/login1/session/_31: org.freedesktop.DBus.Properties.PropertiesChanged ('org.freedesktop.login1.Session', {'LockedHint': <true>}, @as [])\n");
      hint(); await sleep(400); if (told()) throw new Error('told, though it’s off');
      await w.call('setApp', { lockTogether: true });
      await sleep(3000); hint(); await until('the other told', told);
      mac.say({ t: 'lock.now' }); await until('locked', () => locked() === 2);
      await sleep(3100); hint(); await sleep(400); if (told() !== 1) throw new Error('its own lock was sent back');
      mac.ws.close();
    });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  await step('it ends', async () => { const c = await w.quit(); if (c !== 0) throw new Error(`with ${c}`); });
  if (bad) console.log(w.log.slice(-3000));
  clean();
  process.exit(bad ? 1 : 0);
})();
