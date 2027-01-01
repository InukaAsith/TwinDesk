// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// front.cpp against */activity.js, shared/browsertabs.js and shared/docfind.js: made-up windows over made-up browser profiles,
// recent lists and folders, both reading the same files. This computer's own way everywhere; on Linux also the Mac's and
// Windows', with stand-ins for the Mac's tools and the helper. node front.js <program> [seed] [looks]
'use strict';
const assert = require('assert'), cp = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const seed = Number(process.argv[3]) || 1, count = Number(process.argv[4]) || 500;
const T = require('./pretend.js')(seed), { r, int, pick, many } = T;
const ROOT = path.join(__dirname, '../../../'), program = path.resolve(process.argv[2]);
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-front-'))), home = path.join(root, 'home'), bin = path.join(root, 'bin');
const linux = process.platform === 'linux', WAYS = linux ? ['linux', 'darwin', 'win32'] : [process.platform];
fs.mkdirSync(home); fs.mkdirSync(bin);
for (const k of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'LOCALAPPDATA', 'APPDATA']) delete process.env[k];
Object.assign(process.env, { HOME: home, USERPROFILE: home, TD: root, NODE_NO_WARNINGS: '1' });
if (process.platform !== 'win32') { // the tools: they say what's in a file, and what they were asked is kept
  const tool = (n) => fs.writeFileSync(path.join(bin, n), `#!/bin/sh\nfor a in ${n} "$@"; do printf '%s\\0' "$a" >> "$TD/asked"; done\ncat "$TD/${n}"\nexit $(cat "$TD/${n}.code")\n`, { mode: 0o755 });
  ['osascript', 'mdfind', 'mdls'].forEach(tool);
  fs.writeFileSync(path.join(bin, 'python3'), '#!/bin/sh\nwhile read -r l; do cat "$TD/bus"; done\n', { mode: 0o755 });
  process.env.PATH = `${bin}:${process.env.PATH}`;
}
process.chdir(root); // Windows' paths are names here, on Linux
const execFile = cp.execFile;
cp.execFile = (f, ...a) => execFile(f.replace('/usr/bin/', bin + '/'), ...a);
let sqlite = null;
try { sqlite = require('node:sqlite'); } catch (_) { /* an older Node: no histories */ }

// ---- today's, one of each system ----
const own = process.platform;
const FILES = { linux: 'linux', darwin: 'mac', win32: 'windows' };
let picture = '';
const today = {};
for (const w of WAYS) {
  for (const f of ['shared/browsertabs.js', 'shared/docfind.js', `${FILES[w]}/activity.js`]) delete require.cache[require.resolve(ROOT + f)];
  Object.defineProperty(process, 'platform', { value: w });
  // Windows' names taken apart as on Windows, files found as here.
  const back = T.stand({ electron: { nativeImage: { createFromPath: (p) => { picture = p; return { isEmpty: () => true }; } } } });
  const tabs = require(ROOT + 'shared/browsertabs.js');
  const there = w === 'win32' && w !== own ? T.stand({ path: { ...path, basename: path.win32.basename, dirname: path.win32.dirname } }) : () => {};
  const x = { helper: null, docs: true, asked: [], tabs, docfind: require(ROOT + 'shared/docfind.js') };
  const { create } = require(`${ROOT}${FILES[w]}/activity.js`);
  there();
  const request = async (cmd, args) => { x.asked.push([cmd, args || {}]); if (typeof x.helper === 'string') throw new Error(x.helper); return JSON.parse(JSON.stringify(x.helper)); };
  x.now = create({ helper: w === 'linux' ? null : { request }, selfExe: 'C:\\TwinDesk\\TwinDesk.exe', cfg: () => ({ docs: x.docs }) });
  if (w === 'linux') x.x11 = create({ helper: { backend: 'x11', request } });
  today[w] = x;
  T.stand({ electron: { nativeImage: { createFromPath: (p) => { picture = p; return { isEmpty: () => true }; } } } });
  void back;
}
Object.defineProperty(process, 'platform', { value: own });

