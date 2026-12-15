// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Python companions for the plugins on Linux, run with -I (nothing from the current folder), started at the
// first use and kept, JSON lines both ways, the same request() as the native helpers (windows/helper.js):
//   pythonAgent({script, python, label}): agent.available() → '' | why not; agent.request(cmd, args, ms)
//   atspiAgent(): linux/atspi-agent.py, AT-SPI (shared/plugin-input.js helperUi)
// PaddleOCR's (linux/paddleocr-agent.py) is shared/plugin-ocr.js's.
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const SCRIPT = path.join(__dirname, '..', 'linux', 'atspi-agent.py');

function pythonAgent({ script, python = 'python3', label = 'companion', log = console.log, missing = '' } = {}) {
  let proc = null;
  let why = fs.existsSync(script) ? missing : `the ${label} companion isn’t in this build`;
  let buf = '';
  let nextId = 1;
  const pending = new Map();
  let ready = null;

  function start() {
    if (proc) return ready;
    proc = spawn(python, ['-I', script], { stdio: ['pipe', 'pipe', 'pipe'] });
    ready = new Promise((resolve) => {
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 1);
          let m;
          try { m = JSON.parse(line); } catch (_) { continue; }
          if (m.event === 'ready') { resolve(true); continue; }
          if (m.event === 'unavailable') { why = m.why || `${label} isn’t available`; resolve(false); continue; }
          const p = pending.get(m.id);
          if (!p) continue;
          pending.delete(m.id);
          clearTimeout(p.timer);
          if (m.ok) p.resolve(m); else p.reject(new Error(m.error || 'failed'));
        }
      });
      proc.stderr.on('data', (d) => log(`[${label}] ` + String(d).trim().slice(0, 300)));
      proc.on('error', (e) => { why = e.code === 'ENOENT' ? `${python} isn’t installed` : e.message; resolve(false); });
      proc.on('exit', (code) => {
        if (code === 3 && !why) why = `${label} isn’t available for ${python}`;
        for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error(why || `the ${label} companion stopped`)); }
        pending.clear();
        proc = null;
        resolve(false);
      });
    });
    return ready;
  }

  return {
    available: () => why,
    async request(cmd, args = {}, ms = 8000) {
      if (why) throw new Error(why);
      if (!(await start()) || !proc) throw new Error(why || `the ${label} companion didn’t start`);
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${label}: ${cmd} timed out`)); }, ms);
        pending.set(id, { resolve, reject, timer });
        proc.stdin.write(JSON.stringify({ ...args, cmd, id }) + '\n');
      });
    },
    send() {},
    stop() { if (proc) proc.kill(); },
  };
}

const atspiAgent = (o = {}) => pythonAgent({ script: SCRIPT, label: 'AT-SPI', ...o });

module.exports = { pythonAgent, atspiAgent, SCRIPT };
