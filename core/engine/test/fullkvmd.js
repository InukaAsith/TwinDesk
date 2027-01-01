// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-fullkvmd against today's linux/fullkvm/service.js, both as whole programs side by side: real sockets and real helpers' pipes, with a pretend
// loginctl and a pretend helper. Root only (sudo is asked for, without a password). node fullkvmd.js <program>
'use strict';
const assert = require('assert'), cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
if (process.getuid() !== 0) {
  if (cp.spawnSync('sudo', ['-n', 'true']).status !== 0) { console.log('SKIP fullkvmd: not root'); process.exit(0); }
  process.exit(cp.spawnSync('sudo', ['-n', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit' }).status);
}
const ROOT = path.join(__dirname, '../../..'), PROGRAM = path.resolve(process.argv[2]), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kvmd-'));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const me = 'root', other = fs.readFileSync('/etc/passwd', 'utf8').split('\n').map((l) => l.split(':')).find((f) => Number(f[2]) > 0 && Number(f[2]) < 60000);
const UID = other[2], USER = other[0];

class Side {
  constructor(name) {
    this.name = name; this.dir = path.join(top, name); this.run = path.join(this.dir, 'run'); this.heard = []; this.nonce = {};
    const app = path.join(this.dir, 'app'), bin = path.join(this.dir, 'bin');
    for (const d of [app + '/linux/fullkvm', app + '/linux-helper/bin', bin, this.dir + '/unlock']) fs.mkdirSync(d, { recursive: true });
    fs.copyFileSync(ROOT + '/linux/fullkvm/service.js', app + '/linux/fullkvm/service.js');
    fs.writeFileSync(app + '/linux/package.json', '{"version":"4.0.0-test"}');
    fs.symlinkSync(ROOT + '/shared', app + '/shared');
    const sh = (f, text) => fs.writeFileSync(f, '#!/bin/sh\n' + text, { mode: 0o755 });
    sh(app + '/linux-helper/bin/macshare-linuxhelper', `echo '{"event":"ready","backend":"'$MACSHARE_HELPER_BACKEND $LANG $PATH'"}'\necho hello >&2\nwhile read -r l; do case "$l" in *'"ping"'*) exit 3;; esac; printf '%s\\n' "$l"; done\necho let go >> ${this.dir}/ends\n`);
    sh(bin + '/loginctl', `cd ${this.dir}\ncase "$1 $*" in show-seat*) cat sid;; unlock-session*) echo "$2" >> unlocked; echo no > locked;; *LockedHint*) cat locked;; *) cat session;; esac\n`);
    this.app = app; this.bin = bin;
    this.set({ sid: '', session: '', locked: 'no' }); this.mode('simple');
    fs.writeFileSync(`${this.dir}/unlock/${UID}.keys`, `key_phone1 fingerprint 1700000000 ${publicKey.export({ format: 'der', type: 'spki' }).toString('base64')} My phone\n`);
  }
  set(o) { for (const [k, v] of Object.entries(o)) fs.writeFileSync(path.join(this.dir, k), v + '\n'); }
  mode(m) { fs.writeFileSync(this.dir + '/conf.json', JSON.stringify({ mode: m })); }
  start() {
    const env = { PATH: this.bin + ':/usr/sbin:/usr/bin:/sbin:/bin', TWINDESK_FULLKVM_CONF: this.dir + '/conf.json', TWINDESK_FULLKVM_RUN: this.run, TWINDESK_UNLOCK_DIR: this.dir + '/unlock', TWINDESK_FULLKVM_PATH: '/first' };
    this.p = this.name === 'js' ? cp.spawn(process.execPath, [this.app + '/linux/fullkvm/service.js'], { env }) : cp.spawn(PROGRAM, [this.app], { env });
    this.text = '';
    for (const s of [this.p.stdout, this.p.stderr]) s.on('data', (d) => { this.text += d; });
    this.p.on('exit', (code, sig) => this.heard.push(['over', code, sig]));
  }
  connect(name, sock = 'kvm.sock') {
    const s = net.connect(path.join(this.run, sock)); let got = '';
    s.setEncoding('utf8');
    s.on('data', (d) => { got += d; let i; while ((i = got.indexOf('\n')) >= 0) { const l = got.slice(0, i); got = got.slice(i + 1); let m = l; try { m = JSON.parse(l); } catch (_) { /* as it is */ } if (m.nonce && m.event !== 'unlockEnd') this.nonce[name] = m; this.heard.push([name, m]); } });
    // Closed with some of our line still unread (ECONNRESET) or with all of it read: by when the kernel handed it over. Closed either way.
    s.on('error', (e) => { if (e.code !== 'ECONNRESET') this.heard.push([name, 'error', e.code]); }); s.on('close', () => this.heard.push([name, 'closed']));
    return (this[name] = s);
  }
  sign(name) { const m = this.nonce[name]; return JSON.stringify({ id: 9, cmd: 'unlockSign', nonce: m.nonce, key: 'key_phone1', sig: crypto.sign('sha256', Buffer.from(`twindesk-unlock-v1\n${m.user}\n${m.nonce}`), privateKey).toString('base64') }) + '\n'; }
  // What was heard and how things stand, without what differs by its nature.
  look() {
    const st = (f) => { try { const s = fs.lstatSync(path.join(this.run, f)); return [(s.mode & 0o7777).toString(8), s.uid, s.isSocket()]; } catch (e) { return e.code; } };
    const file = (f) => { try { return fs.readFileSync(path.join(this.dir, f), 'utf8'); } catch (_) { return ''; } };
    const known = Object.values(this.nonce).map((m) => m.nonce);
    const plain = (v) => { let s = JSON.stringify(v).split(this.dir).join('<dir>'); for (const n of known) s = s.split(n).join('<nonce>'); return s.replace(/helper \d+/g, 'helper N'); };
    // Lines of the helper and of the service itself pass each other: each on its own is in order.
    const o = { heard: this.heard.map(plain).sort(), log: this.text.split('\n').map((l) => plain(l)).sort(), kvm: st('kvm.sock'), unlock: st('unlock.sock'), ends: file('ends'), unlocked: file('unlocked') };
    this.heard = []; this.text = '';
    return o;
  }
}
const J = (...l) => l.map((m) => JSON.stringify(m) + '\n').join('');
const user = { sid: '4', session: `User=${UID}\nClass=user\nState=active` }, greeter = { sid: 'c1', session: 'User=120\nClass=greeter\nState=active' };
const STEPS = [
  ['starts', 700, (s) => s.start()],
  ['a client before anyone is there', 400, (s) => s.connect('a')],
  ['commands', 400, (s) => s.a.write(J({ cmd: 'capture', on: true }, { id: 1, cmd: 'info' }, { id: 2, cmd: 'appList' }, { cmd: 'exec' }, [1], 7, { id: 'x', cmd: 'inject', ev: { t: 'k.mm', dx: 1.5, dy: -2 } }) + 'junk\n\n{"id":3,"cmd":"dragCr')],
  ['the rest of a line', 300, (s) => s.a.write('oss","n":"é"}\n')],
  ['someone signs in: it was dropped', 1500, (s) => s.set(user)],
  ['theirs', 400, (s) => s.connect('b')],
  ['a second one wins', 400, (s) => s.connect('c')],
  ['its log', 300, (s) => s.c.write(J({ id: 4, cmd: 'serviceLog', from: 0, len: 40 }, { id: 5, cmd: 'serviceLog', from: 1e9, len: 11 }))],
  ['who may unlock', 500, (s) => s.c.write(J({ id: 6, cmd: 'unlockReach', keys: ['key_phone1'] }, { id: 7, cmd: 'unlockInfo' }, { id: 8, cmd: 'unlockChallenge', key: 'key_phone1' }))],
  ['locked', 500, (s) => { s.set({ locked: 'yes' }); s.c.write(J({ id: 8, cmd: 'unlockChallenge', key: 'key_phone1' })); }],
  ['the phone unlocks it', 500, (s) => s.c.write(s.sign('c'))],
  ['the lock screen asks', 500, (s) => { s.set({ locked: 'yes' }); s.connect('pam', 'unlock.sock').write(J({ user: USER, service: 'x' })); }],
  ['and the phone answers', 500, (s) => s.c.write(s.sign('c'))],
  ['never root', 400, (s) => s.connect('pam', 'unlock.sock').write(J({ user: me }))],
  ['junk at the lock', 400, (s) => s.connect('pam', 'unlock.sock').write('x'.repeat(5000))],
  ['it goes away while asked', 500, (s) => { s.connect('pam', 'unlock.sock').write(J({ user: USER })); setTimeout(() => s.pam.destroy(), 250); }],
  ['the phone says no', 600, (s) => { s.connect('pam', 'unlock.sock').write(J({ user: USER })); setTimeout(() => s.c.write(J({ cmd: 'unlockNo', nonce: s.nonce.c.nonce })), 300); }],
  ['the helper dies', 500, (s) => s.c.write(J({ cmd: 'ping' }))],
  ['too long a line', 600, (s) => { s.connect('d'); setTimeout(() => s.d.write('y'.repeat(300 * 1024)), 250); }],
  ['the login screen, simple', 1500, (s) => s.set(greeter)],
  ['System-wide', 500, (s) => { s.mode('system'); s.p.kill('SIGHUP'); }],
  ['a client leaves by itself', 500, (s) => { s.connect('e'); setTimeout(() => s.e.end(), 250); }],
  ['nobody', 1500, (s) => s.set({ sid: '' })],
  ['it ends', 700, (s) => { s.connect('f'); setTimeout(() => s.p.kill('SIGTERM'), 300); }],
];
(async () => {
  const js = new Side('js'), cc = new Side('cc');
  let bad = 0;
  try {
    for (const [name, ms, act] of STEPS) {
      act(js); act(cc); await wait(ms * (Number(process.env.SLOW) || 1));
      // The helpers say they let go by themselves, some time after the service told them.
      const ends = (s) => { try { return fs.readFileSync(s.dir + '/ends', 'utf8'); } catch (_) { return ''; } };
      for (let k = 0; k < 100 && ends(js) !== ends(cc); k++) await wait(50);
      const a = js.look(), b = cc.look();
      try { assert.deepStrictEqual(b, a); if (!a.heard.length && !a.log[1]) console.log('(nothing heard: ' + name + ')'); } catch (e) { bad++; console.error(`FAIL ${name}\n${e.message.slice(0, 2500)}`); }
    }
  } finally {
    for (const s of [js, cc]) if (s.p && s.p.exitCode === null) s.p.kill('SIGKILL');
    fs.rmSync(top, { recursive: true, force: true });
  }
  if (bad) process.exit(1);
  console.log(`the Full KVM service as a program: ${STEPS.length} steps the same`);
  process.exit(0);
})();
