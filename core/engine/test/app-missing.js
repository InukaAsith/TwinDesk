// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The main window's own files, against a window that reports even a missing page as loaded.
'use strict';
const assert = require('node:assert/strict'), fs = require('fs'), os = require('os'), path = require('path');
const { Win, until } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), platform = { win32: 'windows', darwin: 'mac' }[process.platform] || 'linux';
const exe = process.argv[2] || path.join(ROOT, 'core/engine/out/twindesk-engine' + (platform === 'windows' ? '.exe' : ''));
const preload = platform === 'mac' ? 'preload-control.js' : 'preload-app.js', page = platform === 'mac' ? 'control.html' : 'app.html';

class Shell extends Win {
  _on(m) {
    if (m.op !== 'message') return super._on(m);
    this.messages.push(m);
    this.event({ r: m.i, err: 'the dialog could not be shown' });
  }
}

async function check(missing, unreadable) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tdmissing-')), app = path.join(root, platform), data = path.join(root, 'data');
  let w;
  try {
    fs.cpSync(path.join(ROOT, platform), app, { recursive: true });
    for (const dir of ['core', 'shared']) fs.symlinkSync(path.join(ROOT, dir), path.join(root, dir), 'junction');
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ app: { tcpPort: 47980, udpPort: 47981 }, ui: { language: 'en' }, updates: { auto: false } }));
    if (unreadable) {
      const file = path.join(app, missing);
      fs.chmodSync(file, 0);
      assert.throws(() => fs.readFileSync(file), { code: 'EACCES' });
    } else if (missing) fs.unlinkSync(path.join(app, missing));
    w = new Shell(exe, app, data, { XDG_CONFIG_HOME: path.join(root, 'config'), XDG_DATA_HOME: path.join(root, 'share'), PORTABLE_EXECUTABLE_FILE: '' });
    w.messages = [];
    if (missing) {
      await until(`a native message for ${missing}`, () => {
        assert.equal(w.code, null, w.log);
        return w.messages.length;
      }, 5000);
      assert.equal(w.id, 0, 'no main window sent to the shell');
      w.event({ e: 'activate' });
      assert.equal(await w.quit(), 0);
      assert.equal(w.messages.length, 1);
      assert.equal(w.messages[0].type, 'error');
      assert.match(w.messages[0].message, /files are missing/i);
      assert.match(w.messages[0].detail, /install TwinDesk again/i);
      const log = fs.readFileSync(path.join(data, 'logs', 'TwinDesk.log'), 'utf8');
      assert.ok(log.includes('missing: ' + path.join(app, missing)), log);
    } else {
      await w.up();
      fs.unlinkSync(path.join(app, page));
      w.event({ e: 'load', id: w.id, at: 'fail', why: 'a reload failed' });
      assert.equal(await w.quit(), 0);
      assert.equal(w.messages.length, 0);
    }
  } finally {
    if (w && w.code === null) await w.quit();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

(async () => {
  const cases = [[preload], [page], ['']];
  if (process.getuid?.() > 0) cases.push([page, true]);
  for (const [missing, unreadable] of cases) {
    const what = unreadable ? `unreadable ${missing}` : missing || 'all files present, then a failed reload and quit';
    try { await check(missing, unreadable); console.log('ok   ' + what); }
    catch (e) { console.error('FAIL ' + what + ': ' + e.message); process.exitCode = 1; }
  }
})();
