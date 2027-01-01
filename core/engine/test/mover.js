// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's files over HTTPS (shared/fastfile.js, shared/fx2.js) behind mover.cpp's words.
'use strict';
require('./lateclose.js');

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const { FastFiles } = require(path.join(ROOT, 'shared/fastfile.js')), { Fx2 } = require(path.join(ROOT, 'shared/fx2.js'));
const [dir, noFx2] = process.argv.slice(2);
const say = (...l) => process.stdout.write(`${JSON.stringify(l)}\n`);
console.log = console.warn = console.error;
const tls = { key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`) };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const fx2 = noFx2 ? null : new Fx2({ tls, idleMs: 200 });
const files = new Map();
let session = null, mute = false;

const deliver = (m) => {
  const f = files.get(m.id);
  if (m.t === 'file.chunk') {
    if (!f) return say('stray', m.id);
    if (m.seq !== f.seq++ || f.taken) say('wrong', m.id);
    if (!f.fd) f.fd = fs.openSync(f.path, 'w');
    fs.writeSync(f.fd, m.data);
    f.got += m.data.length;
    return;
  }
  if (m.t !== 'file.end' || !f) return say('deliver', m);
  if (f.fd) fs.closeSync(f.fd);
  say('end', m.id, f.got, sha(fs.existsSync(f.path) ? fs.readFileSync(f.path) : '') === m.sha256);
  files.delete(m.id);
};
const fx = new FastFiles({ session: () => session, deliver, send: (m) => (mute ? false : (say('send', m), true)), fx2 });
fx.onFallback = (f) => say('fallback', f.from, f.to, f.why);
fx.pressure((id) => (files.get(id) && files.get(id).slow ? new Promise((ok) => setTimeout(ok, files.get(id).slow)) : null));
fx.receiver({
  target: async (id, size, rs) => {
    const f = files.get(id);
    if (!f || f.size !== size || f.got || !!f.rs !== !!rs) return null;
    f.taken = true;
    if (f.late) await new Promise((ok) => setTimeout(ok, 50));
    return rs ? { path: f.path, rs: f.rs } : f.path;
  },
  untarget: (id) => { files.get(id).taken = false; say('untarget', id); },
  bad: (id, l) => say('bad', id, l),
  progress: (id, n) => { files.get(id).got += n; },
  adopt: (id) => { say('adopt', id, files.get(id).got); files.delete(id); },
  fail: (id, why) => { say('fail', id, why); files.delete(id); },
});
const server = https.createServer(tls, (req, res) => { if (!fx.request(req, res)) { res.writeHead(404); res.end(); } });
server.requestTimeout = 0; // as server.js
server.listen(0, '0.0.0.0', () => say('port', server.address().port));

require('readline').createInterface({ input: process.stdin }).on('line', async (l) => {
  const o = JSON.parse(l), { id } = o;
  if (o.op === 'session') {
    session = o.s && { ...o.s, plain: FastFiles.parsePlain(o.s) };
    if (fx2) fx2.need('session', !!session);
    fx.reset();
    say('session');
  } else if (o.op === 'ready') {
    if (fx2) await fx2.whenReady(5000);
    say('ready', fx2 ? fx2.port : 0, fx2 ? fx2.plainPort : 0);
  } else if (o.op === 'running') say('running', !!fx2 && fx2.state !== 'stopped');
  else if (o.op === 'accept') { files.set(id, { path: o.path, size: o.size, slow: o.slow, late: o.late, rs: o.rs, got: 0, seq: 0 }); say('accepted', id); }
  else if (o.op === 'send') {
    let sent = 0;
    fx.send(id, o.path, o.size, (n) => { sent += n; }, o.rs || null).then((sha256) => say('sent', id, sent, { t: 'file.end', id, sha256, ...fx.endFields(id) }), (e) => say('unsent', id, e.message, !!e.early));
  } else if (o.op === 'message') { if (!fx.incoming(o.m)) deliver(o.m); }
  else if (o.op === 'cancel') fx.cancel(id);
  else if (o.op === 'reset') fx.reset();
  else if (o.op === 'mute') mute = o.on;
  else if (o.op === 'plain') fx.setPlain(o.on);
  else if (o.op === 'offer') {
    const ctx = { fx: 'x', fxPlainWanted: o.wanted };
    say('offer', (fx.plainOffer(ctx).fxPlain || null), ctx.fxPlain);
    if (session) session.plainToken = ctx.fxPlain;
  } else if (o.op === 'state') {
    const d = fx.describe();
    say('state', d.last ? { ...d, last: { ...d.last, at: 0 } } : d, fx.usable(), fx.usable2(), fx.resumable(), fx.parallel, fx.parallelFor(100), fx.parallelFor(1 << 20));
  }
}).on('close', () => process.exit(0));
