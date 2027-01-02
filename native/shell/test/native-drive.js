// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js (native/engine/app.cpp) and a stand-in tablet to the right: the computer's pointer pushed over the
// edge is on the tablet, clicks, turns the wheel and types there, and comes home. A real pointer is moved: xdotool on Linux, SendInput on Windows.
// WS_MODULE=<folder of ws> node native/shell/test/native-drive.js <program> [its arguments]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const WIN = process.platform === 'win32', ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 8000) => { for (const end = Date.now() + ms; ; await sleep(10)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };

// A hand on the mouse and the keyboard.
let hand = null, answered = null, pointer = {};
if (WIN) {
  hand = cp.spawn('powershell', ['-NoProfile', '-Command', '-'], { stdio: ['pipe', 'pipe', 'inherit'] });
  hand.stdout.on('data', (d) => { const m = /pointer (\w+) (\d+)/.exec(d); if (m) pointer = { gone: m[1] === 'True', guards: +m[2] }; if (/done/.test(d) && answered) answered(); });
  hand.stdin.write(`Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, int d, UIntPtr e); [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern int GetSystemMetrics(int n);'\n`);
  // Whether the arrow is see-through all over, as the helper leaves it while the mouse is elsewhere; and how many guards wait to put it back.
  hand.stdin.write(`Add-Type -Name P -Namespace W -MemberDefinition '[StructLayout(LayoutKind.Sequential)] struct I { public int icon, x, y; public IntPtr mask, colour; } [DllImport("user32.dll")] static extern IntPtr LoadCursorW(IntPtr i, IntPtr n); [DllImport("user32.dll")] static extern bool GetIconInfo(IntPtr c, out I i); [DllImport("gdi32.dll")] static extern int GetBitmapBits(IntPtr b, int n, byte[] to); [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr b); public static bool Gone() { I i; if (!GetIconInfo(LoadCursorW(IntPtr.Zero, (IntPtr)32512), out i)) throw new System.Exception("no pointer"); var b = new byte[8192]; int n = GetBitmapBits(i.mask, 8192, b); bool gone = n > 0 && i.colour == IntPtr.Zero; for (int k = 0; k < n && gone; k++) if (b[k] != (k < n / 2 ? 255 : 0)) gone = false; DeleteObject(i.mask); if (i.colour != IntPtr.Zero) DeleteObject(i.colour); return gone; }'\n`);
}
const does = (lin, win) => (WIN ? new Promise((ok) => { answered = ok; hand.stdin.write(win + "\n'done'\n"); }) : new Promise((ok) => cp.execFile('xdotool', lin, () => ok())));
const move = (x, y) => does(['mousemove_relative', '--', String(x), String(y)], `[W.U]::mouse_event(1,${x},${y},0,[UIntPtr]::Zero)`);
const look = async () => { await does([], "'pointer ' + [W.P]::Gone() + ' ' + @(Get-Process twindesk-cursor -ErrorAction SilentlyContinue).Count"); return pointer; };
const becomes = async (gone) => { for (let k = 0; ; k++) { const l = await look(); if (l.gone === gone) return `${l.guards} beside the helpers`; if (k > 60) throw new Error(gone ? 'it never went' : 'it stays away'); await sleep(100); } };
const middle = () => does(['mousemove', '600', '400'], '[void][W.U]::SetCursorPos([W.U]::GetSystemMetrics(0)-200,[W.U]::GetSystemMetrics(1)/2)');
const button = (down) => does([down ? 'mousedown' : 'mouseup', '1'], `[W.U]::mouse_event(${down ? 2 : 4},0,0,0,[UIntPtr]::Zero)`);
const wheel = () => does(['click', '5'], '[W.U]::mouse_event(0x800,0,0,-120,[UIntPtr]::Zero)');
const key = (down) => does([down ? 'keydown' : 'keyup', 'a'], `[W.U]::keybd_event(65,30,${down ? 0 : 2},[UIntPtr]::Zero)`);
const pasteKeys = () => does(['key', 'ctrl+alt+v'], '17,18,86|%{[W.U]::keybd_event($_,0,0,[UIntPtr]::Zero);sleep -m 30};86,18,17|%{[W.U]::keybd_event($_,0,2,[UIntPtr]::Zero);sleep -m 30}');

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tddrive-')), data = path.join(home, 'TwinDesk 4 Native'), now = Date.now();
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 }, clipboard: { enabled: false }, files: { shortcuts: true, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' }, kvm: { pcSide: 'left', mouse: true, keyboard: true, driveOther: true, linked: true, resistancePx: 40 } }));
  const [exe, ...args] = process.argv.slice(2);
  await middle();
  const p = cp.spawn(exe, args, { env: { ...process.env, APPDATA: home, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1', MACSHARE_HELPER_TEST_XTEST: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  const heard = [], at = (from, fn) => heard.slice(from).find(fn), input = (a) => (m) => m.t === 'phone.in' && m.a === a;
  try {
    const ws = await until('a connection', () => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47820', { rejectUnauthorized: false }); w.on('open', () => ok(w)).on('error', () => ok(null)); }), 30000);
    const send = (m) => ws.send(JSON.stringify(m));
    ws.on('message', (d) => { const m = JSON.parse(d); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN });
    await until('a welcome', () => at(0, (m) => m.t === 'welcome'));
    send({ t: 'phone.info', model: 'Tab', battery: 80, display: { w: 1200, h: 1920, rot: 0, dpi: 240 }, caps: [] });
    await until('its crossing', () => /The crossing: ready/.test(log));
    await sleep(1000);
    const over = async () => { const n = heard.length; await middle(); for (let k = 0; k < 80 && !at(n, (m) => m.t === 'phone.pointer' && m.on) && !at(n, (m) => m.t === 'phone.input.ask'); k++) await move(40, 0), await sleep(8); return n; };
    const step = async (what, fn) => { const t = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || `${Date.now() - t} ms`}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
    await step('without leave there it’s asked for', async () => { const n = await over(); await until('asked', () => at(n, (m) => m.t === 'phone.input.ask')); if (at(n, (m) => m.t === 'phone.pointer' && m.on)) throw new Error('it went over'); });
    await sleep(300), await middle(), await sleep(200); // off the edge: its last push there crossed already, now and then, just as the leave came
    send({ t: 'phone.input', on: true, via: 'auto' });
    await sleep(500);
    await step('over the edge', async () => { const n = await over(); const m = await until('there', () => at(n, (x) => x.t === 'phone.pointer' && x.on)); if (m.x > 200) throw new Error('it came in at ' + m.x); await until('woken', () => at(n, (x) => x.t === 'phone.wake')); });
    if (WIN) await step('the pointer here is hidden, with what gives it back ready', async () => { const x = await becomes(true); if (!pointer.guards) throw new Error('no twindesk-cursor'); return x; });
    await step('it moves', async () => {
      if (WIN) await sleep(250); // just after the crossing the helper leaves out what was on its way from before it (Capture.cs, StaleMs)
      const n = heard.length, took = [];
      for (let k = 0; k < 40; k++) { const had = heard.length, t = performance.now(); await move(5, 3); await until('a move', () => at(had, (m) => m.t === 'phone.pointer')); took.push(performance.now() - t); }
      const m = heard.slice(n).filter((x) => x.t === 'phone.pointer');
      if (!(m[m.length - 1].x > m[0].x && m[m.length - 1].y > m[0].y)) throw new Error('not the right way');
      return `${took.sort((a, b) => a - b)[20].toFixed(0)} ms from the hand to the tablet, the program that moves it included`;
    });
    if (WIN) await step('put elsewhere by another program, its moves stay right', async () => { // it was wrong by that much on every move, and never came home
      await move(5, 0), await sleep(200);
      const x = heard.filter((m) => m.t === 'phone.pointer').pop().x;
      for (let k = 0; k < 6; k++) { await middle(); await move(k % 2 ? 9 : -9, 0); await sleep(60); }
      const far = Math.max(...heard.filter((m) => m.t === 'phone.pointer').slice(-5).map((m) => Math.abs(m.x - x)));
      if (far > 60) throw new Error(`${far} px off`);
    });
    await step('a click', async () => { const n = heard.length; await button(true); await until('down', () => at(n, input('d'))); await button(false); await until('up', () => at(n, input('u'))); });
    await step('the wheel', async () => { const n = heard.length; await wheel(); const m = await until('there', () => at(n, input('s'))); if (!(m.v < 0)) throw new Error('v ' + m.v); });
    await step('a key', async () => { const n = heard.length; await key(true); await until('down', () => at(n, (m) => input('k')(m) && m.k === 29 && m.d === 1)); await key(false); await until('up', () => at(n, (m) => input('k')(m) && m.k === 29 && m.d === 0)); });
    await step('the shortcut for copied files is the tablet’s now', async () => { const n = heard.length; await pasteKeys(); await until('there', () => at(n, (m) => m.t === 'fclip.key' && m.action === 'paste')); await sleep(200); if (at(n, (m) => input('k')(m) && m.k === 50)) throw new Error('the V went too'); });
    await step('home over the same edge', async () => { const n = heard.length; for (let k = 0; k < 200 && !at(n, (m) => m.t === 'phone.pointer' && !m.on); k++) await move(-40, 0), await sleep(8); await until('home', () => at(n, (m) => m.t === 'phone.pointer' && !m.on)); });
    if (WIN) await step('the pointer is here again', () => becomes(false));
    await step('at home nothing goes there', async () => { await sleep(300); const n = heard.length; await move(-20, 0); await button(true); await button(false); await sleep(300); const m = at(n, (x) => /^phone\.(in|pointer)$/.test(x.t)); if (m) throw new Error(JSON.stringify(m)); });
    await step('quitting while it’s there brings it home', async () => {
      await sleep(400); const n = await over(); await until('there', () => at(n, (m) => m.t === 'phone.pointer' && m.on));
      if (WIN) { // nothing there ends it as the tray does; killed, the pointer has to come back
        await becomes(true);
        cp.spawnSync('taskkill', ['/F', '/IM', `${path.basename(exe, '.exe')} Engine.exe`]);
        return `the engine killed: the pointer is back, ${await becomes(false)}`;
      }
      p.kill('SIGTERM'); await until('home', () => at(n, (m) => m.t === 'phone.pointer' && !m.on));
    });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(log.split('\n').slice(-40).join('\n'));
  if (WIN) { cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); hand.kill(); } else p.kill('SIGTERM');
  await sleep(700);
  process.exit(bad ? 1 : 0);
})();
