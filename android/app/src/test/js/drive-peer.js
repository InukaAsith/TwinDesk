// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer for SyncJsTest.kt: the real shared/drive.js and shared/drive-link.js as the session's host, on
// 127.0.0.1 over HTTPS. The session's messages and the test's commands go by stdin and stdout, a JSON line
// each. Started by the test: node drive-peer.js <folder of its own> <key.p12> <passphrase> <id> [shared folder id]
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const readline = require('readline');
const shared = path.join(__dirname, '../../../../../shared');
const { Drive } = require(path.join(shared, 'drive.js'));
const { DriveLink } = require(path.join(shared, 'drive-link.js'));

const [base, p12, passphrase, id, f = ''] = process.argv.slice(2);
const folder = path.join(base, 'Drive');
const trash = path.join(base, 'trash');
fs.mkdirSync(trash, { recursive: true });
const token = crypto.randomBytes(16).toString('hex');
const now = () => Date.now() + 60000; // ahead, so what a test writes counts as settled
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
console.log = (...a) => process.stderr.write(a.join(' ') + '\n');

const drive = new Drive({ me: id, meName: id, folder: () => folder, indexFile: path.join(base, 'i.json'), watch: false, now, trash: async (a) => fs.renameSync(a, path.join(trash, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${path.basename(a)}`)) });
let link = null;
let served = 0, limit = Infinity; // limit: file requests answered before the rest are cut off
let indexed = 0; // entries of its index sent
const memory = {};
const server = https.createServer({ pfx: fs.readFileSync(p12), passphrase }, (req, res) => {
  if (++served > limit) return req.destroy();
  if (!(link && link.request(req, res))) { res.writeHead(404); res.end(); }
});

const files = (dir) => {
  const o = {};
  const walk = (d, rel) => {
    for (const n of fs.readdirSync(d)) {
      if (n === '.twindesk') continue;
      const a = path.join(d, n), r = rel ? `${rel}/${n}` : n;
      if (fs.statSync(a).isDirectory()) walk(a, r);
      else o[r] = fs.statSync(a).size > 200 ? crypto.createHash('sha256').update(fs.readFileSync(a)).digest('hex') : fs.readFileSync(a, 'utf8');
    }
  };
  walk(dir, '');
  return o;
};

const commands = {
  up() {
    served = 0;
    indexed = 0;
    link = new DriveLink({
      drive, folder: f, memory, partGapMs: 20, stableMs: 50, heldMs: 200, peerName: () => 'phone',
      send: (m) => { if (m.t === 'drive.index') indexed += m.entries.length; out({ m }); },
      session: () => ({ host: true, token, address: '127.0.0.1', transport: 'ip' }),
    });
    link.start();
  },
  down() { if (link) link.destroy(); link = null; },
  m(o) { if (link) link.onMessage(o.m); },
  write(o) {
    const a = path.join(folder, o.rel);
    fs.mkdirSync(path.dirname(a), { recursive: true });
    fs.writeFileSync(a, o.text);
    const t = new Date(now() - o.ago);
    fs.utimesSync(a, t, t);
  },
  many(o) { for (let i = 0; i < o.n; i++) commands.write({ rel: `${o.dir}/${i % 50}/${i}.txt`, text: `${o.dir} ${i}`, ago: 10000 }); },
  rm(o) { fs.rmSync(path.join(folder, o.rel)); },
  mv(o) { fs.renameSync(path.join(folder, o.rel), path.join(folder, o.to)); },
  limit(o) { limit = o.n; served = 0; },
  async scan() { await drive.scan(); },
  async stop() { commands.down(); await drive.stop(); server.close(); setImmediate(() => process.exit(0)); },
};

(async () => {
  await drive.start();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const fp = new crypto.X509Certificate(await new Promise((resolve) => {
    const s = require('tls').connect({ port: server.address().port, host: '127.0.0.1', rejectUnauthorized: false }, () => { resolve(s.getPeerCertificate().raw); s.destroy(); });
  })).fingerprint256.replace(/:/g, '').toLowerCase();
  out({ ready: { port: server.address().port, token, fp } });
  let q = Promise.resolve();
  readline.createInterface({ input: process.stdin }).on('line', (l) => {
    const o = JSON.parse(l);
    if (o.c === 'm') return commands.m(o);
    q = q.then(async () => {
      let error = '';
      try { await commands[o.c === 'state' ? 'scan' : o.c](o); } catch (e) { error = e.stack; }
      out({ r: o.id, error, ...(o.c === 'state' ? { files: files(folder), trash: files(trash), indexed, idle: !link || (!link.merging && !link.queue.length && !link.active) } : {}) });
    });
  }).on('close', () => process.exit(0));
})();
