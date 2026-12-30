// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js (native/engine/app.cpp) and a stand-in tablet: files on this computer's clipboard are offered there
// with the copy shortcut and go once the tablet asks; what the tablet copied comes with the paste shortcut. Real keys are
// pressed: xdotool on Linux, keybd_event on Windows.
// WS_MODULE=<folder of ws> node native/shell/test/native-fclip.js <program> [its arguments]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const WIN = process.platform === 'win32', ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 15000) => { for (const end = Date.now() + ms; ; await sleep(20)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const ps = (s) => { const r = cp.spawnSync('powershell', ['-NoProfile', '-STA', '-Command', s], { encoding: 'utf8', timeout: 60000 }); if (r.status) throw new Error(r.stderr); return r.stdout; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const keys = (letter) => (WIN
  ? ps(`Add-Type -Name U -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'; foreach($k in 17,18,${letter.toUpperCase().charCodeAt(0)}){[W.U]::keybd_event($k,0,0,[UIntPtr]::Zero);Start-Sleep -m 30}; foreach($k in ${letter.toUpperCase().charCodeAt(0)},18,17){[W.U]::keybd_event($k,0,2,[UIntPtr]::Zero);Start-Sleep -m 30}`)
  : cp.spawnSync('xdotool', ['key', `ctrl+alt+${letter}`], { timeout: 5000 }));
const copy = (files) => (WIN ? ps(`Add-Type -AssemblyName System.Windows.Forms;$c=New-Object Collections.Specialized.StringCollection;${files.map((f) => `[void]$c.Add('${f}')`).join(';')};[Windows.Forms.Clipboard]::SetFileDropList($c)`)
  : cp.spawnSync('xclip', ['-selection', 'clipboard', '-t', 'text/uri-list'], { input: files.map((f) => 'file://' + f.split('/').map(encodeURIComponent).join('/')).join('\r\n') + '\r\n', stdio: ['pipe', 'ignore', 'ignore'] }));

(async () => {
  const home = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'tdfclip-')), data = path.join(home, 'TwinDesk 4 Native'), into = path.join(home, 'in'), from = path.join(home, 'from'), now = Date.now();
  for (const d of [data, into, from, path.join(from, 'Folder')]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: sha(TOKEN), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 }, clipboard: { enabled: false }, files: { receivedFolder: into, acceptFromMac: true, shortcuts: true, copyKeys: 'Control+Alt+C', pasteKeys: 'Control+Alt+V' } }));
  const mine = { 'a Grüße.txt': crypto.randomBytes(200000), 'Folder/b.bin': crypto.randomBytes(90000) };
  for (const [k, b] of Object.entries(mine)) fs.writeFileSync(path.join(from, k), b);
  const [exe, ...args] = process.argv.slice(2);
  const p = cp.spawn(exe, args, { env: { ...process.env, APPDATA: home, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1', MACSHARE_HELPER_TEST_XTEST: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  const step = async (what, fn) => { const t = Date.now(); try { const x = await fn(); console.log(`ok   ${what}, ${x || `${Date.now() - t} ms`}`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
  try {
    const ws = await until('a connection', () => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47820', { rejectUnauthorized: false }); w.on('open', () => ok(w)).on('error', () => ok(null)); }), 60000);
    const heard = [], send = (m) => ws.send(JSON.stringify(m)), came = {}, open = new Map();
    const at = (n, fn) => heard.slice(n).find(fn);
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.t === 'ping') return send({ t: 'pong', ts: m.ts });
      heard.push(m);
      if (m.t === 'file.offer') open.set(m.id, { m, b: [] }), send({ t: 'file.accept', id: m.id });
      else if (m.t === 'file.chunk') open.get(m.id).b.push(Buffer.from(m.data, 'base64'));
      else if (m.t === 'file.end') { const f = open.get(m.id), b = Buffer.concat(f.b); came[f.m.rel] = b; send({ t: 'file.done', id: m.id, ok: sha(b) === m.sha256 }); }
    });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN });
    await until('a welcome', () => at(0, (m) => m.t === 'welcome'));
    await until('its keys', () => /The crossing: ready/.test(log));
    await sleep(1500);
    let offer;
    await step('the copy shortcut offers them there', async () => {
      copy([path.join(from, 'a Grüße.txt'), path.join(from, 'Folder')]);
      const n = heard.length;
      keys('c');
      offer = await until('offered', () => at(n, (m) => m.t === 'fclip.offer'));
      if (offer.files !== 2 || offer.items.length !== 2 || offer.bytes !== 290000 || !offer.items.some((i) => i.dir && i.name === 'Folder')) throw new Error(JSON.stringify(offer));
    });
    await step('pasted there, they go', async () => {
      const n = heard.length;
      send({ t: 'fclip.paste', id: offer.id });
      await until('both', () => Object.keys(came).length === 2 || at(n, (m) => m.t === 'fclip.gone'));
      for (const [k, b] of Object.entries(mine)) if (!came[k] || !came[k].equals(b)) throw new Error(`${k}: ${Object.keys(came)}`);
      if (at(n, (m) => m.t === 'file.offer').drop !== 'paste') throw new Error('not as a paste');
      send({ t: 'files.done', batch: offer.id, ok: true, files: 2 });
    });
    await step('an old copy is gone', async () => { const n = heard.length; send({ t: 'fclip.paste', id: 'old' }); await until('said', () => at(n, (m) => m.t === 'fclip.gone' && m.id === 'old')); });
    await step('the tablet’s copy comes with the paste shortcut', async () => {
      const b = crypto.randomBytes(150000), n = heard.length;
      send({ t: 'fclip.offer', id: 'theirs', items: [{ name: 'photo.jpg', dir: false, size: b.length }], files: 1, bytes: b.length });
      await sleep(300);
      keys('v');
      await until('asked for', () => at(n, (m) => m.t === 'fclip.paste' && m.id === 'theirs'));
      send({ t: 'file.offer', id: 'f1', name: 'photo.jpg', size: b.length, index: 1, count: 1, drop: 'paste', batch: 'theirs', rel: 'photo.jpg', bytes: b.length });
      await until('taken', () => at(n, (m) => m.t === 'file.accept' && m.id === 'f1'));
      for (let k = 0, seq = 0; k < b.length; k += 65536) send({ t: 'file.chunk', id: 'f1', seq: seq++, data: b.subarray(k, k + 65536).toString('base64') });
      send({ t: 'file.end', id: 'f1', sha256: sha(b) });
      const d = await until('there', () => at(n, (m) => m.t === 'file.done' && m.id === 'f1')), whole = await until('over', () => at(n, (m) => m.t === 'files.done' && m.batch === 'theirs'));
      if (!d.ok || !whole.ok) throw new Error(JSON.stringify([d, whole]));
      await until('said', () => /Pasted 1 file/.test(log));
      if (!WIN && !fs.readFileSync(path.join(into, 'photo.jpg')).equals(b)) throw new Error('not the same');
      return `to ${whole.where}`; // Windows: whatever is in front
    });
    await step('withdrawn there: nothing is asked for', async () => {
      const n = heard.length;
      send({ t: 'fclip.gone', id: 'theirs' });
      await sleep(300);
      keys('v');
      await until('said', () => /Nothing copied on Tab/.test(log));
      if (at(n, (m) => m.t === 'fclip.paste')) throw new Error('it was');
    });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(log.split('\n').slice(-40).join('\n'));
  if (WIN) cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); else p.kill('SIGTERM');
  await sleep(500);
  process.exit(bad ? 1 : 0);
})();
