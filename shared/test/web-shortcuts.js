// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Add to Shortcuts downloads web/shortcuts/<name>.shortcut: the file name stays the
// English one on disk in every language, only the title shown is translated.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const app = fs.readFileSync(path.join(__dirname, '../../web/app.js'), 'utf8');
for (const name of ['Copy from computer', 'Send clipboard', 'Send to computer', 'Send to Drop']) {
  assert.ok(fs.existsSync(path.join(__dirname, '../../web/shortcuts', name + '.shortcut')), name + ' is on disk');
  assert.ok(app.includes(`'${name}', tr('${name}')`), name + ' downloads by its English file name');
}
console.log('web shortcuts: English file names, translated titles');
