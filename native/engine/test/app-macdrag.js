// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Real engines, test window and helper. The helper receives no network messages.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const { Win, until } = require('./app-window.js');
const mac = process.platform === 'darwin', root = path.join(__dirname, '../../..');
const exe = path.join(__dirname, '../out', mac ? 'twindesk-engine' : 'mac-files-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmacdrag-')), app = path.join(home, 'mac');
fs.mkdirSync(app);
for (const name of ['native', 'shared']) fs.symlinkSync(path.join(root, name), path.join(home, name));
for (const name of fs.readdirSync(path.join(root, 'mac'))) fs.symlinkSync(path.join(root, 'mac', name), path.join(app, name));
const helper = path.join(home, mac ? 'mac-helper/.build/release/macshare-helper' : 'linux-helper/bin/macshare-linuxhelper');
fs.mkdirSync(path.dirname(helper), { recursive: true });
fs.copyFileSync(path.join(__dirname, 'mac-drag-helper.js'), helper);
fs.chmodSync(helper, 0o755);
const send = (w, name, ...args) => w.event({ e: 'page', id: w.id, m: JSON.stringify(['send', name, args]) });
const all = [];
function start(port, multi) {
  const data = path.join(home, String(port));
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
    rev: 99, app: { tcpPort: port, udpPort: port + 1, inputProtocol: 'tcp' }, updates: { auto: false }, ui: { setupDone: true },
    files: { acceptDrops: true, dragEdge: true, edgeDrag: true, acceptFromMac: true, dropToMac: true, reveal: false },
    kvm: { pcSide: 'right', mouse: true, keyboard: true, driveOther: true, beDriven: true, linked: true }
  }));
  if (multi) fs.writeFileSync(path.join(data, 'multi.json'), '{"on":true}');
  const w = new Win(exe, app, data, { MACSHARE_PROFILE: data, TD_DRAG_DIR: data, TWINDESK_SHELL_QUIET: '1' });
  w.data = data;
  w.cmds = () => {
    try { return fs.readFileSync(path.join(data, 'commands'), 'utf8').trim().split('\n').map(x => JSON.parse(x)); } catch { return []; }
  };
  w.emit = (...events) => {
    fs.writeFileSync(path.join(data, 'next'), JSON.stringify(events));
    fs.renameSync(path.join(data, 'next'), path.join(data, 'event'));
  };
  w.command = (cmd, after = 0, check = () => true) => until(cmd + ' at ' + port, () => w.cmds().slice(after).find(m => m.cmd === cmd && check(m)), 6000);
  all.push(w);
  return w;
}
async function pair(multi, port) {
  const a = start(port, multi), b = start(port + 10, multi);
  await Promise.all([a.up(), b.up()]);
  if (mac) {
    b.call('pair', '127.0.0.1:' + port);
    const code = await until('pair request', () => a.state.pairing?.code);
    await until('code', () => b.state.guest.pairing?.code === code);
    send(b, 'confirmGuestCode');
    send(a, 'pairRespond', true);
    await until('connected', () => a.state.client && b.state.guest.status.state === 'connected');
  } else {
    await b.call('connectAddress', '127.0.0.1:' + port);
    const code = await until('pair request', () => a.state.pairing?.code);
    await until('code', () => b.state.pairing?.code === code);
    await b.call('confirmCode');
    await a.call('respondPair', true);
    await Promise.all([a, b].map(w => w.command('kvmConfig', 0, m => m.driveOther)));
  }
  const mode = w => (mac ? w.state.input : w.state.kvmState).where;
  async function cross(from, to, action) {
    const c = await from.command('kvmConfig', 0, m => m.driveOther && m.dragFiles);
    const p = path.join(from.data, action), dest = path.join(to.data, action + '-out');
    const bytes = Buffer.alloc(action === 'disconnect' ? 32e6 : 300001, 87);
    fs.mkdirSync(p);
    fs.writeFileSync(path.join(p, 'café'), bytes);
    const there = to.cmds().length, here = from.cmds().length;
    from.emit({ event: 'edge', side: c.side, offset: 0.5, drag: { paths: [p] } });
    const { drag, items } = await to.command('dragStart', there);
    await until('pointer crossed', () => mode(from) === 'driving' && mode(to) === 'driven', 5000);
    assert.deepStrictEqual(items, [{ name: action, dir: true }]);
    const start = { event: 'dragStarted', drag };
    const back = { event: 'return', offset: 0.5 };
    if (action === 'drop') {
      to.emit(start, { event: 'dragEnded', drag, result: 'dropped' }, { event: 'dragWrite', drag, index: 0, path: dest });
      const reply = await to.command('dragWritten', there, m => m.drag === drag);
      assert(!reply.error, reply.error);
      assert(fs.readFileSync(path.join(dest, 'café')).equals(bytes));
      to.emit(back);
    } else if (action === 'back') {
      to.emit(start, { ...back, drag: {} });
      if (!multi) assert.deepStrictEqual((await from.command('dragLocal', here)).paths, [p]);
      await to.command('dragCancel', there);
    } else if (action === 'escape') {
      to.emit(start);
      from.emit({ event: 'ev', ev: { t: 'k.kd', code: 'Escape' } }, { event: 'ev', ev: { t: 'k.ku', code: 'Escape' } });
      await to.command('dragCancel', there);
      to.emit(back);
    } else {
      to.emit(start);
      if (mac) send(b, 'disconnect'); else await b.call('disconnect');
      await to.command('dragCancel', there);
    }
    await until('home', () => mode(a) === 'home' && mode(b) === 'home', 5000);
    console.log('ok', multi ? 'several' : 'one', action, from.data, drag);
  }
  await cross(a, b, 'drop');
  await cross(b, a, 'drop');
  await cross(a, b, 'escape');
  await cross(a, b, 'back');
  await cross(a, b, 'disconnect');
  assert.deepStrictEqual(await Promise.all([a.quit(), b.quit()]), [0, 0]);
}
setTimeout(() => process.exit(2), 90000).unref();
(async () => {
  try { await pair(false, 48610); await pair(true, 48650); }
  catch (e) {
    console.error(e);
    for (const w of all) if (w.code === null) console.error(w.log.slice(-1500), w.state?.input || w.state?.kvmState, w.cmds().slice(-5));
    process.exitCode = 1;
  } finally {
    for (const w of all) if (w.code === null) w.p.kill('SIGKILL');
    fs.rmSync(home, { recursive: true, force: true });
  }
})();
