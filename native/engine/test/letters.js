// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Makes ../letters.h: which characters are letters or marks, which are Latin, and their capitals. node letters.js > ../letters.h
'use strict';
const each = (fn) => { for (let c = 0; c < 0x110000; c++) if (c < 0xd800 || c > 0xdfff) fn(c, String.fromCodePoint(c)); };
const ranges = (re) => { const o = []; each((c, s) => { if (!re.test(s)) return; const l = o[o.length - 1]; if (l && l[1] === c - 1) l[1] = c; else o.push([c, c]); }); return o; };
const changes = (to) => { const o = [], many = []; each((c, s) => { const t = to(s); if (t === s) return; if ([...t].length > 1) return void many.push([c, t]); const by = t.codePointAt(0) - c, l = o[o.length - 1]; if (l && l[3] === by && (l[0] === l[1] ? c - l[1] <= 2 : c - l[1] === l[2])) { l[2] = c - l[1]; l[1] = c; } else o.push([c, c, 1, by]); }); return [o, many]; };
const hex = (n) => (n < 0 ? `-0x${(-n).toString(16)}` : `0x${n.toString(16)}`);
const wrap = (l) => { let o = '', line = ' '; for (const x of l) { if (line.length + x.length > 150) { o += line + '\n'; line = ' '; } line += ` ${x},`; } return o + line; };
const table = (type, name, l) => `inline constexpr ${type} ${name}[] = {\n${wrap(l)}\n};`;
const [up, ups] = changes((s) => s.toUpperCase()), [low, lows] = changes((s) => s.toLowerCase());
const bytes = (t) => `"${[...Buffer.from(t)].map((b) => `\\x${b.toString(16)}`).join('')}"`;
console.log(`// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Made by test/letters.js from Unicode ${process.versions.unicode}, as JavaScript has it. Don't edit it here.
#pragma once
#include <cstdint>

namespace td {
namespace letters {

struct Range {
  uint32_t from, to;
};
struct Change { // every step-th from the first to the last
  uint32_t from, to, step;
  int32_t by;
};
struct Whole { // into more than one
  uint32_t from;
  const char *to;
};
${table('Range', 'kLetters', ranges(/^[\p{L}\p{M}\u200c\u200d]$/u).map((x) => `{${x.map(hex)}}`))}
${table('Range', 'kAlone', ranges(/^\p{L}$/u).map((x) => `{${x.map(hex)}}`))}
${table('Range', 'kLatin', ranges(/^\p{Script=Latin}$/u).map((x) => `{${x.map(hex)}}`))}
${table('Change', 'kUpper', up.map((x) => `{${x.map(hex)}}`))}
${table('Change', 'kLower', low.map((x) => `{${x.map(hex)}}`))}
${table('Whole', 'kUpperWhole', ups.map(([c, t]) => `{${hex(c)}, ${bytes(t)}}`))}
${table('Whole', 'kLowerWhole', lows.map(([c, t]) => `{${hex(c)}, ${bytes(t)}}`))}

} // namespace letters
} // namespace td`);
