// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer that can't take connections (a managed Mac whose firewall refuses them) but can make
// them: the phone listens (Connection › Let computers connect), this computer dials it and hands that
// connection to its own session server, as shared/relay.js does for Your own relay. To the server it's
// a network connection like any other: TLS with its certificate (the phone pins it), the token, pairing,
// and every feature run unchanged, the phone being the client of the session.
//
// Wire (one line each way, then the session's TLS):
//   computer → phone: "TDD1 <this computer's id>\n"      phone → computer: "ok\n" | "no\n"
//
//   dialPhone({ server, address, port, id }) → Promise<net.Socket>; rejects with an Error whose
//   .code is 'refused' | 'unreachable' | 'busy' | 'timeout' | 'bad_reply'.
'use strict';

const net = require('net');

const DEFAULT_PORT = 47807;
const CONNECT_MS = 8000;
const REPLY_MS = 8000;

const fail = (code, message) => Object.assign(new Error(message), { code });

// "ip", "ip:port" → { address, port } | null (IPv4 or a name; an IPv6 literal goes in brackets).
function parseTarget(text, fallbackPort = DEFAULT_PORT) {
  const v = String(text || '').trim();
  let m = /^\[([0-9a-fA-F:.]+)\](?::(\d{1,5}))?$/.exec(v);
  if (!m) m = /^([A-Za-z0-9.-]{1,253})(?::(\d{1,5}))?$/.exec(v);
  if (!m) return null;
  const port = m[2] ? Number(m[2]) : fallbackPort;
  return port > 0 && port < 65536 ? { address: m[1], port } : null;
}

function dialPhone({ server, address, port = DEFAULT_PORT, id }) {
  return new Promise((resolve, reject) => {
    if (!server || !server.https) return reject(fail('unreachable', 'No session server'));
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(id || ''))) return reject(fail('bad_reply', 'This computer has no id yet'));
    const s = net.connect({ host: address, port });
    let done = false;
    let buf = Buffer.alloc(0);
    const finish = (err, rest) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.removeListener('data', onData);
      s.removeListener('error', onErr);
      s.removeListener('close', onClose);
      if (err) { s.destroy(); return reject(err); }
      if (rest && rest.length) s.unshift(rest);
      s.setNoDelay(true);
      s.setKeepAlive(true, 30000);
      // A session server takes it from here (synchronously, so nothing read is lost); its remote address is the phone's, as for any client.
      server.https.emit('connection', s);
      resolve(s);
    };
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      const i = buf.indexOf(10);
      if (i < 0) return buf.length > 64 ? finish(fail('bad_reply', 'Not a TwinDesk phone')) : undefined;
      const line = buf.subarray(0, i).toString('utf8').trim();
      if (line === 'ok') return finish(null, buf.subarray(i + 1));
      finish(line === 'no' ? fail('busy', 'The phone isn’t accepting a computer now') : fail('bad_reply', 'Not a TwinDesk phone'));
    };
    const onErr = (e) => finish(e.code === 'ECONNREFUSED' ? fail('refused', 'Nothing answers there. Is “Let computers connect” on?') : fail('unreachable', e.message));
    const onClose = () => finish(fail('bad_reply', 'The phone closed the connection'));
    const timer = setTimeout(() => finish(fail('timeout', 'The phone didn’t answer')), CONNECT_MS + REPLY_MS);
    s.once('connect', () => s.write(`TDD1 ${id}\n`));
    s.on('data', onData);
    s.on('error', onErr);
    s.on('close', onClose);
  });
}

module.exports = { dialPhone, parseTarget, DEFAULT_PORT };
