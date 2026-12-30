// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Why a lane now and then never comes up on a Mac: does the system give the lane's socket (IPv6 with IPv4) a port that
// someone else has on IPv4, so that packets to 127.0.0.1 go there? Only looks and says. node ports.js
'use strict';
const dgram = require('dgram');
const bind = (type, more) => new Promise((yes, no) => { const s = dgram.createSocket({ type, ...more }); s.once('error', no); s.bind(0, () => yes(s)); });
(async () => {
  if (!await bind('udp6', { ipv6Only: false }).then((s) => (s.close(), true), () => false)) return console.log('no IPv6 here: a lane is on IPv4 alone');
  const v4 = [], both = [], count = 900;
  for (let n = 0; n < count; n++) v4.push(await bind('udp4'));
  for (let n = 0; n < count; n++) both.push(await bind('udp6', { ipv6Only: false }));
  const taken = new Set(v4.map((s) => s.address().port)), got = new Set(), from = await bind('udp4');
  for (const s of both) s.on('message', () => got.add(s));
  for (let k = 0; k < 5; k++) for (const s of both) { from.send('x', s.address().port, '127.0.0.1'); await new Promise((w) => setTimeout(w, 1)); }
  const same = both.filter((s) => taken.has(s.address().port)), deaf = both.filter((s) => !got.has(s));
  const ports = both.map((s) => s.address().port);
  console.log(`${process.platform}: ${count} ports on IPv4, ${count} for lanes (${Math.min(...ports)} to ${Math.max(...ports)}): ${same.length} are the same port, ${deaf.length} never get a packet, ${deaf.filter((s) => same.includes(s)).length} of them the same`);
  process.exit(0);
})();
