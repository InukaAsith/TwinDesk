// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For board.js and board-wl.js: a program asked one JSON line at a time, the copies it tells of, and its log.
'use strict';

const cp = require('child_process');
const path = require('path');

// Electron on Windows has no stdin: it's asked, and answers, over Node's own channel.
function started(what, args) {
  const own = process.platform === 'win32' && args.some((a) => a.endsWith('board-electron.js'));
  const p = cp.spawn(what, args, { stdio: own ? ['ignore', 'inherit', 'inherit', 'ipc'] : ['pipe', 'pipe', 'inherit'] });
  const waiting = [], copies = [], logs = [];
  const got = (m) => { if (m.log) logs.push(m.log); else if (m.copied || m.event) copies.push({ concealed: !!m.concealed, remote: !!m.remote, initial: !!m.initial }); else if (waiting.length) waiting.shift()(m); };
  if (own) p.on('message', got);
  else require('readline').createInterface({ input: p.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch (_) { if (l.startsWith('[clip] ')) logs.push(l); return; } got(m); });
  p.on('exit', (c) => { while (waiting.length) waiting.shift()({ error: `${path.basename(what)} ended (${c})` }); });
  const answer = (op) => new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error(`${path.basename(what)}: no answer to ${op}`)), 30000);
    waiting.push((m) => { clearTimeout(t); if (m.error) no(new Error(m.error)); else ok(m); });
  });
  return { copies, logs, first: () => answer('start'), ask: (op, m = {}) => { const a = answer(op); if (own) p.send({ op, ...m }); else p.stdin.write(`${JSON.stringify({ op, ...m })}\n`); return a; }, end: () => (own ? p.connected && p.disconnect() : p.stdin.end()) };
}
module.exports = { started };
