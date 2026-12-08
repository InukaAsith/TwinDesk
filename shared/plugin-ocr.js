// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Text on a picture for the plugins (part of the `screen` capability: reading what's on the screen is what
// seeing it already allows). PaddleOCR (shared/ocr/paddleocr-agent.py) wherever it's installed, on a CUDA GPU
// when it has one; else the system's own: Windows.Media.Ocr in the Windows helper (windows-helper/src/Ocr.cs),
// Vision in the Mac's (mac-helper/.../Ocr.swift). Linux has no OCR of its own: PaddleOCR or none.
// The picture goes through a temporary file only this user can read, deleted at once.
//   const ocr = ocrService({helper() → the native helper, platform, locale})
//   ocr.available() → '' | why not (any engine); ocr.paddleWhy(), ocr.systemWhy() → '' | why not that one;
//   ocr.info() → {paddle, gpu, gpu_name, device} (PaddleOCR's, here);
//   ocr.read(png, {lang, engine: 'auto' | 'paddle' | 'system', device: 'auto' | 'gpu' | 'cpu'}) →
//   {engine, device, language, width, height, lines: [{text, score?,
//   x, y, w, h, poly? ([[x, y] × 4], PaddleOCR's quadrilateral), words: [{text, x, y, w, h, poly?}]}]}, in the
//   picture's pixels
// PaddleOCR's Python: TWINDESK_PADDLEOCR_PYTHON, else the virtual environment docs/computer-use-plugin.md
// says how to make (Windows: %LOCALAPPDATA%\TwinDesk\paddleocr; the Mac and Linux: ~/.local/share/TwinDesk/
// paddleocr), else python3 (Linux) if it has PaddleOCR.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { pythonAgent } = require('./plugin-atspi.js');

const PADDLE_SCRIPT = path.join(__dirname, 'ocr', 'paddleocr-agent.py');
const RECHECK_MS = 60000;
// A locale's language as PaddleOCR names its models (es-MX → es, zh → ch).
const PADDLE = { en: 'en', es: 'es', fr: 'fr', de: 'de', pt: 'pt', it: 'it', nl: 'nl', zh: 'ch', ja: 'japan', ko: 'korean', ru: 'ru', uk: 'uk', pl: 'pl', tr: 'tr', ar: 'ar' };

function paddlePython(env = process.env, home = os.homedir(), platform = process.platform) {
  if (env.TWINDESK_PADDLEOCR_PYTHON) return env.TWINDESK_PADDLEOCR_PYTHON;
  const venv = platform === 'win32'
    ? path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'TwinDesk', 'paddleocr', 'Scripts', 'python.exe')
    : path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'TwinDesk', 'paddleocr', 'bin', 'python');
  if (fs.existsSync(venv)) return venv;
  return platform === 'linux' ? 'python3' : ''; // Windows and the Mac: their own OCR instead
}

// Whether this Python has PaddleOCR, without loading it (that takes seconds): '' or why not.
function hasPaddle(py) {
  const r = spawnSync(py, ['-I', '-c', 'import importlib.util,sys;sys.exit(0 if importlib.util.find_spec("paddleocr") else 3)'], { timeout: 8000 });
  return r.error ? `${py} isn’t there` : r.status === 0 ? '' : `PaddleOCR isn’t installed for ${py}`;
}

function ocrService({ helper = () => null, platform = process.platform, locale = Intl.DateTimeFormat().resolvedOptions().locale, python = null, script = PADDLE_SCRIPT, check = hasPaddle, log = console.log } = {}) {
  let paddle = null; // Linux: the PaddleOCR companion, started at the first read (its models load once)
  let missing = null; // why PaddleOCR isn't there ('' when it is), looked at without loading it
  let missingAt = 0; // a 'not there' is looked at again after RECHECK_MS: it may be being installed now
  const py = python !== null ? python : paddlePython(process.env, os.homedir(), platform);
  const paddleWhy = () => {
    if (missing === '' || (missing !== null && Date.now() - missingAt < RECHECK_MS)) return missing;
    missingAt = Date.now();
    if (!py) return (missing = 'PaddleOCR isn’t installed');
    if (!fs.existsSync(script)) return (missing = 'the PaddleOCR companion isn’t in this build');
    return (missing = check(py));
  };
  const usePaddle = () => !paddleWhy() && !(paddle && paddle.available());
  const systemWhy = () => (platform === 'linux' ? 'Linux has no OCR of its own' : helper() ? '' : 'the helper isn’t running');
  const paddleNow = () => (paddleWhy() || (paddle && paddle.available()) || '');
  const available = () => (usePaddle() ? '' : platform === 'linux' ? paddleNow() : systemWhy());
  const agent = () => (paddle ||= pythonAgent({ script, python: py, label: 'PaddleOCR', log }));
  let infoCache = null;
  async function info() {
    if (!usePaddle()) return { paddle: false, gpu: false, gpu_name: '', device: '' };
    if (!infoCache) {
      const r = await agent().request('info', {}, 120000); // starting it loads PaddlePaddle: seconds
      infoCache = { paddle: true, gpu: !!r.gpu, gpu_name: r.gpu_name || '', gpu_mem_mb: Number(r.gpu_mem_mb) || 0, device: r.device || '' };
    }
    return infoCache;
  }
  const temp = (png) => {
    const f = path.join(os.tmpdir(), `twindesk-ocr-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
    fs.writeFileSync(f, png, { mode: 0o600 });
    return f;
  };

  async function read(png, { lang = '', engine = 'auto', device = 'auto' } = {}) {
    const why = engine === 'paddle' ? paddleNow() : engine === 'system' ? systemWhy() : available();
    if (why) throw new Error(`reading text: ${why}`);
    const file = temp(png);
    try {
      if (engine === 'paddle' || (engine === 'auto' && usePaddle())) {
        const l = PADDLE[String(lang || locale).split('-')[0].toLowerCase()] || 'en';
        try {
          // The first read loads (and the very first downloads) the models: minutes, not seconds.
          const r = await agent().request('ocr', { path: file, lang: l, device: device === 'auto' ? '' : device }, 300000);
          return { engine: 'paddleocr', device: r.device || '', language: r.language || l, width: r.width, height: r.height, lines: r.lines || [] };
        } catch (e) {
          if (engine === 'paddle' || platform === 'linux' || !paddle.available()) throw e; // a failed read, not a missing PaddleOCR
          log(`[plugins] PaddleOCR: ${paddle.available()}: the system's OCR instead`);
        }
      }
      // 120 s: the very first reading on a computer prepares the system's model (the Mac's Vision: ~20 s
      // on an M5 once, then 0.1 s), and the helper answers only when it's done.
      const r = await helper().request('ocr', { path: file, ...(lang ? { lang } : {}) }, 120000);
      return { engine: platform === 'darwin' ? 'vision' : 'windows', language: r.language || '', width: r.width, height: r.height, lines: r.lines || [] };
    } finally {
      try { fs.unlinkSync(file); } catch (_) { /* already gone */ }
    }
  }

  return { available, paddleWhy: paddleNow, systemWhy, info, read, engine: () => (usePaddle() ? 'paddleocr' : platform === 'linux' ? '' : platform === 'darwin' ? 'vision' : 'windows'), stop: () => paddle && paddle.stop() };
}

module.exports = { ocrService, paddlePython, PADDLE, PADDLE_SCRIPT };
