// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux's AT-SPI for the plugins: linux/atspi-agent.py run with the system's python3 (-I: nothing from the
// current folder), started at the first use and kept, JSON lines both ways, the same request() as the
// native helpers (windows/helper.js), so shared/plugin-input.js helperUi uses it as it uses theirs.
//   const agent = atspiAgent(); agent.available() → '' | why not; agent.request(cmd, args, ms) → Promise
'use strict';

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const SCRIPT = path.join(__dirname, '..', 'linux', 'atspi-agent.py');

function atspiAgent({ python = 'python3', script = SCRIPT, log = console.log } = {}) {
  let proc = null;
  let why = fs.existsSync(script) ? '' : 'the AT-SPI companion isn’t in this build';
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
          if (m.event === 'unavailable') { why = m.why || 'AT-SPI isn’t available'; resolve(false); continue; }
          const p = pending.get(m.id);
          if (!p) continue;
          pending.delete(m.id);
          clearTimeout(p.timer);
          if (m.ok) p.resolve(m); else p.reject(new Error(m.error || 'failed'));
        }
      });
      proc.stderr.on('data', (d) => log('[atspi] ' + String(d).trim().slice(0, 300)));
      proc.on('error', (e) => { why = e.code === 'ENOENT' ? 'python3 isn’t installed' : e.message; resolve(false); });
      proc.on('exit', (code) => {
        if (code === 3 && !why) why = 'AT-SPI for Python isn’t installed';
        for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error(why || 'the AT-SPI companion stopped')); }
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
      if (!(await start()) || !proc) throw new Error(why || 'the AT-SPI companion didn’t start');
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`AT-SPI: ${cmd} timed out`)); }, ms);
        pending.set(id, { resolve, reject, timer });
        proc.stdin.write(JSON.stringify({ ...args, cmd, id }) + '\n');
      });
    },
    send() {},
    stop() { if (proc) proc.kill(); },
  };
}

module.exports = { atspiAgent, SCRIPT };
