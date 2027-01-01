// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two of TwinDesk without Node.js on one computer: one connects to the other, they pair with a code, each shows the other its
// screen, a click there arrives, the clipboard's and the Deck's words are there; let go of, connected again, forgotten.
//   node native/engine/test/app-pair.js [twindesk-engine]   on Linux: needs Xvfb, ffplay (something that moves), native/screen and the helper built
'use strict';
const cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), WINDOWS = process.platform === 'win32';
const exe = process.argv[2] || path.join(ROOT, 'native/engine/out/twindesk-engine' + (WINDOWS ? '.exe' : '')), app = path.join(ROOT, WINDOWS ? 'windows' : 'linux');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdpair-')), screens = [];
let bad = 0;
const player = path.join(home, 'bin'); // a player that plays nothing, till it's stopped
fs.mkdirSync(player); for (const p of ['pw-play', 'paplay']) fs.writeFileSync(path.join(player, p), '#!/bin/sh\nexec sleep 30\n', { mode: 0o755 });
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); return true; } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); return false; } };
const start = (name, port, display) => {
  const data = path.join(home, name), env = { TWINDESK_SHELL_QUIET: '1', ...(WINDOWS ? {} : { PATH: player + ':' + process.env.PATH }) };
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: true, mode: 'instant' }, pcScreen: { codec: 'h264' } }));
  if (!WINDOWS) { screens.push(cp.spawn('Xvfb', [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' })); env.DISPLAY = display; env.GDK_BACKEND = 'x11'; env.WAYLAND_DISPLAY = ''; env.XDG_SESSION_TYPE = 'x11'; }
  return (more) => new Win(exe, app, data, { ...env, ...more });
};

const at = (w) => (WINDOWS ? w.state.session : w.state.peerSession); // Linux's `session` is the desktop's too
(async () => {
  const makeA = start('a', 47860, ':91'), makeB = start('b', 47870, ':92');
  await sleep(1500);
  // A's desktop session: what's shown there goes to B. (B has none: its own would be the same one's.)
  const bus = !WINDOWS && cp.spawnSync('dbus-daemon', ['--session', '--fork', '--print-address=1', '--print-pid=1'], { encoding: 'utf8' });
  const [address, busPid] = bus ? (bus.stdout || '').trim().split('\n') : [];
  const a = makeA(address ? { DBUS_SESSION_BUS_ADDRESS: address } : {}), image = path.join(home, 'My.AppImage'); fs.writeFileSync(image, ''); const b = makeB({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere', APPIMAGE: image });
  const say = () => { for (const [n, w] of [['A', a], ['B', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-45).join('\n')); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); process.exit(2); }, 110000).unref();
  try {
    await Promise.all([a.up(), b.up()]);
    console.log('ok   both are up');
    await step('they pair, each showing the same code', async () => {
      b.call('connectAddress', '127.0.0.1:47860');
      const ask = await until('a request', () => a.state.pairing && a.state.pairing.phase === 'request' && a.state.pairing);
      const code = await until('the code there', () => b.state.pairing && b.state.pairing.code);
      if (!ask.code || code !== ask.code) throw new Error(`"${ask.code}" here, "${code}" there`);
      await b.call('confirmCode'); await a.call('respondPair', true);
      await until('connected', () => at(a) && at(b));
      if (at(a).role !== 'host' || at(b).role !== 'guest') throw new Error(JSON.stringify([at(a), at(b)]));
    });
    await step('a two-way switch, flipped here: there too, and back', async () => {
      await a.call('setClipboard', { send: false }); await until('off there', () => b.state.clipboard.receive === false);
      await b.call('setFiles', { acceptFromMac: false }); await until('off here', () => a.state.files.dropToMac === false);
      await Promise.all([b.call('setClipboard', { receive: true }), a.call('setFiles', { dropToMac: true })]); // on both at once: neither gets lost
      await until('as before', () => a.state.clipboard.send && b.state.files.acceptFromMac);
      if (b.state.clipboard.send !== true || a.state.pairSync !== undefined) throw new Error(JSON.stringify([b.state.clipboard, a.state.pairSync]));
    });
    await step('a controller here, shared with the other: offered there, taken back', async () => {
      await until('it can go there', () => a.state.pads.devices.some((d) => d.id === at(a).id && d.connected));
      await a.call('setPads', { on: true, share: true, pad: 'p1', padName: 'My Pad', to: [at(a).id] });
      await until('offered', () => b.state.pads.offers.some((o) => o.name === 'My Pad' && o.from === at(b).id));
      await b.call('setPads', { on: true, receive: true, from: at(b).id });
      await until('it plays there, or why it can’t', () => { a.event({ e: 'page', id: a.id, m: JSON.stringify(['send', 'padState', [{ b: Date.now() & 1, lx: 0.5, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 }]]) }); const p = b.state.pads; return p.playing === at(b).id || p.message; });
      await a.call('setPads', { share: false }); await until('taken back', () => !b.state.pads.offers.length);
    });
    await step('Overview’s controls: what the other can do; it rings there until Stop there', async () => {
      const c = await until('it says: ' + JSON.stringify(b.state.peerCtl), () => b.state.peerCtl && a.state.peerCtl && b.state.peerCtl);
      if (!c.can || !c.appCheck || c.appCheck.older || c.appCheck.missing.length || b.state.phone.ctl) throw new Error(JSON.stringify(c));
      if (WINDOWS) return;
      await b.call('deviceDo', { do: 'ring' });
      const n = await until('its notification', () => a.notes.find((x) => x.title === 'Ringing'));
      await until('ringing, seen here', () => b.state.peerCtl.ringing === true);
      a.event({ e: 'note', id: n.id, what: 'action', index: 0 });
      await until('stopped, seen here', () => b.state.peerCtl.ringing === false);
    });
    for (const [from, to, n] of [[a, b, 'the one connected to'], [b, a, 'the one that connects']])
      await step(`the screen of ${n}`, async () => {
        // Something that moves on it, over the window that showed the other's: that one stays till it's closed.
        if (!WINDOWS) screens.push(cp.spawn('ffplay', ['-loglevel', 'quiet', '-an', '-f', 'lavfi', 'testsrc=size=640x480:rate=60'], { stdio: 'ignore', env: { ...process.env, SDL_VIDEODRIVER: 'x11', DISPLAY: from === a ? ':91' : ':92' } }).on('error', () => {}));
        await from.call('setPcScreenMode', 'mirror');
        await until('a picture: ' + JSON.stringify([from.state.pcScreen, to.state.stream]).slice(0, 700), () => to.state.stream.state === 'on' && to.state.stream.width > 0 && to.state.stream.stats, 25000);
        await sleep(3000);
        const seen = to.state.stream;
        if (!WINDOWS && !(seen.stats.fps > 5)) throw new Error('it stands still: ' + JSON.stringify([seen.stats, from.state.pcScreen.stats]));
        await from.call('setPcScreenMode', 'off');
        await until('gone', () => to.state.stream.state === 'off');
        return `${seen.width}x${seen.height}, ${seen.stats.fps} pictures a second`;
      });
    if (address) await step('a notification here shows there, the system’s and then ours, with its code', async () => {
      const show = (title, body) => cp.spawnSync('gdbus', ['call', '--address', address, '--dest', 'org.freedesktop.Notifications', '--object-path', '/org/freedesktop/Notifications', '--method', 'org.freedesktop.Notifications.Notify', 'Mail', '0', '', title, body, '[]', '{}', '5000']);
      await b.call('setNotifs', { receive: true }); await a.call('setNotifs', { send: true });
      await until('read there', () => a.state.notifs.peerAccepts && a.state.notifs.readable === true);
      await sleep(500); show('Hello', 'From here');
      await until('shown', () => b.notes.some((n) => n.title === 'Hello' && /Mail/.test(n.body) && n.icon));
      await b.call('setNotifs', { style: 'twindesk' });
      await until('told', () => b.state.notifs.style === 'twindesk');
      show('Bank', 'Your code is 482913');
      const pop = await until('its window', () => [...b.small.values()].find((w) => /notifpop\.html\?language=en/.test(w.url)));
      const v = await pop.ask('notifpop:get');
      if (v.title !== 'Bank' || v.code !== '482913') throw new Error(JSON.stringify(v));
      pop.say('notifpop:size', 140); await until('there', () => pop.did.some((m) => m.op === 'win.show' && m.on));
      pop.say('notifpop:close'); await until('closed', () => pop.gone);
      // As a pill at the top, which a plugin hears of (ctx.window.pill).
      const dir = path.join(home, 'pill'); fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'twindesk-plugin.json'), JSON.stringify({ id: 'pill', name: 'Pill', version: '1.0.0', description: 'x', author: 'x', license: 'MIT', engines: { api: 1, twindesk: '>=3.0.0' }, main: 'main.js', needs: ['window'] }));
      fs.writeFileSync(path.join(dir, 'main.js'), "exports.activate = (ctx) => { ctx.log('pill at first', ctx.window.pill()); ctx.window.pill((on) => ctx.log('pill now', on, ctx.window.pill())); };");
      await b.call('plugins', { do: 'open', known: [], accent: '#0a84ff', icons: {} }); const pw = await until('the Plugins window', () => [...b.small.values()].find((w) => w.url.includes('plugins-window.html')));
      await pw.ask('plugins', { do: 'allowManual', on: true }); b.answers.dialog = [path.join(dir, 'twindesk-plugin.json')]; await pw.ask('plugins', { do: 'manual' }); await pw.ask('plugins', { do: 'set', id: 'pill', on: true });
      await until('it on', () => /pill at first false/.test(b.log));
      await b.call('setNotifs', { look: 'capsule' }); await until('told', () => b.state.notifs.look === 'capsule'); show('Pill', 'Here');
      const pill = await until('the pill', () => [...b.small.values()].find((w) => /notifpop\.html\?.*look=capsule/.test(w.url))); await until('the plugin told', () => /pill now true true/.test(b.log));
      pill.say('notifpop:close'); await until('the plugin told it went', () => /pill now false false/.test(b.log));
      await until('all three kept', () => b.state.notifs.history.length === 3);
      await b.call('clearNotifHistory'); await until('cleared', () => !b.state.notifs.history.length);
    });
    await step('TwinDesk Drive: a file here is there, and gone there it’s gone here; a shared folder is offered', async () => {
      const dirs = [a, b].map((w, k) => path.join(home, 'drive' + k));
      for (const [k, w] of [a, b].entries()) { fs.mkdirSync(dirs[k]); w.answers.dialog = [dirs[k]]; await w.call('pickDriveFolder'); await w.call('setDrive', true); }
      await until('both on', () => a.state.drive.on && b.state.drive.on && a.state.drive.folder === dirs[0] && a.state.drive.computers.length === 1);
      const big = require('crypto').randomBytes(3e6), read = (f) => { try { return fs.readFileSync(f); } catch (_) { return null; } };
      fs.mkdirSync(path.join(dirs[0], 'sub')); fs.writeFileSync(path.join(dirs[0], 'sub', 'big.bin'), big); fs.writeFileSync(path.join(dirs[1], 'back.txt'), 'from b');
      await until('it there: ' + JSON.stringify([a.state.drive, b.state.drive]).slice(0, 900), () => { const x = read(path.join(dirs[1], 'sub', 'big.bin')); return x && x.equals(big) && String(read(path.join(dirs[0], 'back.txt'))) === 'from b'; }, 30000);
      const more = path.join(home, 'shared'); fs.mkdirSync(more); a.answers.dialog = [more];
      await a.call('folderAdd'); await until('the sheet', () => a.state.folders.sheet && a.state.folders.sheet.path === more);
      await a.call('folderShare', { path: more, devices: 'all' });
      const o = await until('offered: ' + JSON.stringify(b.state.folders).slice(0, 400), () => b.state.drive.offers[0]); if (o.name !== 'shared') throw new Error(JSON.stringify(o));
      for (const w of [a, b]) await w.call('setDrive', false);
      await until('its own list', () => a.state.drive.folders.length);
      await a.call('folderRemove', a.state.drive.folders[0].id);
      await until('off', () => !a.state.drive.on && !b.state.drive.on && !a.state.drive.folders.length);
    });
    await step('the camera: A shares it, B sees it, and the picture is on B’s page; the switch off, both windows gone', async () => {
      const small = (w, page) => [...w.small.values()].find((x) => x.url.includes(page)), heard = (x, t) => x.said.filter((m) => m.c === 'cam:in' && m.a[0].t === t).pop();
      const pic = (w) => w.said.filter((m) => m.c === 'vcam:preview').length, jpeg = Buffer.from('not really a jpeg').toString('base64');
      for (const w of [a, b]) await w.call('camera', { do: 'on', on: true });
      await until('on, not shared', () => a.state.camera.on && b.state.camera.connected && !b.state.camera.peerShares && b.state.vcam.checked);
      await a.call('camera', { do: 'share', on: true }); await until('shared', () => a.state.camera.share && b.state.camera.peerShares);
      await b.call('camera', { do: 'view', show: true });
      const view = await until('B’s window', () => small(b, 'camera-view')), send = await until('A’s window', () => small(a, 'camera-send'));
      send.say('cam:out', { t: 'ready' }); view.say('cam:out', { t: 'ready' }); view.say('vcam:hello');
      await until('A’s camera asked to start', () => heard(send, 'start'));
      send.say('cam:out', { t: 'offer', sdp: 'offer!' }); await until('the offer', () => heard(view, 'offer') && heard(view, 'offer').a[0].sdp === 'offer!');
      view.say('cam:out', { t: 'answer', sdp: 'answer!' }); await until('the answer', () => heard(send, 'answer') && heard(send, 'answer').a[0].sdp === 'answer!');
      send.say('cam:out', { t: 'status', status: 'live' }); view.say('cam:out', { t: 'live' });
      await until('live: ' + JSON.stringify([a.state.camera, b.state.camera]), () => a.state.camera.sendLive && b.state.camera.viewStatus === 'live' && b.state.camera.viewShown);
      await until('what to do with the picture', () => view.said.some((m) => m.c === 'vcam:set' && m.a[0].vcam === false));
      view.say('vcam:preview', { $b: jpeg });
      await until('the picture on the page', () => pic(b) === 1 && b.said.find((m) => m.c === 'vcam:preview').a[0].$b === jpeg && b.state.vcam.picture);
      await b.call('camera', { do: 'rotate' }); await until('turned', () => view.said.some((m) => m.c === 'vcam:set' && m.a[0].rotate === 90) && b.state.vcam.rotate === 90);
      const frame = Buffer.alloc(1280 * 720 * 3 / 2, 7).toString('base64'), at = Date.now();
      let slow = 0; // with every picture coming, what's asked of the main thread is answered at once
      for (let k = 0; k < 30; k++) { view.say('vcam:frame', { $b: frame }); const t = Date.now(); await b.call('camera', { do: 'mirror', on: k % 2 === 0 }); slow = Math.max(slow, Date.now() - t); await sleep(Math.max(0, at + k * 33 - Date.now())); }
      view.win.event({ e: 'close', id: view.id }); await until('only hidden', () => !b.state.camera.viewShown && b.state.camera.viewing);
      await b.call('camera', { do: 'on', on: false }); await until('off', () => view.gone && !b.state.camera.viewing && !a.state.camera.sending && heard(send, 'stop'));
      await a.call('camera', { do: 'on', on: false });
      return `asked while pictures came: ${slow} ms at most`;
    });
    await step('let go of, and connected again', async () => {
      await b.call('disconnect'); await until('gone', () => !at(a) && !at(b));
      await b.call('connectAgain'); await until('back', () => at(a) && at(b));
    });
    await step('forgotten here: gone there', async () => { await b.call('forget'); await until('gone', () => !at(a) && !at(b) && !b.state.paired); });
    await step('the Deck’s page', async () => {
      if (!a.state.deck || !a.state.deck.on) throw new Error('its state: ' + JSON.stringify(a.state.deck));
      const apps = await a.call('deckApps'), st = await a.call('deckState', false), obs = await a.call('deckObs'), hub = await a.call('deckGitHub', undefined);
      if (!Array.isArray(apps) || typeof st !== 'object' || !obs.port || hub.hasToken !== false) throw new Error(JSON.stringify([apps, st, obs, hub]));
      const r = await a.call('deckRun', { k: 'url', url: 'example.com' });
      if (!r.ok || !a.opened.includes('https://example.com/')) throw new Error(JSON.stringify([r, a.opened]));
      await a.call('deckOn', false); await until('off', () => a.state.deck.on === false);
      return `${apps.length} apps`;
    });
    await step('looking for a new version', async () => {
      if (a.state.updates.current !== a.state.version || a.state.updates.canInstall) throw new Error(JSON.stringify(a.state.updates));
      if (!WINDOWS && !b.state.updates.canInstall) throw new Error('an AppImage: ' + JSON.stringify(b.state.updates));
      await a.call('checkUpdates'); await until('an answer', () => !a.state.updates.checking && (a.state.updates.checkedAt || a.state.updates.error));
      return a.state.updates.error || `the latest is ${a.state.updates.latest}`;
    });
    await step('they quit', async () => { const c = await Promise.all([a.quit(), b.quit()]); if (c.some((x) => x !== 0)) throw new Error(JSON.stringify(c)); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) say();
  for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL');
  for (const s of screens) s.kill();
  if (busPid) try { process.kill(Number(busPid)); } catch (_) { /* gone */ }
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
