// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// safe.cpp and identity.cpp with this system's own keyring, Keychain or DPAPI, against a real Electron: run by Electron on Linux, a Mac or
// Windows, `electron safe-real.js <safe-test> <folder> <1|2>`. 1: Electron is there first. 2: the engine was.
'use strict';
const { app, safeStorage } = require('electron');
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const [program, dir, turn] = process.argv.slice(-3), win = process.platform === 'win32';
app.setName('TwinDesk'); app.setPath('userData', dir); app.disableHardwareAcceleration();
const TEXTS = ['a', 'secret', 'päss wörd 😀', 'x'.repeat(16), 'y'.repeat(5000)], b64 = (b) => Buffer.from(b).toString('base64');
const engine = (asks) => { // a process each time: nothing remembered
  const r = cp.spawnSync(program, ['system', 'TwinDesk', dir], { input: asks.map((a) => `${JSON.stringify(a)}\n`).join(''), timeout: 40000, encoding: 'utf8', maxBuffer: 1e8 });
  assert.strictEqual(r.status, 0, `${r.status} ${r.signal} ${r.stderr}`);
  return r.stdout.trim().split('\n').map((l) => JSON.parse(l)[0]);
};
const fpOf = (pfx, passphrase) => { const s = new tls.TLSSocket(null, { secureContext: tls.createSecureContext({ pfx, passphrase }) }); return crypto.createHash('sha256').update(s.getCertificate().raw).digest('hex'); };
setTimeout(() => { console.log('FAIL safe-real: too long'); process.exit(1); }, 100000).unref();
app.whenReady().then(async () => {
  const id = path.join(dir, 'identity');
  if (turn === '2') { // what the engine made in an empty folder, before Electron ever ran in it
    for (const [t, s] of JSON.parse(fs.readFileSync(path.join(dir, 'sealed.json')))) assert.strictEqual(safeStorage.decryptString(Buffer.from(s, 'base64')), t);
    if (win) assert.strictEqual(fpOf(fs.readFileSync(path.join(id, 'identity.pfx')), safeStorage.decryptString(fs.readFileSync(path.join(id, 'identity.pass')))), fs.readFileSync(path.join(dir, 'fp'), 'utf8'));
  }
  assert(safeStorage.isEncryptionAvailable());
  const theirs = TEXTS.map((t) => b64(safeStorage.encryptString(t)));
  if (win) for (let k = 0; !/encrypted_key/.test(fs.existsSync(path.join(dir, 'Local State')) ? fs.readFileSync(path.join(dir, 'Local State'), 'utf8') : ''); k++) { assert(k < 300, 'no key in Local State'); await new Promise((ok) => setTimeout(ok, 200)); }
  console.log(`Electron seals "a" as ${theirs[0]}`);
  assert.deepStrictEqual(engine(theirs.map((v) => ({ op: 'open', v }))), TEXTS.map(b64), 'theirs opens here');
  engine(TEXTS.map((t) => ({ op: 'seal', v: b64(t) }))).forEach((v, k) => assert.strictEqual(safeStorage.decryptString(Buffer.from(v, 'base64')), TEXTS[k], 'ours opens there'));
  if (win && turn === '1') { // the certificate as today's app makes it
    fs.mkdirSync(id, { recursive: true });
    const pass = crypto.randomBytes(24).toString('hex'), pfx = path.join(id, 'identity.pfx');
    cp.execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, '../../../windows/scripts/identity-make.ps1'), '-Pfx', pfx, '-Pass', pass], { stdio: 'inherit' });
    fs.writeFileSync(path.join(id, 'identity.pass'), safeStorage.encryptString(pass));
    const [i] = engine([{ op: 'pfx', dir }]);
    assert.strictEqual(i.fp, fpOf(fs.readFileSync(pfx), pass), JSON.stringify(i)); assert.strictEqual(i.note, '');
  }
  console.log(`safe-real: ${process.platform}, Electron ${process.versions.electron}, turn ${turn}: the same`);
  process.exit(0);
}).catch((e) => { console.log('FAIL safe-real:', e.stack); process.exit(1); });
