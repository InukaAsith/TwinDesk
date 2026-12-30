// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// safe.cpp and identity.cpp against today's: what either seals the other opens, and a certificate made by one is the same
// computer to the other. The keyring and DPAPI are made up here; safe-real.js asks a real Electron.
// node safe.js <program>
'use strict';
const assert = require('assert');
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const os = require('os');
const path = require('path');
const tls = require('tls');
const root = path.join(__dirname, '../../..'), program = process.argv[2];
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdsafe-'));
process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));
const p = cp.spawn(program, [], { stdio: ['pipe', 'pipe', 'inherit'] }), waits = [];
require('readline').createInterface({ input: p.stdout }).on('line', (l) => waits.shift()(JSON.parse(l)[0]));
p.on('exit', (c) => { if (waits.length || c) { console.log(`FAIL safe: it ended (${c})`); process.exit(1); } });
const ask = (op, m = {}) => new Promise((ok) => { waits.push(ok); p.stdin.write(`${JSON.stringify({ op, ...m })}\n`); });
const b64 = (b) => Buffer.from(b).toString('base64'), plain = (v) => (v === null ? null : Buffer.from(v, 'base64').toString());
const folder = () => fs.mkdtempSync(path.join(base, 'd-'));
const refused = (f) => { try { return f(); } catch { return null; } };
const xor = (b) => Buffer.from([...b].map((c) => c ^ 0x5a));

// The three of Chromium's os_crypt. Linux: what the window's shell has, tried with Electron there.
const linux = (passwords) => { // its keyring gives the made one from then on
  let made = [...passwords];
  return require(path.join(root, 'native/shell/node/safestorage.js'))({ wire: { ask: (_, { make }) => { if (make && !made.length) made = ['made']; return made; } } });
};
const mac = (pass) => { const k = crypto.pbkdf2Sync(pass, 'saltysalt', 1003, 16, 'sha1'), iv = Buffer.alloc(16, ' '); return {
  encryptString: (t) => { const c = crypto.createCipheriv('aes-128-cbc', k, iv); return Buffer.concat([Buffer.from('v10'), c.update(t), c.final()]); },
  decryptString: (b) => { assert.strictEqual(b.subarray(0, 3).toString(), 'v10'); const d = crypto.createDecipheriv('aes-128-cbc', k, iv); return Buffer.concat([d.update(b.subarray(3)), d.final()]).toString(); } }; };
const win = (key) => ({
  encryptString: (t) => { const n = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, n), b = Buffer.concat([c.update(t), c.final()]); return Buffer.concat([Buffer.from('v10'), n, b, c.getAuthTag()]); },
  decryptString: (b) => { if (b.subarray(0, 3).toString() !== 'v10') return xor(b.subarray(2)).toString(); const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(3, 15)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(15, -16)), d.final()]).toString(); } });

const TEXTS = ['a', 'secret', 'päss wörd 😀', 'x'.repeat(15), 'y'.repeat(16), 'z'.repeat(5000), JSON.stringify({ user: 'u', password: 'p' })];
async function same(name, today, broken = true) {
  for (const t of TEXTS) {
    const theirs = today.encryptString(t), ours = Buffer.from(await ask('seal', { v: b64(t) }), 'base64');
    assert.strictEqual(plain(await ask('open', { v: b64(theirs) })), t, `${name}: theirs`);
    assert.strictEqual(today.decryptString(ours), t, `${name}: ours`);
    assert.strictEqual(ours.length, theirs.length, name);
    if (broken) for (const b of [theirs.subarray(0, -1), theirs.subarray(0, 3), theirs.subarray(0, 2), Buffer.concat([Buffer.from('v12'), theirs.subarray(3)]), Buffer.alloc(0)]) assert.strictEqual(plain(await ask('open', { v: b64(b) })), refused(() => today.decryptString(b)), `${name}: broken`);
    const kept = await ask('keep', { v: t });
    assert(kept.startsWith('enc:')); assert.strictEqual(await ask('unkeep', { v: kept }), t);
  }
}

// Today's identity.js of one system, in a folder, with a safeStorage.
function today(sys, dir, safeStorage, made = []) {
  const load = Module._load;
  Module._load = function (id, ...a) {
    if (id === 'electron') return { app: { getPath: () => dir, getName: () => 'TwinDesk' }, safeStorage };
    if (id === './store') return { filePath: (f) => path.join(dir, f), saveSettings() {} };
    if (id === './ps') return { script: async (_, a) => { made.push(1); pfx(a.Pfx, a.Pass, ['-legacy', '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-3DES', '-macalg', 'sha1']); } };
    return load.call(this, id, ...a);
  };
  try {
    const f = path.join(root, sys, 'identity.js');
    delete require.cache[f];
    return require(f);
  } finally { Module._load = load; }
}
function pfx(file, pass, how = []) {
  const k = path.join(base, 'k.pem'), c = path.join(base, 'c.pem');
  cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '9', '-subj', '/CN=MacShare'], { stdio: 'ignore' });
  cp.execFileSync('openssl', ['pkcs12', '-export', '-out', file, '-inkey', k, '-in', c, '-passout', `pass:${pass}`, ...how], { stdio: 'ignore' });
}
const talks = (key, cert) => new Promise((ok, no) => { // they're a pair, and a server's
  const s = tls.createServer({ key, cert }, (x) => x.end()).listen(0, '127.0.0.1', () => {
    const c = tls.connect({ port: s.address().port, host: '127.0.0.1', rejectUnauthorized: false }, () => { const fp = c.getPeerCertificate().fingerprint256.replace(/:/g, '').toLowerCase(); c.destroy(); s.close(); ok(fp); }).on('error', no);
  });
});

