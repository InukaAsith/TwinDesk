// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phones light the edge with the computers' own page (shared/flick.html, flick-page.js): their copy in the apps' web pages is
// the same, and it takes a still that comes later. Run: node shared/test/flick-phone-page.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8').replace(/\r\n/g, '\n');
for (const f of ['flick.html', 'flick-page.js']) assert.strictEqual(read('android/app/src/main/assets/web/' + f), read('shared/' + f), `copy shared/${f} to android/app/src/main/assets/web`);
assert.match(read('shared/flick-page.js'), /m\.do === 'screen'\) under\(m\.screen\)/);
console.log('flick-phone-page: ok');
