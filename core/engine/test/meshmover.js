// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's files with several devices at once (shared/meshfx.js, shared/meshfx2.js) behind meshmover.cpp's words.
'use strict';
require('./lateclose.js');

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');
const MeshFx = require(path.join(ROOT, 'shared/meshfx.js')), { MeshFx2 } = require(path.join(ROOT, 'shared/meshfx2.js'));
const [dir, noFx2] = process.argv.slice(2);
const say = (...l) => process.stdout.write(`${JSON.stringify(l)}\n`);
console.log = console.warn = console.error;
const tls = { key: fs.readFileSync(`${dir}/key.pem`), cert: fs.readFileSync(`${dir}/cert.pem`) };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const shared = MeshFx.hooks();
shared.fx2 = noFx2 ? null : new MeshFx2({ idleMs: 2000 });
shared.onFallback = (f) => say('fallback', f.from, f.to, f.why);
let bytes = false;
shared.active = () => { bytes = true; };
const sessions = new Map(), files = new Map(); // files: by id, whoever sends them, as the receivers have them
let selected = '';

function ensure(id) {
  if (sessions.has(id)) return sessions.get(id);
  const s = {
    id, link: null, ctx: null,
    get hostUp() { return !!this.ctx; },
    _fxSession() { return this.link ? MeshFx.guestInfo(this.link, 'ip') : this.ctx ? MeshFx.hostInfo(this.ctx, 'ip') : null; },
    send(m) { say('send', id, m); return true; },
    _deliver(m) {
      const f = files.get(m.id);
      if (m.t === 'file.chunk') {
        if (!f) return say('stray', id, m.id);
        if (m.seq !== f.seq++ || f.taken) say('wrong', id, m.id);
        (m.seq ? fs.appendFileSync : fs.writeFileSync)(f.path, m.data);
        f.got += m.data.length;
        return;
      }
      if (m.t !== 'file.end' || !f) return say('deliver', id, m);
      say('end', id, m.id, f.got, sha(fs.readFileSync(f.path)) === m.sha256);
      files.delete(m.id);
    },
  };
  s.fx = MeshFx.sessionFx(s, shared);
  sessions.set(id, s);
  return s;
}
const way = (id) => MeshFx.facadeFx(() => sessions.get(id === undefined ? selected : id) || null, () => [...sessions.values()], shared);
const receivers = () => {
  const fx = way();
  fx.pressure((id) => (files.get(id) && files.get(id).slow ? new Promise((ok) => setTimeout(ok, files.get(id).slow)) : null));
  fx.receiver({
    target: async (id, size, rs) => {
      const f = files.get(id);
      if (!f || f.size !== size || f.got || rs) return null;
      f.taken = true;
      return f.path;
    },
    untarget: (id) => { files.get(id).taken = false; say('untarget', '', id); },
    progress: (id, n) => { files.get(id).got += n; },
    adopt: (id) => { say('adopt', '', id, files.get(id).got); files.delete(id); },
    fail: (id, why) => { say('fail', '', id, why); files.delete(id); },
  });
};
const server = { tls, https: https.createServer(tls, (req, res) => { if (!MeshFx.route(sessions.values(), req, res)) { res.writeHead(404); res.end(); } }) };
server.https.requestTimeout = 0; // as server.js
MeshFx.attachServer(shared, server);
server.https.listen(0, '0.0.0.0', () => say('port', server.https.address().port));

require('readline').createInterface({ input: process.stdin }).on('line', async (l) => {
  const o = JSON.parse(l), { id } = o;
  if (o.op === 'receivers') receivers();
  else if (o.op === 'link' || o.op === 'ctx') {
    const s = ensure(o.s);
    if (o.op === 'link') s.link = o.w ? { fx: MeshFx.token(o.w), fx2Port: MeshFx.fx2Port(o.w), pairing: o.pairing } : null;
    else s.ctx = o.w || null;
    s.fx.reset();
    if (s.fx2v) s.fx2v.need(!!(s.link || s.ctx));
    say(o.op, o.s);
  } else if (o.op === 'select') selected = o.s;
  else if (o.op === 'wait') { if (shared.fx2) shared.fx2.warm(); const w = server.fx2Wait ? server.fx2Wait(1500) : null; if (w) await w; say('wait', server.fx2Port ? server.fx2Port() : 0); }
  else if (o.op === 'hello') { const link = {}; MeshFx.attachLink(shared, link); say('hello', !!link.fx2Hello()); }
  else if (o.op === 'read') say('read', MeshFx.token(o.w), MeshFx.fx2Port(o.w));
  else if (o.op === 'running') say('running', !!shared.fx2 && shared.fx2.fx2.state !== 'stopped');
  else if (o.op === 'bytes') { say('bytes', bytes); bytes = false; }
  else if (o.op === 'accept') { files.set(id, { path: o.path, size: o.size, slow: o.slow, got: 0, seq: 0 }); say('accepted', id); }
  else if (o.op === 'send') {
    let sent = 0;
    const fx = way(o.s), to = o.s === undefined ? selected : o.s;
    fx.send(id, o.path, o.size, (n) => { sent += n; }, null).then((sha256) => say('sent', to, id, sent, { t: 'file.end', id, sha256, ...(o.s === undefined ? way(to) : fx).endFields(id) }), (e) => say('unsent', to, id, e.message, !!e.early));
  } else if (o.op === 'message') { const s = ensure(o.s); if (!s.fx.incoming(o.m)) s._deliver(o.m); }
  else if (o.op === 'cancel') way(o.s).cancel(id);
  else if (o.op === 'state') {
    const fx = way(o.s), d = fx.describe();
    say('state', d.last ? { ...d, last: { ...d.last, at: 0 } } : d, fx.usable(), fx.resumable(), fx.parallel, fx.parallelFor(100), fx.parallelFor(1 << 20), fx.endFields('none'));
  }
}).on('close', () => process.exit(0));
