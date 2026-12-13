// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The AT-SPI companion's wrapper (shared/plugin-atspi.js) with stand-in scripts: requests and answers,
// errors, and a system without AT-SPI for Python. No desktop needed. Run with: node shared/test/plugin-atspi.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { atspiAgent, SCRIPT } = require('../plugin-atspi.js');
const { helperUi } = require('../plugin-input.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-atspi-'));
const write = (name, body) => { const p = path.join(tmp, name); fs.writeFileSync(p, body); return p; };

(async () => {
  try {
    assert.ok(fs.existsSync(SCRIPT), 'linux/atspi-agent.py is where the wrapper looks');
    // A stand-in that answers like the real one.
    const ok = write('ok.py', [
      'import json, sys',
      'print(json.dumps({"event": "ready"}), flush=True)',
      'for line in sys.stdin:',
      '    c = json.loads(line)',
      '    if c["cmd"] == "uiaTree":',
      '        r = {"wid": "1.0", "title": "T", "app": "A", "elements": [{"rid": "at1", "role": "Button", "name": "Go", "actions": ["invoke"], "enabled": True}], "truncated": False, "ok": True}',
      '    elif c["cmd"] == "uiaAct":',
      '        r = {"ok": False, "error": "stale: read the window again"} if c["rid"] != "at1" else {"ok": True, "element": {"rid": "at1", "role": "Button", "name": "Go", "actions": ["invoke"]}}',
      '    elif c["cmd"] == "uiaStatus":',
      '        r = {"ok": True, "enabled": False}',
      '    else:',
      '        r = {"ok": False, "error": "unknown command"}',
      '    r["id"] = c["id"]',
      '    print(json.dumps(r), flush=True)',
    ].join('\n'));
    const agent = atspiAgent({ script: ok, log: () => {} });
    const ui = helperUi({ helper: () => agent, busy: () => '', platform: 'linux', log: () => {}, guard: () => {} });
    assert.deepStrictEqual(ui.can(), { tree: true, act: true, why: '' });
    const t = await ui.tree('1.0');
    assert.deepStrictEqual([t.window_id, t.title, t.app, t.elements[0].name, t.elements[0].bounds], ['1.0', 'T', 'A', 'Go', null], 'no bounds: none made up');
    assert.strictEqual((await ui.act('at1', 'invoke')).element.name, 'Go');
    await assert.rejects(ui.act('at9', 'invoke'), /stale/);
    assert.deepStrictEqual(await ui.status(), { enabled: false });
    agent.stop();

    // No AT-SPI for Python: it says why, and nothing is offered.
    const none = write('none.py', 'import json\nprint(json.dumps({"event": "unavailable", "why": "AT-SPI for Python isn’t installed"}), flush=True)\nimport sys\nsys.exit(3)\n');
    const a2 = atspiAgent({ script: none, log: () => {} });
    await assert.rejects(a2.request('uiaTree', {}), /isn’t installed/);
    const ui2 = helperUi({ helper: () => a2, busy: () => '', platform: 'linux', log: () => {} });
    assert.strictEqual(ui2.can().tree, false);
    assert.match(ui2.can().why, /isn’t installed/);
    // No such script (a build without it).
    const a3 = atspiAgent({ script: path.join(tmp, 'missing.py') });
    assert.match(a3.available(), /isn’t in this build/);
    console.log('plugin-atspi: ok');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
