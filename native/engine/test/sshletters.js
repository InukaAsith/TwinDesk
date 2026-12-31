// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Makes ../sshletters.h: which letters aliasFor (shared/sshconfig.js) makes a-z and 0-9 of. node sshletters.js > ../sshletters.h
'use strict';
const runs = [], digits = [];
for (let c = 0x80; c < 0x110000; c++) {
  if (c >= 0xd800 && c <= 0xdfff) continue;
  const ch = String.fromCodePoint(c);
  const s = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (s !== '-') { // each with a space after it; nothing: it's left out
    const l = runs[runs.length - 1];
    if (l && l[0] + l[1].length === c && l[1].length < 60) l[1].push(s); else runs.push([c, [s]]);
  }
  if (/^\p{N}$/u.test(ch)) { const l = digits[digits.length - 1]; if (l && l[1] === c - 1) l[1] = c; else digits.push([c, c]); }
}
const wrap = (l) => { let o = '', line = ' '; for (const x of l) { if (line.length > 2 && line.length + x.length > 150) { o += line + '\n'; line = ' '; } line += ` ${x},`; } return o + line; };
console.log(`// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Made by test/sshletters.js from Unicode ${process.versions.unicode}, as JavaScript has it. Don't edit it here.
#pragma once
#include "letters.h"

namespace td {
namespace letters {

// What's left of a letter in \`ssh twindesk-<name>\`: those from the first on, each with a space after it. Any other is a dash.
inline constexpr Whole kPlain[] = {
${wrap(runs.map(([c, l]) => `{0x${c.toString(16)}, "${l.map((s) => s + ' ').join('')}"}`))}
};
inline constexpr Range kNumbers[] = {
${wrap(digits.map(([a, b]) => `{0x${a.toString(16)}, 0x${b.toString(16)}}`))}
};

} // namespace letters
} // namespace td`);
