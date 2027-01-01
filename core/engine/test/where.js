// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which function a Windows crash report's "Fault offset" is in: node where.js <twindesk-engine.map> <offset in hex>…
'use strict';
const [map, ...at] = process.argv.slice(2);
const text = require('fs').readFileSync(map, 'latin1'), base = parseInt(/Preferred load address is ([0-9a-f]+)/i.exec(text)[1], 16);
const all = [...text.matchAll(/^ [0-9a-f]{4}:[0-9a-f]{8}\s+(\S+)\s+([0-9a-f]{16})\s.*?(\S+)\r?$/gmi)].map((m) => [parseInt(m[2], 16) - base, m[1], m[3]]).sort((a, b) => a[0] - b[0]);
for (const a of at) { const x = parseInt(a, 16), f = all.filter((y) => y[0] <= x).pop(); console.log(`${a}: ${f ? `${f[1]} +${(x - f[0]).toString(16)}  (${f[2]})` : '?'}`); }
