// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The small windows of a stand-in (app-window.js) drawn by the real window program (native/shell) on its display: realShell(win, page, env).
// It's started with this file for its engine, which passes the pipes on. Windows whose page is `page` (a RegExp) are its own, and so are the
// pointer's place and pictures (the screen's too, where the test has none), and File Shelf (win.shelves: what was said of it).
'use strict';
const cp = require('child_process'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
if (process.env.TDREAL_SOCKET && require.main === module) {
  const s = net.connect(process.env.TDREAL_SOCKET);
  s.pipe(fs.createWriteStream('', { fd: 3 }));
  fs.createReadStream('', { fd: 4 }).pipe(s);
  s.on('close', () => process.exit(0)).on('error', () => process.exit(1));
} else module.exports = async function realShell(win, page, env) {
  const at = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tdreal-')), 's'), shell = path.join(__dirname, '../../shell/out/twindesk-shell');
  let there;
  const up = new Promise((ok) => { there = ok; });
  const server = net.createServer((s) => {
    let b = Buffer.alloc(0);
    s.on('data', (d) => {
      for (b = Buffer.concat([b, d]); b.length >= 4 && b.length >= 4 + b.readUInt32LE(0);) {
        const n = b.readUInt32LE(0), m = JSON.parse(b.subarray(4, 4 + n)); b = b.subarray(4 + n);
        if (m.r ? asked.delete(m.r) : m.id && mine.has(m.id)) win.event(m);
        if (m.e === 'page' && mine.has(m.id)) { const a = JSON.parse(m.m); win.small.get(m.id) && (win.small.get(m.id).heard ||= []).push(a); if (a[0] === 'log' || a[0] === 'error') win.log += `[page] ${m.m}\n`; }
      }
    }).on('error', () => {});
    there(s);
  }).listen(at);
  const run = path.join(path.dirname(at), 'engine');
  fs.writeFileSync(run, `#!/bin/sh\nexec "${process.execPath}" "${__filename}"\n`, { mode: 0o755 });
  const p = cp.spawn(shell, ['--engine=' + run, '--app=' + path.join(__dirname, '../../../linux'), '--hidden'], { env: { ...process.env, ...env, TDREAL_SOCKET: at }, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { win.log += '[shell] ' + d; });
  const s = await up, mine = new Set(), asked = new Set(), on = win._on.bind(win), wanted = new Map();
  const put = (m) => { const x = Buffer.from(JSON.stringify(m)), h = Buffer.alloc(4); h.writeUInt32LE(x.length); s.write(Buffer.concat([h, x])); };
  win._on = (m) => {
    if ((['cursor', 'thumb', 'image'].includes(m.op) || (m.op === 'shots' && !win.answers.shots)) && m.i) { asked.add(m.i); return put(m); }
    // File Shelf's windows are the shell's own, with their menus.
    if (String(m.op).startsWith('shelf.')) { (win.shelves ||= []).push(m); if (m.op === 'shelf.new') mine.add(m.id); return put(m); }
    if (m.op === 'menu' && mine.has(m.win)) { asked.add(m.i); (win.shelves ||= []).push(m); return put(m); }
    if (m.op === 'win.new' && m.draw) mine.add(m.id), put(m); // a plugin draws it: no page to go by
    else if (m.op === 'win.new' && m.titleBarStyle !== 'hidden') wanted.set(m.id, [m]);
    else if (wanted.has(m.id)) {
      const l = wanted.get(m.id);
      l.push(m);
      if (m.op === 'win.load') { wanted.delete(m.id); if (page.test(m.url)) { mine.add(m.id); for (const x of l) put(x); const e = win.event; win.event = () => {}; try { for (const x of l) on(x); } finally { win.event = e; } return; } for (const x of l) on(x); }
      return;
    } else if (mine.has(m.id) && m.op === 'win.eval' && m.i) { asked.add(m.i); return put(m); } // its answer is the page's
    else if (mine.has(m.id) && String(m.op).startsWith('win.')) put(m);
    else return on(m);
    if (mine.has(m.id)) { const e = win.event; win.event = () => {}; try { on(m); } finally { win.event = e; } }
    if (m.op === 'win.gone') mine.delete(m.id);
  };
  return { end() { p.kill('SIGKILL'); s.destroy(); server.close(); fs.rmSync(path.dirname(at), { recursive: true, force: true }); } };
};
