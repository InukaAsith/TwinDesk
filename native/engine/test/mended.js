// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's files as the tests compare with them where the C++ does better on purpose (docs/native-progress.md, Different on purpose): what the file
// says is changed as it's loaded, the file stays. mend('shared/vcard.js', [from, to], …), before it's required.
'use strict';
const fs = require('fs'), path = require('path'), Module = require('module');
const all = new Map(), was = Module._extensions['.js'];
Module._extensions['.js'] = (m, file) => {
  const l = all.get(file);
  if (!l) return was(m, file);
  let t = fs.readFileSync(file, 'utf8');
  for (const [from, to] of l) {
    if (t.split(from).length !== 2) throw new Error(`${file} doesn't have this once: ${from}`);
    t = t.split(from).join(to);
  }
  m._compile(t, file);
};
module.exports = (file, ...l) => all.set(path.join(__dirname, '../../..', file), l);
