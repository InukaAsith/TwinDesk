// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For updates.js, beside it, as that waits for the program: a server with a certificate of its own, or a proxy that writes
// down who was asked for and lets nobody through.
'use strict';
const fs = require('fs'), path = require('path'), [dir, asked] = process.argv.slice(2);
const s = dir === 'proxy' ? require('http').createServer().on('connect', (q, c) => { fs.appendFileSync(asked, q.url + '\n'); c.end('HTTP/1.1 502 No\r\n\r\n'); })
  : require('https').createServer({ key: fs.readFileSync(path.join(dir, 'k')), cert: fs.readFileSync(path.join(dir, 'c')) }, (q, a) => a.end('x'));
s.listen(0, dir === 'proxy' ? '127.0.0.1' : 'localhost', () => process.send(s.address().port));
