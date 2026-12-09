// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Text on a picture (shared/plugin-ocr.js): where PaddleOCR's Python is looked for, PaddleOCR first wherever
// it's installed (a stand-in companion: its lines, boxes and quadrilaterals as they come), the system's own
// OCR (the helper) where it isn't, and nothing on Linux without it. Run with: node shared/test/plugin-ocr.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ocrService, paddlePython, PADDLE_SCRIPT } = require('../plugin-ocr.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ocr-'));
const png = Buffer.from('not really a png');

(async () => {
  try {
    assert.ok(fs.existsSync(PADDLE_SCRIPT), 'shared/ocr/paddleocr-agent.py is where the service looks');
    // Where the Python is.
    assert.strictEqual(paddlePython({ TWINDESK_PADDLEOCR_PYTHON: '/x/python' }, '/home/a', 'linux'), '/x/python');
    assert.strictEqual(paddlePython({}, tmp, 'linux'), 'python3', 'Linux: the system’s, if it has PaddleOCR');
    assert.strictEqual(paddlePython({}, tmp, 'win32'), '', 'Windows without one: its own OCR');
    const venv = path.join(tmp, 'Local', 'TwinDesk', 'paddleocr', 'Scripts');
    fs.mkdirSync(venv, { recursive: true });
    fs.writeFileSync(path.join(venv, 'python.exe'), '');
    assert.strictEqual(paddlePython({ LOCALAPPDATA: path.join(tmp, 'Local') }, tmp, 'win32'), path.join(venv, 'python.exe'));

    // A stand-in companion: PaddleOCR's lines as they come (box, quadrilateral, words), on the GPU.
    const fake = path.join(tmp, 'fake.py');
    fs.writeFileSync(fake, [
      'import json, sys, os',
      'print(json.dumps({"event": "ready"}), flush=True)',
      'for line in sys.stdin:',
      '    c = json.loads(line)',
      '    assert os.path.isfile(c["path"])',
      '    print(json.dumps({"id": c["id"], "ok": True, "language": c["lang"], "device": "gpu:0", "lines": [{"text": "Hola", "score": 0.99, "x": 1, "y": 2, "w": 30, "h": 10, "poly": [[1, 2], [31, 2], [31, 12], [1, 12]], "words": [{"text": "Hola", "x": 1, "y": 2, "w": 30, "h": 10}]}]}), flush=True)',
    ].join('\n'));
    const helperCalls = [];
    const helper = () => ({ request: async (cmd, a) => { helperCalls.push([cmd, fs.existsSync(a.path)]); return { language: 'es-MX', lines: [{ text: 'native', x: 0, y: 0, w: 1, h: 1, words: [] }] }; } });
    const withPaddle = ocrService({ platform: 'win32', python: 'python3', script: fake, helper, locale: 'es-MX', check: () => '', log: () => {} });
    assert.strictEqual(withPaddle.available(), '');
    assert.strictEqual(withPaddle.engine(), 'paddleocr');
    const r = await withPaddle.read(png);
    assert.deepStrictEqual([r.engine, r.device, r.language], ['paddleocr', 'gpu:0', 'es'], 'the locale’s language as PaddleOCR names it');
    assert.deepStrictEqual(r.lines[0].poly, [[1, 2], [31, 2], [31, 12], [1, 12]]);
    assert.strictEqual(helperCalls.length, 0, 'not the system’s');
    withPaddle.stop();
    assert.deepStrictEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(`twindesk-ocr-${process.pid}-`)), [], 'the picture is gone');

    // Installed while TwinDesk runs: seen within a minute, not never.
    let installed = false;
    const realNow = Date.now;
    const later = ocrService({ platform: 'win32', python: 'python3', script: fake, helper, check: () => (installed ? '' : 'PaddleOCR isn’t installed for python3'), log: () => {} });
    assert.strictEqual(later.engine(), 'windows');
    installed = true;
    assert.strictEqual(later.engine(), 'windows', 'not looked at again at once');
    Date.now = () => realNow() + 61000;
    try { assert.strictEqual(later.engine(), 'paddleocr', 'a minute later: there'); } finally { Date.now = realNow; }
    later.stop();

    // Windows without PaddleOCR: the helper's OCR.
    const native = ocrService({ platform: 'win32', python: '', helper, log: () => {} });
    assert.strictEqual(native.engine(), 'windows');
    assert.strictEqual((await native.read(png)).lines[0].text, 'native');
    assert.deepStrictEqual(helperCalls.pop(), ['ocr', true], 'it got the picture as a file');
    // Linux without PaddleOCR: none, and why.
    const none = ocrService({ platform: 'linux', python: path.join(tmp, 'no-python'), log: () => {} });
    assert.match(none.available(), /isn’t there|isn’t installed/);
    await assert.rejects(none.read(png), /reading text/);
    console.log('plugin-ocr: ok');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
