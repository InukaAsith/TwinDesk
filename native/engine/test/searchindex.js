// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Makes ../searchindex.h from shared/search-index.js, as the computers' apps have it: node searchindex.js --write
// Without that, checks it's up to date and that the C++ says the same: node searchindex.js <program>
'use strict';
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { PAGES, ENTRIES, forApp } = require('../../../shared/search-index.js');
const FILE = path.join(__dirname, '../searchindex.h');
const q = JSON.stringify, desk = { mac: 1, windows: 2, linux: 4 };
const on = (e) => { const l = e.on ? e.on.split(' ') : null; return Object.keys(desk).reduce((a, k) => a | (!l || l.includes(k) || l.includes('desk') ? desk[k] : 0), 0); };
const text = `// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Made by test/searchindex.js from shared/search-index.js. Don't edit it here.
// The pages and what's on them, for the engine (plugins ask for them). The search itself is the page's (ui-search.js).
#pragma once
#include <vector>

namespace td {
namespace searchindex {

enum App { Mac = 1, Windows = 2, Linux = 4 };
struct Page {
  const char *key, *mac, *win; // the sidebar's id on a Mac, and on Windows and Linux; "": it hasn't got it
};
struct Entry {
  const char *title; // English: to be translated
  const char *page, *words;
  int on; // which apps
};
inline constexpr Page kPages[] = {
${Object.entries(PAGES).map(([k, p]) => `  {${q(k)}, ${q(p.mac || p.desk || '')}, ${q(p.win || p.desk || '')}},`).join('\n')}
};
inline constexpr Entry kEntries[] = {
${ENTRIES.filter(on).map((e) => `  {${q(e.t)}, ${q(e.page)}, ${q(e.k)}, ${on(e)}},`).join('\n')}
};

struct Found {
  const char *id; // the sidebar's
  const Entry *entry;
};
inline std::vector<Found> forApp(App app) {
  std::vector<Found> o;
  for (const Entry &e : kEntries) {
    if (!(e.on & app)) continue;
    for (const Page &p : kPages) if (std::string_view(p.key) == e.page && *(app == Mac ? p.mac : p.win)) o.push_back({app == Mac ? p.mac : p.win, &e});
  }
  return o;
}

} // namespace searchindex
} // namespace td
`.replace('#include <vector>', '#include <string_view>\n#include <vector>');
if (process.argv[2] === '--write') return void fs.writeFileSync(FILE, text);
const fail = (why) => { console.log(`FAIL searchindex: ${why}`); process.exit(1); };
if (fs.readFileSync(FILE, 'utf8').replace(/\r/g, '') !== text) fail('searchindex.h is old. node native/engine/test/searchindex.js --write');
const want = ['mac', 'windows', 'linux'].map((a) => forApp(a).map((e) => [e.id, e.t, e.k]));
if (cp.execFileSync(process.argv[2]).toString().trim() !== JSON.stringify(want)) fail('not the same as forApp()');
console.log(`searchindex: ok, ${want.map((l) => l.length).join(', ')} entries`);
