// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What asks the system's own tools, between two of TwinDesk without Node.js: a folder shared here and connected there, a terminal over
// SSH, and TwinDesk iPhone's signing with an iPhone in the session. The tools (pkexec, gio, ssh-keygen, the terminal) are made up.
//   node native/engine/test/app-tools.js [twindesk-engine] [several]   needs Xvfb and openssl
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), several = process.argv.includes('several'), exe = process.argv.slice(2).find((x) => x !== 'several') || path.join(ROOT, 'native/engine/out/twindesk-engine');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdtools-')), did = path.join(home, 'did'), bin = path.join(home, 'bin'), others = [];
let bad = 0;
const step = async (what, fn) => { const at = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || Date.now() - at + ' ms'}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
const tool = (name, sh) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${did}"\n${sh}\n`, { mode: 0o755 });
const ran = (re) => fs.existsSync(did) && fs.readFileSync(did, 'utf8').split('\n').find((l) => re.test(l));
const PHONE = { id: 'f'.repeat(32), name: 'Ana’s iPhone', token: 'ab'.repeat(32) };

const start = (name, port) => {
  const data = path.join(home, name), house = path.join(home, name + '-home');
  for (const d of [data, house]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: port, udpPort: port + 1 }, updates: { auto: false }, clipboard: { enabled: false }, files: { mountMac: true },
    terminal: { enabled: true, allowMac: true } }));
  if (name === 'a') fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: PHONE.id, name: PHONE.name, os: 'ios', tokenHash: crypto.createHash('sha256').update(PHONE.token).digest('hex'), pairedAt: Date.now(), lastSeen: Date.now() }]));
  if (several) fs.writeFileSync(path.join(data, 'multi.json'), JSON.stringify({ on: true }));
  const w = new Win(exe, path.join(ROOT, 'linux'), data, { PATH: `${bin}:${process.env.PATH}`, HOME: house, USER: 'ann', TWINDESK_SHELL_QUIET: '1', DISPLAY: ':97', GDK_BACKEND: 'x11', WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nowhere' });
  return Object.assign(w, { house, data, port });
};

(async () => {
  fs.mkdirSync(bin);
  tool('pkexec', 'exit 0'); tool('systemctl', 'exit 0'); tool('x-terminal-emulator', 'exit 0');
  tool('ssh-keygen', 'while [ $# -gt 1 ]; do [ "$1" = -f ] && f="$2"; shift; done\necho secret > "$f"; echo "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI$(printf %s "$f" | cksum | cut -c1-9)AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA macshare@x" > "$f.pub"');
  tool('gio', `case "$1" in info) [ -e "${home}/mounted" ] && echo "local path: ${home}/there"; exit 0;; mount) [ "$2" = -u ] && rm -f "${home}/mounted" && exit 0; cat > "${home}/typed"; mkdir -p "${home}/there"; touch "${home}/mounted";; esac`);
  others.push(cp.spawn('Xvfb', [':97', '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }));
  const sshd = net.createServer((s) => { s.on('error', () => {}); s.end('SSH-2.0-x\r\n'); }); // unless there's a real one, or we may not
  await new Promise((ok) => sshd.once('error', ok).listen(22, '0.0.0.0', ok));
  const up22 = await new Promise((ok) => { const s = net.connect(22, '127.0.0.1', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });
  const hostKey = '/etc/ssh/ssh_host_ed25519_key.pub', keyed = fs.existsSync(hostKey); // a machine without an SSH server has none
  if (!keyed) try { fs.writeFileSync(hostKey, 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA root@x\n', { flag: 'wx' }); } catch {}
  await sleep(500);
  const a = start('a', 48080), b = start('b', 48090);
  const say = () => { for (const [n, w] of [['A', a], ['B', b]]) console.log(`---- ${n}\n` + w.log.split('\n').slice(-40).join('\n')); };
  const clean = () => { for (const w of [a, b]) if (w.code === null) w.p.kill('SIGKILL'); for (const o of others) o.kill(); sshd.close(); if (!keyed) fs.rmSync(hostKey, { force: true }); fs.rmSync(home, { recursive: true, force: true }); };
  setTimeout(() => { console.log('FAIL it took too long'); say(); clean(); process.exit(2); }, 80000).unref();
  try {
    await Promise.all([a.up(), b.up()]);
    b.call('connectAddress', '127.0.0.1:48080');
    await until('a request', () => a.state.pairing && a.state.pairing.phase === 'request');
    await until('the code there', () => b.state.pairing && b.state.pairing.code);
    await b.call('confirmCode'); await a.call('respondPair', true);
    await until('connected', () => a.state.peerSession && b.state.peerSession);

    await step('its terminal is ready there', async () => {
      const t = () => b.state.terminal;
      if (t().installedKey !== undefined || !t().server) throw new Error(JSON.stringify(t()));
      if (several) { // each pair's own, and this computer is asked first
        if (t().status !== 'off' || a.state.termMesh.devices.length !== 1) throw new Error(JSON.stringify([t(), a.state.termMesh]));
        await b.call('setConsent', a.state.device.id, 'terminal', 'in', true);
        const x = await until('asked: ' + JSON.stringify(a.state.termMesh), () => a.state.termMesh.asks[0], 5000);
        if (fs.existsSync(path.join(a.house, '.ssh/authorized_keys'))) throw new Error('its key before a yes');
        await a.call('termMesh', { answer: { id: x.id, yes: true } });
      }
      if (!up22) return until('no SSH server: ' + JSON.stringify(t()), () => t().status === 'unavailable' && a.state.terminal.server.service !== 'running') && 'there’s no SSH server here';
      await until('its key there: ' + JSON.stringify([a.state.terminal, t()]), () => fs.existsSync(path.join(a.house, '.ssh/authorized_keys')), 8000);
      await until('an answer: ' + JSON.stringify(t()), () => t().status === 'ready' || t().status === 'error', 8000);
      if (t().status !== 'ready') throw new Error(JSON.stringify([a.state.terminal, t()]));
      if (!/Host twindesk/.test(fs.readFileSync(path.join(b.house, '.ssh/config'), 'utf8'))) throw new Error('no entry');
      await b.call('openTerminal'); await until('opened: ' + JSON.stringify(t()), () => ran(/^x-terminal-emulator -e ssh twindesk/) || /No terminal app/.test(t().message), 5000);
    });
    await step('switched off here: its key goes', async () => {
      several ? await a.call('setConsent', b.state.device.id, 'terminal', 'out', false) : await a.call('setTerminal', { allowMac: false });
      if (up22) await until('out', () => !fs.readFileSync(path.join(a.house, '.ssh/authorized_keys'), 'utf8').includes('ssh-ed25519'), 5000);
      await until('told there: ' + JSON.stringify(b.state.terminal), () => b.state.terminal.status !== 'ready', 5000);
      await until('off', () => !a.state.terminal.allowMac, 5000);
    });
    await step('a folder shared here is connected there', async () => {
      await a.call('setShareOn', true);
      await until('shared: ' + JSON.stringify(a.state.files.smb), () => a.state.files.smb.sharing && !a.state.files.smb.busy, 8000);
      if (!ran(/^pkexec sh -c/) || !fs.existsSync(path.join(a.house, 'MacShare'))) throw new Error('nothing was set up');
      await until('connected there: ' + JSON.stringify(b.state.files.smb), () => b.state.files.smb.drive === path.join(home, 'there'), 8000);
      if (!/^Ms-.*!7a\n$/.test(fs.readFileSync(path.join(home, 'typed'), 'utf8'))) throw new Error('no password');
      await until('told here: ' + JSON.stringify(a.state.files.smb), () => a.state.files.smb.peer && a.state.files.smb.peer.mounted, 5000);
      await b.call('openMacDrive'); await until('shown', () => b.opened.includes(path.join(home, 'there')), 5000);
    });
    await step('Show shared folders off there, and on', async () => {
      await b.call('setFiles', { mountMac: false }); await until('let go of', () => !b.state.files.smb.drive && !fs.existsSync(path.join(home, 'mounted')), 5000);
      await b.call('setFiles', { mountMac: true }); await until('back: ' + JSON.stringify(b.state.files.smb), () => b.state.files.smb.drive, 5000);
    });
    await step('another folder, then none', async () => {
      const dir = path.join(home, 'another'); fs.mkdirSync(dir);
      a.answers.dialog = [dir]; await a.call('chooseShareFolder'); await until('chosen: ' + JSON.stringify(a.state.files.smb), () => a.state.files.smb.folder === dir && !a.state.files.smb.busy, 8000);
      await a.call('removeShare'); await until('not shared: ' + JSON.stringify(a.state.files.smb), () => !a.state.files.smb.sharing && !a.state.files.smb.busy, 8000);
      await until('gone there: ' + JSON.stringify(b.state.files.smb), () => !b.state.files.smb.drive && !fs.existsSync(path.join(home, 'mounted')), 8000);
    });
    await step('signing asks before it is switched on', async () => {
      if (!a.state.iosSign || a.state.iosSign.on) throw new Error(JSON.stringify(a.state.iosSign));
      a.answers.message = { button: 0 }; await a.call('iosSign', { a: 'enable' }); await sleep(300);
      if (a.state.iosSign.on) throw new Error('on without a yes');
      a.answers.message = { button: 1 }; await a.call('iosSign', { a: 'enable' }); await until('on: ' + JSON.stringify(a.state.iosSign), () => a.state.iosSign.on, 5000);
    });
    await step('an iPhone in the session tells what it holds', async () => {
      await b.call('disconnect'); await until('free', () => !a.state.peerSession);
      const s = await new Promise((ok, no) => { const x = new WebSocket('wss://127.0.0.1:48080'); x.onopen = () => ok(x); x.onerror = () => no(new Error('no connection')); }), heard = [];
      s.onmessage = (e) => { const m = JSON.parse(e.data); heard.push(m); if (m.t === 'ping') s.send(JSON.stringify({ t: 'pong', ts: m.ts })); };
      s.send(JSON.stringify({ t: 'hello', v: 1, id: PHONE.id, name: PHONE.name, os: 'ios', token: PHONE.token, fx: 1 }));
      await until('welcomed: ' + JSON.stringify(heard), () => heard.some((m) => m.t === 'welcome'));
      s.send(JSON.stringify({ t: 'sign.state', signedIn: true, email: 'ann@example.com', until: Date.now() + 1e9, auto: true, expires: Date.now() + 5e8 }));
      await until('told: ' + JSON.stringify(a.state.iosSign), () => a.state.iosSign.phone && a.state.iosSign.phone.email === 'ann@example.com' && a.state.iosSign.session, 5000);
      s.close(); await until('gone: ' + JSON.stringify(a.state.iosSign), () => !a.state.iosSign.phone && !a.state.iosSign.session, 8000);
    });
    await step('both quit', async () => { const l = await Promise.all([a.quit(), b.quit()]); if (l.join() !== '0,0') throw new Error(l.join()); });
  } catch (e) { bad++; console.log('FAIL ' + e.stack); }
  if (bad) say();
  clean();
  process.exit(bad ? 1 : 0);
})();