const child = cp.spawn(program, { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '', over = false;
const wake = [], waiting = [];
child.stdout.on('data', (d) => { buf += d; for (let k; (k = buf.indexOf('\n')) >= 0; buf = buf.slice(k + 1)) wake.shift()(JSON.parse(buf.slice(0, k))); });
child.on('exit', (code) => { if (!over || code) { console.error('FAIL the program ended:', code, waiting[waiting.length - 1]); process.exit(1); } });
const ask = (...q) => new Promise((ok) => { waiting.push(JSON.stringify(q).slice(0, 2000)); wake.push(ok); child.stdin.write(JSON.stringify(q) + '\n'); });
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const seen = {};
const same = (got, want, ...of) => { try { assert.deepStrictEqual(got, J(want)); } catch (e) { console.error(`FAIL seed ${seed}: ${JSON.stringify(of).slice(0, 3000)}\n${e.message}`); process.exit(1); } };

// ---- plain questions ----
const NAMES = ['notes.txt', 'a.pdf', 'My Résumé.pdf', 'clip,1.mkv', 'IMG_0042.JPG', 'x', 'report.odt', 'mynotes.txt', 'a.b.c.mp4', 'noext', '.hidden', ...(process.platform === 'win32' ? [] : ['end.']), 'İx.pdf', 'සිං\u200dහල.pdf'];
const APPS = ['Google Chrome', 'Mozilla Firefox', 'Word', 'Editor — x', '', 'Photos', 'Microsoft\u200b Edge', 'VLC media player'];
const page = () => pick([...NAMES, ...NAMES, 'Page', 'A - B', '*notes.txt', 'Site – Home', 'mynotes.txt - notes', '/home/me/notes.txt', '\u200eIMG_0042.JPG\u200e', 'google.com', 'a.pdf [1920x1080]', ' two  words ', '', 'q\nw']);
const title = () => page() + pick(['', ' - ', ' — ', ' – ', '-', ' · ', ' | ', '  -  ']) + pick(['', '', 'Personal - ', 'Work — ', 'Profile 3 - ', 'Profile x - ', 'personal  -  ']) + pick(APPS);
const APP = ['firefox', 'Navigator', 'org.mozilla.firefox', 'zen', 'librewolf', 'msedge', 'Microsoft-edge', 'com.microsoft.edgemac', 'microsoft edge', 'brave-browser', 'Vivaldi-stable', 'opera', 'Arc', 'arch', 'company.thebrowser.Browser', 'chromium', 'Google-chrome', 'vlc', 'C:\\x\\VLC.exe', 'org.videolan.vlc', 'xvlc', 'a/vlc', 'gedit', ''];
const URLS = ['file:///C:/a%20b.pdf', 'FILE:///home/me/a.pdf', 'file://server/share/x.pdf', 'file://localhost/etc/x', 'C:/Users/me/a.pdf', 'c:\\x', 'https://e.com/a.pdf', 'file:///%zz', 'file:', 'file:a', 'file:///C|/x.pdf', '', ' file:///R%C3%A9s.pdf ', 'file:///a/../b?x#y', 'file://SERVER/x', '/plain'];
const pack = (text) => { // an LZ4 block, with matches
  const s = Buffer.from(text), out = [], at = new Map(), num = (n) => { for (n -= 15; n >= 255; n -= 255) out.push(255); out.push(n); };
  let i = 0, from = 0;
  const put = (len, off) => { const l = i - from; out.push((Math.min(l, 15) << 4) | (len ? Math.min(len - 4, 15) : 0)); if (l >= 15) num(l); for (let k = from; k < i; k++) out.push(s[k]); if (len) { out.push(off & 255, off >> 8); if (len - 4 >= 15) num(len - 4); } };
  while (i + 12 < s.length) {
    const k = s.readUInt32LE(i), p = at.get(k);
    at.set(k, i);
    if (p === undefined || i - p > 65535) { i++; continue; }
    let len = 4;
    while (i + len < s.length - 5 && s[p + len] === s[i + len]) len++;
    put(len, i - p); i += len; from = i;
  }
  i = s.length; put(0, 0);
  const head = Buffer.alloc(12); head.write('mozLz40\0', 'latin1'); head.writeUInt32LE(s.length, 8);
  return Buffer.concat([head, Buffer.from(out)]);
};
async function questions() {
  const { tabs, docfind } = today[WAYS[0]], or = (f) => { try { return f(); } catch (_) { return null; } };
  for (let k = 0; k < 2500; k++) {
    const t = title(), n = page(), a = pick(APP), u = pick(URLS), w = pick(['linux', 'darwin', 'win32']);
    const ini = `[General]\nlist=/no\n${pick(['[RecentsMRL]', '[RecentsMRL] ', '[Recents]'])}\n${pick(['', 'x=1\n'])}list=${many(int(0, 4), () => pick([u, `"${pick(URLS)}"`, '"file:///x/clip,1.mkv"', '"a\\"b"', '/v.mp4', '"open'])).join(pick([', ', ',', ' ,']))}${pick(['\n', '\r\n'])}[Next]\nlist=/other\n`;
    const z = pack(JSON.stringify(many(int(0, 40), () => t))); if (r() < 0.5) z[int(0, z.length - 1)] ^= 1 << int(0, 7);
    if (z.readUInt32LE(8) > 1 << 24) z.writeUInt32LE(99, 8);
    const all = [[['family', a], tabs.family(a)], [['matches', t, n], tabs.titleMatches(t, n)], [['shows', t, n], tabs.titleShows(t, n)], [['split', t], ((x) => [x.page, x.app])(tabs.splitTitle(t))], [['lz4', z.toString('base64')], or(() => tabs.mozLz4(z).toString('base64'))],
      [['clean', t], docfind.clean(t)], [['path', u, w], docfind.fileUrlPath(u, w)], [['names', t], docfind.titleNames(t)], [['media', n], docfind.MEDIA.test(n)], [['ini', ini, w], docfind.parseVlcIni(ini, w)], [['vlc', a], docfind.isVlc(a)]];
    const got = await Promise.all(all.map(([q]) => ask(...q)));
    all.forEach(([q, want], i) => same(got[i], want, ...q));
  }
}

// ---- a computer with files ----
const docs = path.join(home, 'docs'), pics = path.join(home, 'pics'), wdir = 'C:\\w';
let tick = 1700000000;
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); touch(f); };
const touch = (f) => { tick += pick([1, 1, 7]); fs.utimesSync(f, tick, tick); };
const drop = (f) => fs.rmSync(f, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
const real = () => path.join(pick([docs, pics]), pick(NAMES));
const url = (p) => (path.sep === '\\' ? 'file:///' : 'file://') + p.split(path.sep).map(encodeURIComponent).join('/').replace('%3A', ':');
const link = () => pick(['https://a.com/x', 'https://b.org/?q=1&r', url(real()), 'about:blank', '']);
const PROFILES = {
  linux: { ff: ['.mozilla/firefox', '.librewolf'], ch: ['.config/google-chrome', '.config/chromium', '.config/microsoft-edge'], op: '.config/opera' },
  darwin: { ff: ['Library/Application Support/Firefox/Profiles'], ch: ['Library/Application Support/Google/Chrome', 'Library/Application Support/Arc/User Data'], op: 'Library/Application Support/com.operasoftware.Opera' },
  win32: { ff: ['AppData/Roaming/Mozilla/Firefox/Profiles'], ch: ['AppData/Local/Google/Chrome/User Data', 'AppData/Local/Microsoft/Edge/User Data'], op: 'AppData/Roaming/Opera Software/Opera Stable' },
};
const open = new Map();
function session(p) {
  const f = path.join(home, pick(p.ff), pick(['a.default', 'b']), 'sessionstore-backups', 'recovery.jsonlz4');
  const tab = () => ({ entries: many(int(0, 3), () => ({ ...(r() < 0.9 ? { url: link() } : {}), title: page() })), ...(r() < 0.8 ? { index: int(1, 3) } : {}) });
  const s = { ...(r() < 0.95 ? { windows: many(int(0, 3), () => ({ tabs: many(int(0, 4), tab), ...(r() < 0.8 ? { selected: int(0, 4) } : {}) })) } : {}), selectedWindow: int(0, 2) };
  write(f, r() < 0.05 ? 'broken' : pack(JSON.stringify(s)));
}
function history(p) {
  if (!sqlite) return;
  const f = path.join(home, ...(r() < 0.2 ? [p.op] : [pick(p.ch), pick(['Default', 'Profile 1'])]), 'History');
  let db = open.get(f);
  if (!db) {
    if (fs.existsSync(f)) return;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    db = new sqlite.DatabaseSync(f); open.set(f, db);
    if (r() < 0.5) db.exec('PRAGMA journal_mode=WAL');
    db.exec('CREATE TABLE urls(url TEXT, title TEXT, last_visit_time INTEGER)');
  }
  const add = db.prepare('INSERT INTO urls VALUES(?, ?, ?)');
  for (let k = int(1, 4); k--;) add.run(link(), page(), int(1, 1e9));
  touch(f); if (fs.existsSync(f + '-wal')) touch(f + '-wal');
}
function change() {
  const w = pick(WAYS), p = PROFILES[w], k = r();
  if (k < 0.2) session(p);
  else if (k < 0.45) history(p);
  else if (k < 0.65) { const f = real(); if (r() < 0.7) write(f, 'x'); else drop(f); }
  else if (k < 0.75) write(path.join(home, w === 'win32' ? 'AppData/Roaming' : '.config', 'vlc/vlc-qt-interface.ini'), `[RecentsMRL]\nlist=${many(int(0, 4), () => `"${url(real())}"`).join(', ')}\n`);
  else if (k < 0.87) write(path.join(home, '.local/share/recently-used.xbel'), `<xbel>\n${many(int(0, 6), () => `  <bookmark href="${pick([url(real()).replace(/&/g, '&amp;'), 'https://x.y'])}" ${r() < 0.8 ? `added="2026-01-01T00:00:00Z" ${pick(['modified', 'visited'])}="2026-0${int(1, 9)}-02T03:04:05${pick(['Z', '.123456Z'])}"` : ''}>`).join('\n')}</xbel>`);
  else { const d = path.join(home, '.local/share/RecentDocuments'); write(path.join(d, `${pick(['a', 'b', 'c'])}.desktop`), `[Desktop Entry]\n${pick(['URL', 'URL[$e]', 'Name'])}=${url(real())}\n`); touch(d); }
}
const tool = (n, out, code = 0) => { fs.writeFileSync(path.join(root, n), out); fs.writeFileSync(path.join(root, `${n}.code`), String(code)); };
const asked = () => { const f = path.join(root, 'asked'); if (!fs.existsSync(f)) return []; const s = fs.readFileSync(f, 'utf8').split('\0'); drop(f); return s; };
const CLASS = ['firefox', 'Navigator', 'Google-chrome', 'chromium', 'Microsoft-edge', 'opera', 'vlc', 'gedit', 'Gedit', 'gnome-shell', 'TwinDesk', 'librewolf', ''];
async function look(w) {
  const x = today[w], t = title(), here = J(r() < 0.8);
  let helper = null, x11 = false;
  if (w === 'linux') {
    x11 = r() < 0.6;
    const app = pick(CLASS);
    helper = pick([null, 'gone', { wid: 1, desktop: true, cls: app }, { wid: 0 }]);
    if (r() < 0.9) helper = { wid: 5, ...(r() < 0.9 ? { cls: app } : { inst: app }), title: t };
    const out = r() < 0.1 ? null : { app, title: r() < 0.8 ? t : title(), ...(r() < 0.5 ? { url: link() } : {}) };
    fs.writeFileSync(path.join(root, 'bus'), JSON.stringify(out || (r() < 0.5 && !x11 ? null : {})) + '\n');
  } else if (w === 'darwin') {
    const id = pick(['com.apple.Safari', 'com.google.Chrome', 'org.mozilla.firefox', 'company.thebrowser.Browser', 'org.videolan.vlc', 'com.colliderli.iina', 'com.a.Notes', '', 'com.apple.finder']);
    const browser = /Safari|Chrome|thebrowser/.test(id);
    tool('osascript', r() < 0.05 ? pick(['', 'null', '{']) : JSON.stringify({ id, name: pick(['App', '']), pid: 3, path: '/Applications/A.app', ...(/finder/.test(id) ? { skip: true } : {}), ...(browser ? { browser: true } : {}), ...(browser && r() < 0.7 ? { url: link() } : {}), title: t, ...(r() < 0.1 ? { [pick(['err', 'serr'])]: pick(['Error: Not authorized to send Apple events (-1743)', 'Error: gone']) } : {}), ...(r() < 0.2 ? { doc: pick([url(real()), 'https://x', 7]) } : {}) }) + '\n', r() < 0.03 ? 1 : 0);
    tool('mdfind', many(int(0, 4), () => pick([real(), real(), 'odd'])).join('\n') + '\n', r() < 0.05 ? 1 : 0);
    tool('mdls', many(int(0, 4), () => pick(['(null)', `2026-0${int(1, 9)}-02 03:04:05 +0000`, ''])).join('\0'), r() < 0.05 ? 1 : 0);
  } else {
    const exe = pick(['C:\\G\\chrome.exe', 'C:\\M\\MSEDGE.exe', 'C:\\F\\firefox.exe', 'C:\\V\\vlc.exe', 'C:\\W\\WinWord.EXE', 'C:\\W\\notepad.exe', 'C:\\Windows\\explorer.exe', 'c:\\twindesk\\twindesk.exe', '', 'C:\\b\\Vivaldi.exe', 5]);
    helper = r() < 0.05 ? null : { exe, title: t, ...(/chrome|MSEDGE|firefox|Vivaldi/.test(exe) ? { browser: true } : {}), ...(r() < 0.4 ? { url: pick([link(), 'file:///C:/w/a.pdf', 'C:/w/gone.pdf']) } : {}), ...(r() < 0.1 ? { file: 'C:\\w\\a.pdf' } : {}), dirs: pick([null, [docs, pics], [wdir, 5, pics]]) };
  }
  x.helper = helper; x.docs = here; x.asked = [];
  drop(path.join(root, 'asked'));
  let v; try { v = await (x11 ? x.x11 : x.now).detect(); } catch (_) { v = null; }
  const mine = asked(), got = await ask('detect', w, x11, helper, here, bin + '/'), its = asked();
  same(got[0], v, 'detect', w, x11, helper, here, t, w === 'linux' ? fs.readFileSync(path.join(root, 'bus'), 'utf8') : '', w === 'darwin' ? fs.readFileSync(path.join(root, 'osascript'), 'utf8') : '');
  if (w !== 'linux' || x11) same(got[1], x.asked, 'asked', w);
  same(its, mine, 'tools', w);
  const k = `${w} ${v ? v.kind || 'why' : 'nothing'}`;
  seen[k] = (seen[k] || 0) + 1;
}
async function icons() {
  const apps = path.join(home, '.local/share/applications');
  for (let k = 0; k < 150; k++) {
    if (r() < 0.6) write(path.join(apps, pick(['zz1.desktop', 'org.x.ZZ1.desktop', 'zz2.desktop', 'zz1.txt'])), `[Desktop Entry]\n${pick(['StartupWMClass=ZZ2\n', 'StartupWMClass= zz3 \n', ''])}${pick(['Icon=\n', ''])}Icon=${pick(['zz-pic', 'zz-other', path.join(pics, 'abs.PNG'), path.join(pics, 'gone.png'), ''])}\n`);
    if (r() < 0.3) write(pick([path.join(pics, 'abs.PNG'), path.join(home, '.local/share/icons/hicolor', pick(['256x256', '48x48', '32x32']), 'apps', pick(['zz-pic.png', 'zz-other.png']))]), 'x');
    const a = pick(['ZZ1', 'zz2', 'zz3', 'no such', '']);
    picture = '';
    assert.strictEqual(await today.linux.now.appIcon(a), '');
    same(await ask('icon', a), picture, 'icon', a);
  }
}

(async () => {
  await questions();
  for (let k = 0; k < 25; k++) change();
  if (linux) { fs.mkdirSync(path.join(root, wdir)); write(path.join(root, 'C:\\w\\a.pdf'), 'x'); }
  for (let k = 0; k < count; k++) {
    for (let n = int(0, 2); n--;) change();
    if (r() < 0.2) { const t = title(), l = many(int(0, 5), () => pick([docs, pics, '', path.join(home, 'no')])); same(await ask('folders', t, own, l), today[own].docfind.inFolders(t, l) || '', 'folders', t, l); }
    await look(WAYS[k % WAYS.length]);
  }
  if (linux) await icons();
  over = true;
  const ended = new Promise((ok) => child.on('exit', ok));
  child.stdin.end();
  await ended;
  for (const w of WAYS) for (const k of ['web', 'doc', 'app', 'nothing']) if (k !== 'web' || sqlite) assert.ok(seen[`${w} ${k}`] > 0, `never: ${w} ${k} ${JSON.stringify(seen)}`);
  for (const x of Object.values(today)) for (const y of [x.now, x.x11]) if (y && y.stop) y.stop();
  for (const db of open.values()) db.close();
  await new Promise((ok) => (child.exitCode === null ? child.on('close', ok) : ok())); // it stands in the folder: Windows keeps that until it has ended
  process.chdir(os.tmpdir());
  try { drop(root); } catch (e) { console.log(`front: ${root} stays: ${e.code}`); } // Windows: something of the system's still looks at it
  console.log(`front: 27500 questions, ${count} looks (${WAYS.join(', ')}) the same (seed ${seed})`, process.env.SEEN ? seen : '');
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
