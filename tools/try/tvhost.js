// Temporary: a stand-in computer for the TV app in an emulator: welcome, pings, drops, files both ways, mirroring.
const https = require('https'), crypto = require('crypto'), fs = require('fs'), { WebSocketServer } = require('ws');
const TOKEN = 'a'.repeat(64), FX = 'b'.repeat(32), say = (...a) => console.log('HOST', ...a);
const files = {}, sent = {}; let ws = null, conns = 0, tls = 0, resumed = 0, mirror = { frames: 0, bytes: 0, bad: 0, keys: 0, w: 0, h: 0 };
const send = (m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));
const srv = https.createServer({ key: fs.readFileSync('key.pem'), cert: fs.readFileSync('cert.pem') }, (q, r) => {
  const id = decodeURIComponent(q.url.split('/').pop());
  if (q.url.startsWith('/twindesk/mirror')) {
    let b = Buffer.alloc(0);
    q.on('data', (d) => { b = Buffer.concat([b, d]); mirror.bytes += d.length;
      while (b.length >= 12) {
        if (b[0] === 0x80 && b.readUInt32BE(4) < 5000 && b.readUInt32BE(4) > 0) { mirror.w = b.readUInt32BE(4); mirror.h = b.readUInt32BE(8); b = b.subarray(12); continue; }
        const n = b.readUInt32BE(8); if (b.length < 12 + n) break;
        if (n > 5e6 || b.readUInt32BE(12) !== 1) mirror.bad++; // each frame starts 00 00 00 01
        if (b[0] & 0x20) mirror.keys++; mirror.frames++; b = b.subarray(12 + n);
      } });
    q.on('close', () => r.end()); return;
  }
  if (q.headers['x-twindesk-fx'] !== FX) { r.statusCode = 403; return r.end(); }
  if (q.method === 'GET') { r.setHeader('content-length', files[id].length); return r.end(files[id]); }
  const h = crypto.createHash('sha256'); q.on('data', (d) => h.update(d)); q.on('end', () => { sent[id] = h.digest('hex'); r.end('ok'); });
});
srv.on('secureConnection', (s) => { tls++; if (s.isSessionReused()) resumed++; });
new WebSocketServer({ server: srv }).on('connection', (w) => {
  conns++; ws = w;
  w.on('message', (t) => {
    const m = JSON.parse(t);
    if (m.t === 'hello') { say('hello', m.token === TOKEN); send({ t: 'welcome', v: m.v, macId: 'pc1', macName: 'Test PC', os: 'linux', fx: FX }); }
    else if (m.t === 'ping') send({ t: 'pong', ts: m.ts });
    else if (m.t === 'file.accept') { send({ t: 'file.pull', id: m.id }); send({ t: 'file.end', id: m.id, sha256: crypto.createHash('sha256').update(files[m.id]).digest('hex') }); }
    else if (m.t === 'file.offer') { say('tv offers', m.name, m.size); send({ t: 'file.accept', id: m.id }); }
    else if (m.t === 'file.end') say('from tv', sent[m.id] === m.sha256 ? 'ok' : 'BAD');
    else if (['file.done', 'files.done', 'file.refuse', 'phone.mirror.state', 'phone.info', 'audio.policy'].includes(m.t) || (m.t === 'file.pull')) say(JSON.stringify(m).slice(0, 220));
  });
  w.on('close', () => say('closed'));
});
srv.listen(47800, '0.0.0.0', () => say('up'));
setInterval(() => send({ t: 'ping', ts: Date.now() }), 1000);
// Orders, one a line: drop | files <count> <bytes> | mirror on|off | count
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const [c, a, b] = l.split(' ');
  if (c === 'drop') ws && ws.terminate();
  if (c === 'files') for (let i = 0; i < +a; i++) { const id = `f${Date.now()}-${i}`; files[id] = crypto.randomBytes(+b); send({ t: 'file.offer', id, name: `t${i}.png`, size: +b, drop: 'send', batch: id.slice(0, 14), rel: `t${i}.png`, index: i, count: +a, bytes: a * b }); }
  if (c === 'mirror') send({ t: 'phone.mirror.want', on: a === 'on', key: 'k1', fps: 60, bitrate: 4000000 });
  if (c === 'count') say(`connections ${conns}, tls ${tls}, resumed ${resumed}, mirror ${JSON.stringify(mirror)}`);
});
