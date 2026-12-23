// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clear All on Clipboard and Notifications (#543): every app's window can ask for both, its main process
// answers, and its notifications have it. Run: node shared/test/clear-recent.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
for (const app of ['mac', 'windows', 'linux']) for (const dir of [app, app + '/mesh']) {
  const preload = read(`${dir}/${app === 'mac' ? 'preload-control.js' : 'preload-app.js'}`);
  const ipc = read(`${dir}/ipc.js`);
  for (const name of ['clearHistory', 'clearNotifHistory']) {
    assert.ok(new RegExp(`\\b${name}\\b`).test(preload), `${dir}: the window has ${name}`);
    assert.ok(new RegExp(app === 'mac' ? `\\b${name}\\(\\) \\{` : `handle\\('${name}'`).test(ipc), `${dir}: ${name} is answered`);
  }
  const notifs = read(`${dir}/notifs.js`);
  assert.ok(/clearHistory\(\)/.test(notifs) || (/withMeshPhoneActions\(/.test(notifs) && /clearHistory\(\)/.test(read('shared/notifacts.js'))), `${dir}: its notifications clear`);
}
console.log('clear-recent: ok');
