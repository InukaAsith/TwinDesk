// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js (native/engine/app.cpp) and a stand-in tablet: text and a picture copied on either side are on
// the other one's clipboard. The computer's own clipboard is used: xclip on Linux, PowerShell on Windows.
// WS_MODULE=<folder of ws> node native/shell/test/native-clip.js <program> [its arguments]
'use strict';
const cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
const WebSocket = require(process.env.WS_MODULE || 'ws');
const WIN = process.platform === 'win32', ID = 'a'.repeat(32), TOKEN = 'ab'.repeat(32), sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; ; await sleep(50)) { const x = await fn(); if (x) return x; if (Date.now() > end) throw new Error('never ' + what); } };
const ps = (s) => cp.spawnSync('powershell', ['-NoProfile', '-STA', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms,System.Drawing;' + s], { encoding: 'utf8' }).stdout.trim();
const x = (args, input) => cp.spawnSync('xclip', ['-selection', 'clipboard', ...args], input === undefined ? { timeout: 3000 } : { input, stdio: ['pipe', 'ignore', 'ignore'] }).stdout;
const copy = (t) => (WIN ? ps(`Set-Clipboard -Value ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(t).toString('base64')}')))`) : x(['-i'], t));
const paste = () => (WIN ? ps('Get-Clipboard -Raw') : String(x(['-o'])));
const file = path.join(os.tmpdir(), 'td-clip.png');
const copyPicture = (png) => { fs.writeFileSync(file, png); if (WIN) ps(`[Windows.Forms.Clipboard]::SetImage([Drawing.Image]::FromFile('${file}'))`); else x(['-i', '-t', 'image/png'], png); };
const pastedSize = () => {
  if (WIN) return ps('$i=[Windows.Forms.Clipboard]::GetImage();if($i){"$($i.Width)x$($i.Height)"}');
  const b = x(['-o', '-t', 'image/png']);
  return b && b.length > 24 ? `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}` : '';
};
function png(w, h, seed) {
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const part = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8); o.writeUInt32BE(d.length); o.writeUInt32BE(crc(b), 4); return Buffer.concat([o.subarray(0, 4), b, o.subarray(4)]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  const px = Buffer.alloc((w * 3 + 1) * h); for (let i = 0; i < px.length; i++) px[i] = i % (w * 3 + 1) ? (i * seed) & 255 : 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('IDAT', zlib.deflateSync(px)), part('IEND', Buffer.alloc(0))]);
}

const picture = (b) => {
  const data = b.toString('base64').match(/.{1,32768}/g), id = 'p1';
  return [{ t: 'clip.image', id, w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length, parts: data.length }, ...data.map((d, i) => ({ t: 'clip.image.part', id, i, data: d }))];
};

(async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdclip-')), data = path.join(home, 'TwinDesk 4 Native'), now = Date.now();
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'paired.json'), JSON.stringify([{ id: ID, name: 'Tab', os: 'android', tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'), pairedAt: now, lastSeen: now }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ rev: 99, app: { tcpPort: 47820, udpPort: 47821 }, clipboard: { enabled: true, images: true, mode: 'instant' } }));
  const [exe, ...args] = process.argv.slice(2);
  copy('from before');
  const p = cp.spawn(exe, args, { env: { ...process.env, APPDATA: home, XDG_CONFIG_HOME: home, TWINDESK_SHELL_QUIET: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '', bad = 0;
  for (const o of [p.stdout, p.stderr]) o.on('data', (d) => { log += d; });
  try {
    const ws = await until('a connection', () => new Promise((ok) => { const w = new WebSocket('wss://127.0.0.1:47820', { rejectUnauthorized: false }); w.on('open', () => ok(w)).on('error', () => ok(null)); }), 60000);
    const heard = [], send = (m) => ws.send(JSON.stringify(m));
    ws.on('message', (d) => { const m = JSON.parse(d); heard.push(m); if (m.t === 'ping') send({ t: 'pong', ts: m.ts }); });
    send({ t: 'hello', v: 1, id: ID, name: 'Tab', os: 'android', token: TOKEN, fx: 1 });
    await until('a welcome', () => heard.find((m) => m.t === 'welcome'));
    const policy = await until('its clipboard’s policy', () => heard.find((m) => m.t === 'clip.policy'));
    if (!policy.accept || !policy.images) throw new Error('its policy: ' + JSON.stringify(policy));
    send({ t: 'clip.policy', accept: true, images: true });
    await sleep(1500);
    const step = async (what, fn) => { const at = Date.now(); try { await fn(); console.log(`ok   ${what}, ${Date.now() - at} ms`); } catch (e) { bad++; console.log(`FAIL ${what}: ${e.message}`); } };
    await step('what was copied before stays', async () => { if (heard.some((m) => m.t === 'clip')) throw new Error('it was sent'); });
    await step('text copied here is there', async () => { copy('Grüße 👋 from here'); await until('there', () => heard.find((m) => m.t === 'clip' && m.text.trim() === 'Grüße 👋 from here')); });
    await step('text from there is here', async () => { send({ t: 'clip', text: 'Grüße 👋 from there' }); await until('here', () => paste().trim() === 'Grüße 👋 from there'); });
    await step('and doesn’t go back', async () => { await sleep(1500); if (heard.some((m) => m.t === 'clip' && /there/.test(m.text))) throw new Error('it did'); });
    await step('a picture copied here is there', async () => { copyPicture(png(321, 123, 7)); await until('there', () => { const h = heard.find((m) => m.t === 'clip.image'); return h && h.w === 321 && h.h === 123 && heard.some((m) => m.t === 'clip.image.part'); }); });
    await step('a picture from there is here', async () => { for (const m of picture(png(222, 111, 5))) send(m); await until('here', () => pastedSize() === '222x111'); });
  } catch (e) { bad++; console.log('FAIL', e.message); }
  if (bad) console.log(log.split('\n').slice(-40).join('\n'));
  if (WIN) cp.spawnSync('taskkill', ['/T', '/F', '/PID', String(p.pid)]); else p.kill('SIGTERM');
  await sleep(500);
  process.exit(bad ? 1 : 0);
})();