(async () => {
  // ---- sealed ----
  await ask('new', { kind: 'linux', passwords: ['ring', 'older'] });
  await same('linux', linux(['ring', 'older']));
  assert.strictEqual(plain(await ask('open', { v: b64(linux(['older']).encryptString('by another name')) })), 'by another name');
  assert.strictEqual(await ask('open', { v: b64(linux(['stranger']).encryptString('not ours')) }), null);
  await ask('new', { kind: 'linux', passwords: [], makes: true });
  assert.strictEqual(await ask('open', { v: b64(linux(['made']).encryptString('x')) }), null, 'not made just to open one');
  await same('linux, made', linux(['made']));
  await ask('new', { kind: 'linux', passwords: [] }); // no keyring
  assert.strictEqual(await ask('available'), false);
  assert.strictEqual(await ask('seal', { v: b64('x') }), null); assert.strictEqual(await ask('keep', { v: 'x' }), 'plain:x'); assert.strictEqual(await ask('keep', { v: '' }), '');
  for (const [v, t] of [['plain:x', 'x'], ['bare', 'bare'], ['', ''], ['enc:AAAA', ''], ['enc:', '']]) assert.strictEqual(await ask('unkeep', { v }), t);
  { // v10 on Linux: sealed without a keyring, by Chromium's fixed password
    const c = crypto.createCipheriv('aes-128-cbc', crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1'), Buffer.alloc(16, ' '));
    assert.strictEqual(plain(await ask('open', { v: b64(Buffer.concat([Buffer.from('v10'), c.update('old'), c.final()])) })), 'old');
  }
  await ask('new', { kind: 'mac', passwords: ['chain'] });
  await same('mac', mac('chain'));

  const key = crypto.randomBytes(32), dir = folder(), state = path.join(dir, 'Local State');
  fs.writeFileSync(state, JSON.stringify({ other: { a: [1, null, 'é'] }, os_crypt: { audit_enabled: true, encrypted_key: b64(Buffer.concat([Buffer.from('DPAPI\x01\x02'), xor(key)])) } }));
  await ask('new', { kind: 'win', dir, dpapi: true });
  await same('win', win(key), false);
  assert.strictEqual(plain(await ask('open', { v: b64(Buffer.concat([Buffer.from('\x01\x02'), xor(Buffer.from('before v10'))])) })), 'before v10');
  { const b = win(key).encryptString('changed'); b[20] ^= 1; assert.strictEqual(await ask('open', { v: b64(b) }), null); }
  const was = fs.readFileSync(state, 'utf8');
  await ask('new', { kind: 'win', dir, dpapi: false }); // it doesn't open today: never another in its place
  assert.strictEqual(await ask('available'), false); assert.strictEqual(fs.readFileSync(state, 'utf8'), was);
  const fresh = folder(), f2 = path.join(fresh, 'Local State');
  await ask('new', { kind: 'win', dir: fresh, dpapi: true });
  assert.strictEqual(await ask('open', { v: b64(win(key).encryptString('x')) }), null); assert(!fs.existsSync(f2), 'not made just to open one');
  assert.strictEqual(await ask('available'), true);
  await same('win, made', win(xor(Buffer.from(JSON.parse(fs.readFileSync(f2)).os_crypt.encrypted_key, 'base64').subarray(7))), false);
  fs.writeFileSync(f2, '{"os_crypt":{"audit_enabled":true},"other":5}');
  await ask('new', { kind: 'win', dir: fresh, dpapi: true }); assert.strictEqual(await ask('available'), true);
  const now = JSON.parse(fs.readFileSync(f2)); assert(now.other === 5 && now.os_crypt.audit_enabled && now.os_crypt.encrypted_key, 'the rest of it stays');

  // ---- the certificate: Linux, Mac ----
  for (const sys of ['linux', 'mac']) {
    const load = async (d) => { const x = await today(sys, d).load({ macId: 'm' }); return { fp: x.fp, key: String(x.key || x.keyPem), cert: String(x.cert || x.certPem) }; };
    const theirs = folder(), ours = folder(), a = await load(theirs), b = await ask('pem', { dir: theirs });
    assert.deepStrictEqual({ ...b, note: undefined }, { ...a, note: undefined }, `${sys}: made there`);
    const c = await ask('pem', { dir: ours }), d = await load(ours);
    assert.deepStrictEqual(d, { fp: c.fp, key: c.key, cert: c.cert }, `${sys}: made here`);
    assert.strictEqual(await talks(c.key, c.cert), c.fp);
    assert.strictEqual(fs.statSync(path.join(ours, 'identity/key.pem')).mode & 0o777, 0o600); assert.strictEqual(fs.statSync(path.join(ours, 'identity')).mode & 0o777, 0o700);
    assert.deepStrictEqual(fs.readdirSync(path.join(ours, 'identity')).sort(), ['cert.pem', 'key.pem']);
    const look = (pem) => { const x = new crypto.X509Certificate(pem), t = cp.execFileSync('openssl', ['x509', '-noout', '-text'], { input: pem }).toString(); return [x.subject, x.issuer, x.ca, Math.round((new Date(x.validTo) - new Date(x.validFrom)) / 864e5), x.publicKey.asymmetricKeyDetails.modulusLength, x.verify(x.publicKey), /Version: 3/.test(t), t.match(/Signature Algorithm: \S+/)[0], t.match(/X509v3 [^\n]+/g)]; };
    if (sys === 'linux') assert.deepStrictEqual(look(c.cert), look(a.cert));
    fs.rmSync(path.join(ours, 'identity/cert.pem')); // half a pair: both new, as today
    const e = await ask('pem', { dir: ours }); assert.notStrictEqual(e.fp, c.fp); assert.strictEqual(await talks(e.key, e.cert), e.fp);
    fs.writeFileSync(path.join(ours, 'identity/cert.pem'), 'rubbish'); assert(/certificate/.test((await ask('pem', { dir: ours })).error));
  }
  { const d = folder(); fs.writeFileSync(path.join(d, 'identity'), ''); assert((await ask('pem', { dir: d })).error, 'nowhere to write'); }

  // ---- Windows ----
  const wdir = folder(), ss = { isEncryptionAvailable: () => true, ...win(key) };
  fs.copyFileSync(state, path.join(wdir, 'Local State'));
  await ask('new', { kind: 'win', dir: wdir, dpapi: true });
  const a = await today('windows', wdir, ss).load(), b = await ask('pfx', { dir: wdir });
  assert.strictEqual(b.fp, a.fp, 'made there'); assert.strictEqual(await talks(b.key, b.cert), a.fp);
  const id = path.join(wdir, 'identity');
  for (const how of [['-legacy'], [], ['-legacy', '-keypbe', 'PBE-SHA1-3DES', '-certpbe', 'PBE-SHA1-RC2-40']]) { // however it's wrapped: never taken for a wrong passphrase (RC2: Electron opens it, Node doesn't)
    pfx(path.join(id, 'identity.pfx'), 'f'.repeat(48), how); fs.writeFileSync(path.join(id, 'identity.pass'), 'f'.repeat(48)); // plain, from an old version
    const x = await ask('pfx', { dir: wdir });
    assert(x.fp && !x.note, JSON.stringify(x)); assert.strictEqual(ss.decryptString(fs.readFileSync(path.join(id, 'identity.pass'))), 'f'.repeat(48), 'sealed from now on');
    if (how.length !== 1 && !how.includes('PBE-SHA1-RC2-40')) assert.strictEqual((await today('windows', wdir, ss).load()).fp, x.fp);
  }
  fs.rmSync(id, { recursive: true });
  const c = await ask('pfx', { dir: wdir }), made = [], d = await today('windows', wdir, ss, made).load();
  assert.strictEqual(d.fp, c.fp, 'made here'); assert.strictEqual(made.length, 0); assert.strictEqual(await talks(c.key, c.cert), c.fp); assert.strictEqual(c.note, '');
  fs.copyFileSync(path.join(id, 'identity.pfx'), path.join(base, 'made.pfx'));
  fs.writeFileSync(path.join(id, 'identity.pass'), win(crypto.randomBytes(32)).encryptString('f'.repeat(48))); // another user's
  const e = await ask('pfx', { dir: wdir });
  assert.notStrictEqual(e.fp, c.fp); assert(/pair again/.test(e.note)); assert.deepStrictEqual(fs.readdirSync(id).sort(), ['identity.pass', 'identity.pass.old', 'identity.pfx', 'identity.pfx.old']);
  assert.deepStrictEqual(fs.readFileSync(path.join(id, 'identity.pfx.old')), fs.readFileSync(path.join(base, 'made.pfx')), 'kept aside');
  assert.strictEqual((await ask('pfx', { dir: wdir })).fp, e.fp); assert.strictEqual((await today('windows', wdir, ss).load()).fp, e.fp);
  await ask('new', { kind: 'win', dir: folder(), dpapi: false }); // nothing can be sealed: plain, as today
  const pdir = folder(), g = await ask('pfx', { dir: pdir });
  assert(/^[0-9a-f]{48}$/.test(fs.readFileSync(path.join(pdir, 'identity/identity.pass'), 'utf8')));
  assert.strictEqual((await today('windows', pdir, { isEncryptionAvailable: () => false }).load()).fp, g.fp);

  p.stdin.end();
  console.log('safe: sealed for Linux, Mac and Windows both ways, certificates of all three both ways, the same');
})().catch((e) => { console.log('FAIL safe:', e.stack); process.exit(1); });
