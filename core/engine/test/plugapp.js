// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Makes plugnode/app.h: TwinDesk 3's own code behind what plugins ask of TwinDesk (shared/plugin-services.js and what it uses), as it is, for the
// plugins' script engine. plugnode/host.inc gives it the app it asks.   node test/plugapp.js make | check
'use strict';

const fs = require('fs');
const path = require('path');

const shared = path.join(__dirname, '..', '..', '..', 'shared'), out = path.join(__dirname, '..', 'plugnode', 'app.h');
const FILES = ['plugin-services', 'plugin-control', 'plugin-computer', 'plugin-watch', 'plugin-screen', 'plugin-input', 'plugin-trackpad', 'plugin-phonewindow', 'plugin-peer-files', 'plugin-phone', 'plugin-model', 'crossanim', 'deck-catalog',
  'deck-model', 'deck-icons', 'search-index', 'modules', 'screen-mesh', 'navlayout', 'mpris', 'web/pcmedia'];
const PIECE = 15000; // Microsoft's compiler takes 16 KB in one

// Lines that are only a comment don't go along; in a template literal none starts so.
const lean = (t) => t.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').replace(/\n{2,}/g, '\n');
function pieces(name, text) {
  const l = [];
  let at = '';
  for (const line of text.split(/(?<=\n)/)) {
    for (let rest = line; rest;) {
      if (at && Buffer.byteLength(at + rest) > PIECE) { l.push(at); at = ''; }
      let n = rest.length;
      while (Buffer.byteLength(rest.slice(0, n)) > PIECE) n = Math.floor(n * 0.9);
      if (/[\ud800-\udbff]/.test(rest[n - 1])) n--;
      at += rest.slice(0, n);
      rest = rest.slice(n);
    }
  }
  l.push(at);
  if (l.some((x) => x.includes(')js"'))) throw new Error(name);
  return l.map((x) => `    {"${name}", R"js(${x})js"},\n`).join('');
}
const P = require(path.join(shared, 'protocol.js'));
const T = Object.fromEntries([...new Set(['plugin-services', 'plugin-phonewindow', 'plugin-control'].flatMap((f) => [...fs.readFileSync(path.join(shared, `${f}.js`), 'utf8').matchAll(/\bT\.([A-Z_]+)/g)].map((m) => m[1])))].sort().map((k) => [k, P.T[k]]));
const protocol = `'use strict';\nconst T = ${JSON.stringify(T)};\nmodule.exports = { T, SIDES: ${JSON.stringify(P.SIDES)}, HOTKEYS: ${JSON.stringify(P.HOTKEYS)}, isPhoneOs: (os) => ${JSON.stringify(Object.values(P.OS).filter(P.isPhoneOs))}.includes(os), opposite: (s) => (${JSON.stringify(Object.fromEntries(P.SIDES.map((s) => [s, P.opposite(s)])))})[s] };\n`;
const made = `// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Made by test/plugapp.js from shared/*.js, without the lines that are only a comment. Don't edit it here.
// Pieces of one name belong together: Microsoft's compiler takes 16 KB of text in one.
#pragma once

namespace td::plug {

inline const NodeModule kApp[] = {
${pieces('protocol', protocol)}${FILES.map((f) => pieces(f, lean(fs.readFileSync(path.join(shared, `${f}.js`), 'utf8')))).join('')}};

} // namespace td::plug
`;
if (process.argv[2] === 'make') fs.writeFileSync(out, made);
else if (fs.readFileSync(out, 'utf8') !== made) { console.error('plugnode/app.h isn’t what shared/ has now: node test/plugapp.js make'); process.exit(1); } else console.log('plugapp: as in shared/');
