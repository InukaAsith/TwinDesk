// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The native shell's own test, an app that runs in it: twindesk-shell --app=native/shell/test (run.sh).
// Everything electron.js answers, as Electron does. --many=N opens N windows and looks at the memory.
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const path = require('path');
const { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, safeStorage, screen, session, Tray, utilityProcess } = require('electron');

const MAC = process.platform === 'darwin';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const once = (o, ev, ms = 8000) => new Promise((ok, no) => { const t = setTimeout(() => no(new Error(`no ${ev}`)), ms); o.once(ev, (...a) => { clearTimeout(t); ok(a); }); });
const until = async (fn, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await fn()) return; throw new Error('never: ' + what); };
const said = [];
ipcMain.on('say', (e, ...a) => said.push([e.sender.id, ...a]));
ipcMain.handle('ask', (e, v) => { assert.strictEqual(e.senderFrame, e.sender.mainFrame); return v; });
ipcMain.handle('throws', () => { throw new TypeError('no such thing'); });
const make = (o = {}) => new BrowserWindow({ width: 400, height: 300, show: false, ...o, webPreferences: { preload: path.join(__dirname, 'preload.js'), ...o.webPreferences } });

const tests = {
  async 'the app'() {
    assert.strictEqual(app.name, 'ShellTest');
    assert.strictEqual(app.getVersion(), '1.2.3');
    assert.strictEqual(app.getAppPath(), __dirname);
    assert.strictEqual(process.argv[1], __dirname);
    assert.ok(app.isReady() && app.commandLine.hasSwitch('many') !== undefined);
    assert.ok(app.getPath('userData').endsWith('ShellTest'));
    const m = app.getAppMetrics();
    assert.ok(m.some((x) => x.pid === process.pid) && m.length >= 2);
    assert.ok(powerMonitor.getSystemIdleTime() >= 0);
    assert.strictEqual(typeof nativeTheme.shouldUseDarkColors, 'boolean');
  },
  async 'displays'() {
    const [d] = screen.getAllDisplays(), p = screen.getPrimaryDisplay();
    assert.ok(d.bounds.width > 300 && d.workArea.height > 200 && d.scaleFactor >= 1 && Number.isInteger(d.id));
    assert.strictEqual(screen.getDisplayNearestPoint({ x: -500, y: -500 }).id, p.id);
    assert.strictEqual(screen.getDisplayMatching(p.bounds).id, p.id);
    const c = screen.getCursorScreenPoint();
    assert.ok(Number.isInteger(c.x) && Number.isInteger(c.y));
  },
  async 'a page and its messages'() {
    const w = make();
    said.length = 0;
    const seen = [];
    for (const ev of ['did-start-loading', 'did-navigate', 'did-finish-load']) w.webContents.on(ev, () => seen.push(ev));
    assert.ok(w.webContents.isLoading() === false);
    const p = w.loadFile(path.join(__dirname, 'page.html'), { query: { a: 'é&b' } });
    assert.ok(w.webContents.isLoading());
    await p;
    assert.deepStrictEqual(seen, ['did-start-loading', 'did-navigate', 'did-finish-load']);
    await until(() => said.length, 'the page said it is here');
    await sleep(100);
    assert.deepStrictEqual(said, [[w.id, 'here', '?a=%C3%A9%26b']]); // and nothing forged
    const js = (c) => w.webContents.executeJavaScript(c);
    assert.strictEqual(await js('1 + 1'), 2);
    assert.strictEqual(await js('var q = 5; q * 2;'), 10); // statements
    assert.strictEqual(await js('undefined'), undefined);
    await assert.rejects(js('nothing.here'));
    assert.deepStrictEqual(await js('api.ask({a: [1, null, "ü\\u2028\\"\\\\"], b: {c: true}, n: 1.5}).then(String.raw ? (v) => [v.a[2], v.b.c, v.n, v.a[1]] : 0)'), ['ü\u2028"\\', true, 1.5, null]);
    assert.deepStrictEqual(await js('api.ask(new Uint8Array([0, 1, 254, 255])).then((v) => [v instanceof Uint8Array, ...v])'), [true, 0, 1, 254, 255]);
    assert.match(await js('api.nobody().catch((e) => e.message)'), /Error invoking remote method 'nobody': Error: No handler registered/);
    assert.match(await js('api.throws().catch((e) => e.message)'), /TypeError: no such thing/);
    w.webContents.send('hear', 'a', { b: Buffer.from([7, 8]) }, undefined, NaN);
    await until(() => js('heard.length'), 'it heard');
    assert.deepStrictEqual(await js('[heard.length, heard[0][0], heard[0][1].b instanceof Uint8Array, heard[0][1].b[1], heard[0][2] === undefined, heard[0][3] !== heard[0][3]]'), [1, 'a', true, 8, true, true]);
    // Much, in order.
    for (let i = 0; i < 2000; i++) w.webContents.send('hear', i);
    await until(async () => await js('heard.length') === 2001, 'all heard');
    assert.strictEqual(await js('heard.slice(1).every((x, i) => x[0] === i)'), true);
    const big = Buffer.alloc(3e6, 5);
    w.webContents.send('hear', big);
    await until(async () => await js('heard.length') === 2002, 'a large one');
    assert.strictEqual(await js('heard[2001][0].length'), 3e6);
    const key = await w.webContents.insertCSS('body { color: rgb(1, 2, 3) !important }');
    await until(async () => await js('getComputedStyle(document.body).color') === 'rgb(1, 2, 3)', 'the style');
    await w.webContents.removeInsertedCSS(key);
    await until(async () => await js('getComputedStyle(document.body).color') !== 'rgb(1, 2, 3)', 'the style gone');
    w.destroy();
  },
  async 'no way out of a page'() {
    const w = make();
    await w.loadFile(path.join(__dirname, 'page.html'));
    const opened = [], left = [];
    w.webContents.setWindowOpenHandler((d) => { opened.push(d.url); return { action: 'deny' }; });
    w.webContents.on('will-navigate', (e, url) => { left.push(url); e.preventDefault(); });
    await w.webContents.executeJavaScript('window.open("https://example.com/") === null');
    await until(() => opened.length, 'the window it asked for');
    assert.deepStrictEqual(opened, ['https://example.com/']);
    w.webContents.executeJavaScript('void (location.href = "https://example.com/there")').catch(() => {});
    await until(() => left.length, 'the page it went to');
    assert.deepStrictEqual(left, ['https://example.com/there']);
    assert.match(await w.webContents.executeJavaScript('location.href'), /^file:.*page\.html$/);
    w.destroy();
  },
  async 'a window'() {
    const w = make({ frame: false, title: 'One' });
    const seen = [];
    for (const ev of ['show', 'hide', 'resize', 'move', 'closed', 'maximize']) w.on(ev, () => seen.push(ev));
    assert.ok(!w.isVisible() && BrowserWindow.fromId(w.id) === w && BrowserWindow.fromWebContents(w.webContents) === w);
    w.setBounds({ x: 50, y: 60, width: 500, height: 320 });
    assert.deepStrictEqual(w.getBounds(), { x: 50, y: 60, width: 500, height: 320 });
    w.showInactive();
    assert.ok(w.isVisible());
    await once(w, 'show');
    await sleep(300);
    assert.deepStrictEqual(w.getBounds(), { x: 50, y: 60, width: 500, height: 320 });
    assert.deepStrictEqual(w.getContentSize(), [500, 320]);
    await w.loadFile(path.join(__dirname, 'page.html'));
    await until(async () => (await w.webContents.executeJavaScript('[innerWidth, innerHeight]')).join() === '500,320', 'the page fills it');
    w.setBounds({ width: 450 });
    await until(async () => await w.webContents.executeJavaScript('innerWidth') === 450, 'the page follows');
    w.setResizable(false);
    w.setSize(300, 200);
    await until(async () => await w.webContents.executeJavaScript('innerWidth') === 300, 'one that can’t be resized, by us');
    w.setAlwaysOnTop(true, 'screen-saver'); w.setIgnoreMouseEvents(true); w.setShape([{ x: 0, y: 0, width: 50, height: 50 }]); w.setShape([]); w.setOpacity(0.5); w.setSkipTaskbar(true);
    if (process.platform === 'linux') assert.ok(w.getNativeWindowHandle().readUInt32LE(0) > 0);
    w.once('close', (e) => e.preventDefault());
    w.close();
    assert.ok(!w.isDestroyed());
    w.hide();
    await once(w, 'hide');
    w.close();
    assert.ok(w.isDestroyed() && seen.includes('closed') && !BrowserWindow.getAllWindows().includes(w));
    const parent = make(), child = make({ parent });
    parent.destroy();
    assert.ok(child.isDestroyed());
  },
  async 'a title bar the page draws has the system’s buttons'() {
    if (MAC) return; // it has its own three
    const w = make({ titleBarStyle: 'hidden', titleBarOverlay: { color: '#102030', symbolColor: '#ffffff', height: 32 }, show: true });
    await w.loadFile(path.join(__dirname, 'page.html'));
    const js = (c) => w.webContents.executeJavaScript(c);
    const there = (x) => js(`(() => { const e = document.elementFromPoint(innerWidth - ${x}, 16); return !!e && e.parentNode === document.documentElement && e !== document.body; })()`);
    assert.deepStrictEqual([await there(20), await there(65), await there(110), await there(150)], [true, true, true, false]);
    const WIN = process.platform === 'win32'; // Linux' test display has no window manager: nothing is maximized or full there
    if (WIN) {
      w.setFullScreen(true);
      await until(async () => !(await there(20)), 'none in full screen');
      w.setFullScreen(false);
      await until(() => there(20), 'back after it');
      await sleep(300);
    }
    // A real click on each.
    const click = (x) => {
      const b = w.getContentBounds(), at = [b.x + b.width - x, b.y + 16], p = screen.dipToScreenPoint ? screen.dipToScreenPoint({ x: at[0], y: at[1] }) : { x: at[0], y: at[1] };
      if (WIN) cp.execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Name M -Namespace T -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, System.UIntPtr e);'; [T.M]::SetCursorPos(${p.x}, ${p.y}); Start-Sleep -m 100; [T.M]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); [T.M]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)`]);
      else cp.execFileSync('xdotool', ['mousemove', ...at.map(String), 'click', '1']);
    };
    if (WIN) {
      click(65);
      await until(() => w.isMaximized(), 'maximized');
      await sleep(400);
      click(65);
      await until(() => !w.isMaximized(), 'as before');
      await sleep(400);
    }
    click(20);
    await until(() => w.isDestroyed(), 'closed');
  },
  async 'the screen in a page'() {
    if (process.platform !== 'win32') return;
    const w = make(); // not shown, as today's sender isn't
    await w.loadFile(path.join(__dirname, 'page.html'));
    const [s] = await require('electron').desktopCapturer.getSources({ types: ['screen'] });
    const d = screen.getPrimaryDisplay();
    assert.strictEqual(s.display_id, String(d.id));
    const got = await Promise.race([sleep(15000).then(() => 'nothing'), w.webContents.executeJavaScript(`(async () => {
      const m = await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: ${JSON.stringify(s.id)}, maxWidth: 8000, maxHeight: 8000, maxFrameRate: 60 } } });
      const v = document.createElement('video');
      v.muted = true; v.srcObject = m;
      await v.play();
      const r = [v.videoWidth, v.videoHeight, m.getVideoTracks()[0].getSettings().displaySurface];
      m.getTracks().forEach((t) => t.stop());
      return r;
    })()`)]);
    assert.deepStrictEqual(got, [Math.round(d.size.width * d.scaleFactor), Math.round(d.size.height * d.scaleFactor), 'monitor']);
    w.destroy();
  },
  async 'what a page remembers'() {
    const open = async (partition) => { const w = make({ webPreferences: partition ? { partition } : {} }); await w.loadFile(path.join(__dirname, 'page.html')); return w; };
    const ask = async (code, partition) => { const w = await open(partition); const v = await w.webContents.executeJavaScript(code); await sleep(300); w.destroy(); await sleep(1500); return v; };
    await ask('localStorage.setItem("kept", "yes")');
    await sleep(3000); // with no window left the Mac lets its store go
    assert.strictEqual(await ask('localStorage.getItem("kept")', 'plugin-x'), null);
    assert.strictEqual(await ask('localStorage.getItem("kept")'), 'yes');
    const w = await open(); // one page closing as another starts
    w.destroy();
    for (let i = 0; i < 5; i++) { await sleep(60 * i); (await open()).destroy(); }
  },
  // What engine/pages.h asks for a plugin's page (shared/plugin-windows.js): its own files, what its plugin streams to it, and nothing else.
  async 'a plugin’s page'() {
    const wire = require('../node/wire.js'), http = require('http'), { pathToFileURL } = require('url');
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'td plüg-')), own = path.join(dir, 'its own'), asked = [];
    const png = nativeImage.createFromBitmap(Buffer.alloc(6 * 4 * 4, 200), { width: 6, height: 4 }).toPNG();
    const wav = Buffer.alloc(44 + 16000);
    wav.write('RIFF', 0), wav.writeUInt32LE(wav.length - 8, 4), wav.write('WAVEfmt ', 8), wav.writeUInt32LE(16, 16), wav.writeUInt16LE(1, 20), wav.writeUInt16LE(1, 22), wav.writeUInt32LE(8000, 24), wav.writeUInt32LE(16000, 28), wav.writeUInt16LE(2, 32), wav.writeUInt16LE(16, 34), wav.write('data', 36), wav.writeUInt32LE(16000, 40);
    const server = http.createServer((q, r) => {
      asked.push(q.url);
      const b = q.url === '/secret/pic' ? png : q.url === '/secret/song' ? wav : null, m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range || '');
      if (!b) return r.writeHead(q.url.startsWith('/secret/') ? 404 : 200, { 'content-type': 'image/png' }).end(q.url.startsWith('/secret/') ? '' : png);
      const at = m ? Number(m[1]) : 0, last = m && m[2] ? Math.min(Number(m[2]), b.length - 1) : b.length - 1;
      r.writeHead(m ? 206 : 200, { 'content-type': b === png ? 'image/png' : 'audio/wav', 'content-length': last - at + 1, 'accept-ranges': 'bytes', ...(m ? { 'content-range': `bytes ${at}-${last}/${b.length}` } : {}) }).end(b.subarray(at, last + 1));
    });
    server.on('upgrade', (q, k) => { asked.push('ws ' + q.url); k.destroy(); });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const at = `http://127.0.0.1:${server.address().port}/`, stream = at + 'secret/';
    fs.mkdirSync(own);
    fs.writeFileSync(path.join(dir, 'outside.png'), png), fs.writeFileSync(path.join(own, 'pic türe.png'), png), fs.writeFileSync(path.join(own, 'own.js'), 'window.ownRan = true;');
    fs.writeFileSync(path.join(own, 'in.html'), '<!doctype html><title>in</title>');
    const page = (policy) => `<!doctype html><html lang="en"><head><meta charset="utf-8">${policy ? `<meta http-equiv="Content-Security-Policy" content="default-src 'self' file:; img-src file: td-stream:; media-src td-stream:; script-src file: 'unsafe-inline'">` : ''}<title>Plügin</title></head><body>
      <img id="a" src="pic%20t%C3%BCre.png"><img id="b" src="../outside.png"><img id="c" src="td-stream://x/pic"><img id="d" src="${at}other.png"><audio id="e" src="td-stream://x/song" preload="auto"></audio><script src="own.js"></script></body></html>`;
    fs.writeFileSync(path.join(own, 'page.html'), page(false)), fs.writeFileSync(path.join(own, 'strict.html'), page(true));
    const main = make({ show: true });
    await main.loadFile(path.join(__dirname, 'page.html'));
    const real = wire.send;
    const open = async (file, more) => {
      wire.send = (op, m) => real(op, op !== 'win.new' ? m : { ...m, root: pathToFileURL(own).href + '/', stream, full: false, within: 0, ...more, script: m.script.replace('{"platform":', `{"stream":["td-stream://x/",${JSON.stringify(stream)}],"platform":`) });
      try {
        const w = make({ webPreferences: { partition: 'plugin-x' } });
        if (more) w.setBounds({ x: 30, y: 40, width: 220, height: 140 }), w.showInactive();
        await w.loadFile(path.join(own, file), { query: { language: 'en' } });
        return w;
      } finally { wire.send = real; }
    };
    for (const [file, more] of [['page.html', null], ['strict.html', null], ['page.html', { within: main.id }]]) {
      asked.length = 0;
      const w = await open(file, more), js = (c) => w.webContents.executeJavaScript(c);
      assert.deepStrictEqual(await js("[...document.images].map((x) => x.naturalWidth)"), [6, 0, 6, 0], file + ': pictures');
      assert.deepStrictEqual(await js('[window.ownRan, document.title, document.characterSet, document.compatMode, document.documentElement.lang]'), [true, 'Plügin', 'UTF-8', 'CSS1Compat', 'en']);
      await until(() => js("document.getElementById('e').readyState >= 1 && document.getElementById('e').duration === 1"), file + ': the song');
      assert.strictEqual(await js("document.getElementById('e').src"), 'td-stream://x/song');
      const no = `fetch(${JSON.stringify(at + 'f')}, { mode: 'no-cors' }).then(() => 'there', () => 'no')`;
      assert.strictEqual(await js(no), 'no');
      assert.strictEqual(await js(`new Promise((ok) => { try { const s = new WebSocket(${JSON.stringify(at.replace('http', 'ws') + 'ws')}); s.onopen = () => ok('open'); s.onerror = s.onclose = () => ok('no'); } catch (_) { ok('no'); } })`), 'no');
      await js("(() => { const i = document.createElement('iframe'); window.fr = []; i.onload = () => fr.push('loaded'); i.onerror = () => fr.push('no'); i.src = 'in.html'; document.body.append(i); })()");
      await until(() => js("fr.join()==='loaded'"), 'a page in the page');
      await js(`(() => { const i = document.createElement('iframe'); i.src = ${JSON.stringify(at + 'frame')}; document.body.append(i); navigator.sendBeacon(${JSON.stringify(at + 'beacon')}, 'x'); })()`);
      await sleep(400);
      assert.deepStrictEqual(asked.filter((u) => !/^\/secret\/(pic|song)$/.test(u)), [], file + ': nothing else was asked for');
      if (more) {
        await until(async () => (await js('[innerWidth, innerHeight]')).join() === '220,140', 'its place');
        w.setBounds({ x: 10, y: 10, width: 300, height: 200 });
        await until(async () => (await js('[innerWidth, innerHeight]')).join() === '300,200', 'its new place ' + await js('[innerWidth, innerHeight, document.visibilityState]'));
        w.hide(), w.showInactive();
        if (process.env.SHOTS) { await sleep(500); const to = path.join(process.env.SHOTS, 'within.png'); MAC ? cp.spawnSync('screencapture', ['-x', to]) : cp.spawnSync('import', ['-window', 'root', to]); }
      }
      w.destroy();
    }
    assert.strictEqual(await main.webContents.executeJavaScript('1 + 1'), 2);
    main.destroy();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  },
  // What the engine asks for plugins and for its Debug tab.
  async 'the windows, and a picture of each display'() {
    const wire = require('../node/wire.js'), w = make({ show: true, width: 420, height: 310 }), hid = make();
    await w.loadFile(path.join(__dirname, 'page.html'));
    const its = async (x) => (await wire.call('windows', {})).list.find((y) => y.id === x.id);
    await until(async () => ((await its(w)) || {}).bounds, 'it is told');
    const now = await its(w);
    assert.deepStrictEqual([now.shown, now.focusable, now.bounds.width, now.bounds.height, now.min], [true, true, w.getBounds().width, w.getBounds().height, false]);
    assert.strictEqual((await its(hid)).shown, false);
    w.destroy(), hid.destroy();
    await until(async () => !(await wire.call('windows', {})).list.length, 'none left');
    const all = await wire.call('shots', { off: false });
    if (process.platform === 'linux' && !all.length) return; // Wayland
    assert.strictEqual(all.length, screen.getAllDisplays().length);
    console.log(`pictures of the displays: ${all.map((x) => `${x.w}x${x.h}`).join(' ')}`);
    if (all[0].w) {
      assert.deepStrictEqual(await wire.call('image', { shot: 1, ops: [], out: 'size' }), { w: all[0].w, h: all[0].h });
      const png = Buffer.from(await wire.call('image', { shot: 1, ops: [{ crop: [0, 0, 40, 20] }], out: 'png' }), 'base64');
      assert.deepStrictEqual(nativeImage.createFromBuffer(png).getSize(), { width: 40, height: 20 });
    }
    wire.send('shots', { off: true });
    assert.ok(!(await wire.call('image', { shot: 1, ops: [], out: 'size' })));
  },
  async 'the clipboard'() {
    clipboard.writeText('héllo\n"x"');
    assert.strictEqual(clipboard.readText(), 'héllo\n"x"');
    assert.ok(clipboard.availableFormats().includes('text/plain'));
    const image = nativeImage.createFromBitmap(Buffer.alloc(6 * 4 * 4, Buffer.from([10, 20, 200, 255])), { width: 6, height: 4 });
    clipboard.write({ text: 't', html: '<b>t</b>', image });
    assert.deepStrictEqual([clipboard.readText(), clipboard.readHTML().includes('<b>t</b>'), clipboard.readImage().getSize()], ['t', true, { width: 6, height: 4 }]);
    clipboard.writeBuffer('x-special/test', Buffer.from([1, 0, 2]));
    assert.deepStrictEqual([...clipboard.readBuffer('x-special/test')], [1, 0, 2]);
    // A password's mark: seen when it's there, and not for a picture without one (xclip answers any question with it).
    const { isConcealed } = require('../../../shared/eclip.js');
    if (process.platform === 'linux') {
      clipboard.writeBuffer('x-kde-passwordManagerHint', Buffer.from('secret'));
      assert.strictEqual(await isConcealed(clipboard), true);
      const f = path.join(os.tmpdir(), `shellclip-${process.pid}.png`);
      fs.writeFileSync(f, image.toPNG());
      cp.spawnSync('xclip', ['-selection', 'clipboard', '-t', 'image/png', '-i', f], { stdio: 'ignore' });
      fs.unlinkSync(f);
      await until(() => clipboard.availableFormats().includes('image/png'), 'another program’s picture');
    } else clipboard.write({ image });
    assert.deepStrictEqual([await isConcealed(clipboard), clipboard.readImage().getSize()], [false, { width: 6, height: 4 }]);
    clipboard.clear();
    assert.strictEqual(clipboard.readText(), '');
  },
  async 'pictures'() {
    const i = nativeImage.createFromBitmap(Buffer.alloc(8 * 6 * 4, Buffer.from([10, 20, 200, 255])), { width: 8, height: 6 });
    assert.deepStrictEqual(i.getSize(), { width: 8, height: 6 });
    const p = nativeImage.createFromBuffer(i.toPNG());
    assert.deepStrictEqual([...p.toBitmap().subarray(0, 4)], [10, 20, 200, 255]);
    assert.deepStrictEqual(p.resize({ width: 4 }).getSize(), { width: 4, height: 3 });
    assert.deepStrictEqual(nativeImage.createFromBuffer(p.crop({ x: 1, y: 1, width: 3, height: 2 }).toPNG()).getSize(), { width: 3, height: 2 });
    assert.ok(p.toJPEG(80).length > 100 && nativeImage.createFromPath('/nope.png').isEmpty() && nativeImage.createEmpty().isEmpty());
    assert.deepStrictEqual(nativeImage.createFromDataURL(p.toDataURL()).getSize(), { width: 8, height: 6 });
    const f = path.join(os.tmpdir(), `shelltest-${process.pid}.png`);
    fs.writeFileSync(f, p.toPNG());
    assert.ok(!(await nativeImage.createThumbnailFromPath(f, { width: 4, height: 4 })).isEmpty());
    fs.unlinkSync(f);
  },
  async 'the tray and menus'() {
    let t;
    const icon = nativeImage.createFromBitmap(Buffer.alloc(16 * 16 * 4, 200), { width: 16, height: 16 });
    try { t = new Tray(icon); } catch (e) { return void assert.match(e.message, /tray/); }
    const clicks = [];
    const menu = Menu.buildFromTemplate([{ label: 'A_1 & b', click: () => clicks.push('a') }, { type: 'separator' }, { label: 'C', type: 'checkbox', checked: true, click: (i) => clicks.push(i.checked) }, { label: 'S', submenu: [{ label: 'x', type: 'radio' }, { label: 'y', type: 'radio', checked: true }] }]);
    for (let i = 0; i < 20; i++) { t.setContextMenu(menu); t.setToolTip('tip ' + i); t.setImage(icon); }
    menu._click(menu.items[2].commandId);
    assert.deepStrictEqual(clicks, [false]);
    const w = make({ show: true });
    await sleep(200);
    const closed = new Promise((r) => menu.popup({ window: w, x: 5, y: 5, callback: r }));
    await sleep(300);
    menu.closePopup();
    await closed;
    w.destroy();
    t.destroy();
    assert.ok(t.isDestroyed());
  },
  async 'a notification'() {
    const n = new Notification({ title: 'T <b>', body: 'B & c' });
    n.show();
    await Promise.race([once(n, 'show'), once(n, 'failed'), ...(MAC ? [sleep(3000)] : [])]); // a Mac asks the person first; no notification service here: it says so
    n.close();
  },
  async 'secrets'() {
    // Electron's own, without a keyring: Chromium's fixed key.
    const crypto = require('crypto');
    const c = crypto.createCipheriv('aes-128-cbc', crypto.pbkdf2Sync('peanuts', 'saltysalt', 1, 16, 'sha1'), Buffer.alloc(16, ' '));
    if (process.platform === 'linux') assert.strictEqual(safeStorage.decryptString(Buffer.concat([Buffer.from('v10'), c.update('pässword'), c.final()])), 'pässword');
    if (safeStorage.isEncryptionAvailable()) assert.strictEqual(safeStorage.decryptString(safeStorage.encryptString('sécret')), 'sécret');
    assert.throws(() => safeStorage.decryptString(Buffer.from('nonsense')));
  },
  async 'the Mac’s windows'() {
    if (!MAC) return;
    const run = (f, ...a) => cp.execFileSync(f, a, { encoding: 'utf8' });
    // Full of colours and glass, buttons over the page, shapes kept.
    const w = make({ width: 640, height: 480, titleBarStyle: 'hiddenInset', vibrancy: 'sidebar', visualEffectState: 'active', backgroundColor: '#00000000', show: true });
    await w.loadFile(path.join(__dirname, 'page.html'));
    assert.deepStrictEqual(w.getContentSize(), [640, 480]);
    w.setVibrancy(null); w.setVibrancy('popover');
    assert.match(w.getMediaSourceId(), /^window:[1-9]\d*:0$/);
    w.setContentProtection(true);
    assert.ok(w.isContentProtected());
    w.setContentProtection(false);
    w.setAspectRatio(1.5, { width: 0, height: 30 });
    w.maximize();
    await until(() => w.isMaximized(), 'maximized');
    assert.strictEqual(w.getBounds().width, screen.getPrimaryDisplay().workArea.width);
    w.unmaximize();
    await until(() => !w.isMaximized() && w.getBounds().width === 640, 'as before');
    w.minimize();
    await until(() => w.isMinimized(), 'minimized');
    w.restore();
    await until(() => !w.isMinimized(), 'back');
    w.setFullScreen(true);
    await until(() => w.isFullScreen(), 'full', 15000);
    await until(async () => await w.webContents.executeJavaScript('innerWidth') === screen.getPrimaryDisplay().bounds.width, 'the page is as wide');
    w.setFullScreen(false);
    await until(() => !w.isFullScreen() && w.getBounds().width === 640, 'no longer', 15000);
    if (process.env.SHOTS) run('screencapture', '-x', path.join(process.env.SHOTS, 'window.png'));
    // Keys: first ours, then the page's.
    w.focus();
    await until(() => w.isFocused(), 'the keyboard');
    const keys = [];
    let mine = true;
    w.webContents.on('before-input-event', (e, i) => { keys.push([i.type, i.code, i.key, i.shift]); if (mine) e.preventDefault(); });
    const js = (c) => w.webContents.executeJavaScript(c);
    await js('window.typed = []; addEventListener("keydown", (e) => typed.push(e.code)); 0');
    let types = true;
    const type = (t) => { try { run('osascript', '-e', `tell application "System Events" to keystroke "${t}"`); } catch (e) { types = false; console.log('     (no keys can be made here: ' + String(e.stderr || e.message).trim().slice(0, 90) + ')'); } };
    type('a');
    if (types) {
      await until(() => keys.some((k) => k[0] === 'keyUp' && k[1] === 'KeyA'), 'the key');
      assert.deepStrictEqual(keys.filter((k) => k[1] === 'KeyA'), [['keyDown', 'KeyA', 'a', false], ['keyUp', 'KeyA', 'a', false]]);
      await sleep(100);
      assert.deepStrictEqual(await js('typed'), []);
      mine = false;
      type('b');
      await until(async () => (await js('typed')).includes('KeyB'), 'the page has it');
    }
    w.destroy();
    const { globalShortcut, systemPreferences, powerSaveBlocker, shell: desk } = require('electron');
    assert.ok(globalShortcut.register('Control+Alt+Shift+F13', () => {}) && !globalShortcut.register('Nonsense+X', () => {}));
    globalShortcut.unregisterAll();
    assert.match(systemPreferences.getAccentColor(), /^[0-9a-f]{8}$/);
    assert.match(systemPreferences.getMediaAccessStatus('screen'), /^(granted|denied)$/);
    assert.strictEqual(typeof systemPreferences.isTrustedAccessibilityClient(false), 'boolean');
    const b = powerSaveBlocker.start('prevent-display-sleep');
    await sleep(100);
    assert.match(run('pmset', '-g', 'assertions'), /TwinDesk is in use/);
    powerSaveBlocker.stop(b);
    await until(() => !/TwinDesk is in use/.test(run('pmset', '-g', 'assertions')), 'may sleep');
    const f = path.join(os.tmpdir(), `shelltest-${process.pid} gone.txt`);
    fs.writeFileSync(f, 'x');
    await desk.trashItem(f);
    assert.ok(!fs.existsSync(f));
    assert.match(await desk.openPath('/no/such/thing'), /./);
    assert.ok(!(await app.getFileIcon('/Applications')).isEmpty());
    // The menu bar, as TwinDesk has it.
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'ShellTest', submenu: [{ label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => {} }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'copy', visible: false, acceleratorWorksWhenHidden: true }] }, { role: 'windowMenu' }]));
    for (const name of ['trayTemplate.png']) { const t = new Tray(nativeImage.createFromPath(path.join(__dirname, '../../../mac/assets', name))); t.setTitle(' ↓12%', { fontType: 'monospacedDigit' }); await sleep(200); assert.ok(t.getBounds().width > 10); if (process.env.SHOTS) run('screencapture', '-x', path.join(process.env.SHOTS, 'tray.png')); t.destroy(); }
    app.dock.hide();
    assert.ok(!app.dock.isVisible());
    await app.dock.show();
  },
  // File Shelf is the shell's own window, not a page: light and dark, with files, and gone. On GitHub what it looks like goes into the log.
  async 'File Shelf'() {
    const wire = require('../node/wire.js'), a = screen.getPrimaryDisplay().workArea, id = 9001, bounds = { x: a.x + 40, y: a.y + 40, width: 280, height: 360 };
    const words = { title: 'File Shelf', recent: 'Recently received', back: 'Back to the shelf', empty: 'Drop files here to keep them at hand', emptyRecent: 'Nothing received', hint: 'Drag them out, or right-click for Copy and Move', all: 'All 3', share: 'Share', shareHint: 'Hold on a device for more, or let go to send to its Downloads', downloads: 'Downloads', portal: 'Portal', devicesBack: 'Back', noDevices: 'No device connected', reveal: 'Show', close: 'Close', clear: 'Clear', remove: 'Remove from the shelf' };
    const items = [{ id: 'a', name: 'Grüße & 漢字 with a name that is much too long.pdf', kind: 'file', size: 123456, extension: 'PDF' }, { id: 'b', name: 'Holiday', kind: 'folder', size: null, detail: 'Folder', extension: '' }, { id: 'c', name: 'notes', kind: 'file', size: 12, extension: '' }];
    const state = (l, dark, view = 'shelf') => wire.send('shelf.state', { id, state: { view, items: l, devices: [{ id: 'pc', name: 'The other one', os: 'win', portal: false }], os: 'linux', s: words, dark } });
    const seen = (what) => {
      if (!process.env.CI) return;
      const f = path.join(os.tmpdir(), `shelf-${what}.png`), k = screen.getPrimaryDisplay().scaleFactor, r = [bounds.x - 10, bounds.y - 10, 300, 380 + 30].map((x) => Math.round(x * (MAC ? 1 : k)));
      if (MAC) cp.spawnSync('screencapture', ['-x', '-R', r.join(), f]);
      else if (process.platform === 'win32') cp.spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $i = New-Object System.Drawing.Bitmap ${r[2]}, ${r[3]}; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(${r[0]}, ${r[1]}, 0, 0, $i.Size); $i.Save('${f}')`]);
      else cp.spawnSync('import', ['-window', 'root', '-crop', `${r[2]}x${r[3]}+${r[0]}+${r[1]}`, f]);
      try { console.log(`SEEN shelf-${what} ${fs.readFileSync(f).toString('base64')}`); } catch (e) { console.log('not seen:', e.message); }
    };
    wire.send('shelf.new', { id, bounds, title: words.title, focus: true, dark: false });
    state([], false); await sleep(700); seen('empty');
    state(items, false); await sleep(400); seen('light');
    state(items, true); await sleep(400); seen('dark');
    wire.send('shelf.drag', { id, files: [__filename], icon: '' }); // the button isn't down: nothing
    wire.send('shelf.show', { id, focus: true });
    state(items.slice(1), true, 'recent'); await sleep(200);
    const menu = wire.call('menu', { win: id, items: [{ id: 1, type: 'normal', label: 'Copy', enabled: true }] });
    await sleep(500); wire.send('menu.close', {}); assert.strictEqual(await menu, 0);
    wire.send('shelf.gone', { id }); state(items, true); await sleep(200);
    assert.ok(screen.getAllDisplays().length); // it still answers
  },
  // A plugin's window without a page (../drawing.h): each of what it can draw, looked at on the screen; its picture goes into the log on GitHub.
  async 'a drawn window'() {
    const wire = require('../node/wire.js'), a = screen.getPrimaryDisplay().workArea, id = 9002, at = { x: a.x + 60, y: a.y + 60 }, k = screen.getPrimaryDisplay().scaleFactor;
    wire.send('win.new', { id, draw: true, ...at, width: 400, height: 200, title: 'Drawn', transparent: true, top: true, skipTaskbar: true, focusable: false, type: MAC ? 'panel' : '', partition: 'plugin-x' });
    wire.send('win.image', { id, name: 'red', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==' });
    wire.send('win.draw', { id, list: [
      { box: [0, 0, 400, 200], round: [0, 0, 40, 40], fill: '#102040' }, { box: [20, 20, 40, 40], fill: '#00ff00', seen: 0.5 },
      { circle: [100, 40, 20], fill: { line: [80, 0, 120, 0], stops: [[0, '#ff0000'], [1, '#0000ff']] } }, { circle: [160, 40, 20], fill: { round: [160, 40, 20], stops: [[0, '#ffffff'], [1, '#000000']] } },
      { at: [1, 0, 0, 1, 200, 20], clip: { box: [0, 0, 20, 40] }, in: [{ path: 'M0 0h40v40h-40z', fill: '#ffff00' }] }, { path: 'M260 20a20 20 0 1 1 0 40q-10-10 0-20t0-20', stroke: '#ff00ff', width: 4 },
      { image: 'red', box: [300, 20, 40, 40], round: 20 }, { text: 'A long line of text that is far too wide for its box', box: [20, 90, 120, 20], size: 14, weight: 600, fill: '#ffffff' },
      { path: 'M180 100h40', stroke: { line: [180, 0, 220, 0], stops: [[0, '#ffffff'], [1, '#ffffff']] }, width: 8, dash: [8, 8], ends: 'flat' }, { reel: [[{ box: [300, 90, 40, 40], fill: '#ffffff' }], [{ box: [300, 90, 40, 40], fill: '#000000' }]], ms: 250, name: 'r' },
      { nonsense: true }, null, { path: 'hello', fill: '#fff' }, { box: 'no', fill: 3 }] });
    const told = new Promise((ok) => { app.on('drawn', (m) => { if (m.id === id && m.k === 'measured') ok(m); }); });
    wire.send('win.measure', { id, n: 7, list: [{ text: 'Hello', size: 20 }, { text: 'Hello', size: 40, weight: 600 }, { text: '' }, { text: '1111', size: 20, even: true }, { text: '8888', size: 20, even: true }, 5] });
    const { n: which, wide } = await told;
    assert.ok(which === 7 && wide.length === 6 && wide[0] > 30 && wide[0] < 80 && wide[1] > 1.8 * wide[0] && wide[2] === 0 && Math.abs(wide[3] - wide[4]) < 0.3 && wide[5] === 0, `how wide: ${wide}`);
    wire.send('win.show', { id, on: true, focus: false });
    await sleep(1200);
    const f = path.join(os.tmpdir(), `drawn-${process.pid}.png`), r = [at.x, at.y, 400, 200].map((x) => Math.round(x * (MAC ? 1 : k)));
    const look = () => { // the screen there → (x, y) => [r, g, b]
      if (MAC) cp.spawnSync('screencapture', ['-x', '-R', r.join(), f]);
      else if (process.platform === 'win32') cp.spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $i = New-Object System.Drawing.Bitmap ${r[2]}, ${r[3]}; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(${r[0]}, ${r[1]}, 0, 0, $i.Size); $i.Save('${f}')`]);
      else if (cp.spawnSync('import', ['-window', 'root', '-crop', `${r[2]}x${r[3]}+${r[0]}+${r[1]}`, '+repage', `PNG32:${f}`]).error) return null;
      const b = fs.readFileSync(f), w = b.readUInt32BE(16), h = b.readUInt32BE(20), n = { 2: 3, 6: 4 }[b[25]], idat = [];
      assert.ok(n && b[24] === 8, `a picture of another kind: ${b[24]} ${b[25]}`);
      for (let p = 8; p < b.length; p += 12 + b.readUInt32BE(p)) if (b.toString('latin1', p + 4, p + 8) === 'IDAT') idat.push(b.subarray(p + 8, p + 8 + b.readUInt32BE(p)));
      const d = require('zlib').inflateSync(Buffer.concat(idat)), o = Buffer.alloc(w * h * n), s = w * n;
      for (let y = 0; y < h; y++) for (let x = 0, t = d[y * (s + 1)]; x < s; x++) {
        const l = x >= n ? o[y * s + x - n] : 0, u = y ? o[(y - 1) * s + x] : 0, c = x >= n && y ? o[(y - 1) * s + x - n] : 0, q = l + u - c, e = [Math.abs(q - l), Math.abs(q - u), Math.abs(q - c)];
        o[y * s + x] = d[y * (s + 1) + 1 + x] + [0, l, u, (l + u) >> 1, e[0] <= e[1] && e[0] <= e[2] ? l : e[1] <= e[2] ? u : c][t];
      }
      return (x, y) => [...o.subarray((Math.floor(y * h / 200) * w + Math.floor(x * w / 400)) * n).subarray(0, 3)];
    };
    const px = look();
    if (!px) { console.log('no pictures of the screen here'); wire.send('win.gone', { id }); return; }
    if (process.env.CI) console.log(`SEEN drawn ${fs.readFileSync(f).toString('base64')}`);
    const wrong = [], is = (what, x, y, c) => { const g = px(x, y); if (!g.every((v, i) => Math.abs(v - c[i]) < 42)) wrong.push(`${what}: ${g}, not ${c}`); }; // (a Mac's screen has colours of its own)
    is('a box', 380, 100, [16, 32, 64]); is('its own corners, none of the system’s', 2, 2, [16, 32, 64]); is('half seen', 40, 40, [8, 143, 32]); is('a line of colours', 84, 40, [230, 0, 25]); is('its end', 116, 40, [25, 0, 230]); is('from the middle', 160, 40, [250, 250, 250]);
    is('clipped', 210, 40, [255, 255, 0]); is('cut off', 230, 40, [16, 32, 64]); is('arcs and curves', 280, 40, [255, 0, 255]); is('a picture', 320, 40, [255, 0, 0]); is('its corner', 302, 22, [16, 32, 64]); is('dashes', 184, 100, [255, 255, 255]); is('between them', 192, 100, [16, 32, 64]);
    let n = 0, beyond = 0; for (let y = 90; y < 110; y++) for (let x = 20; x < 175; x++) if (px(x, y)[0] > 150) x < 142 ? n++ : beyond++;
    if (n < 80 || beyond) wrong.push(`text: ${n} dots, ${beyond} beside it`);
    const turns = new Set(); for (let i = 0; i < 12 && turns.size < 2; i++) { turns.add(look()(320, 110)[0] > 128); await sleep(90); } if (turns.size < 2) wrong.push('pictures that turn by themselves do not');
    wire.send('win.gone', { id }); wire.send('win.draw', { id, list: [] }); fs.rmSync(f, { force: true });
    assert.deepStrictEqual(wrong, []);
    assert.ok(screen.getAllDisplays().length); // it still answers
  },
  async 'a process of ours'() {
    const f = path.join(os.tmpdir(), `shelltest-${process.pid}.js`);
    fs.writeFileSync(f, 'process.parentPort.on("message", (e) => process.parentPort.postMessage({ got: e.data }));');
    const c = utilityProcess.fork(f, [], { serviceName: 'x' });
    await once(c, 'spawn');
    c.postMessage({ a: Buffer.from([1, 2]) });
    const [m] = await once(c, 'message');
    assert.deepStrictEqual([...m.got.a], [1, 2]);
    c.kill();
    await once(c, 'exit');
    fs.unlinkSync(f);
    assert.strictEqual(typeof await session.defaultSession.resolveProxy('https://example.com'), 'string');
  },
};

// Windows opened and closed: neither process may keep any of them.
async function many(n) {
  const mb = () => { const m = app.getAppMetrics(); return { all: Math.round(m.reduce((a, x) => a + x.memory.workingSetSize, 0) / 1024), procs: m.length, shell: Math.round(m.find((x) => x.type === 'GPU').memory.workingSetSize / 1024) }; };
  const cycle = async () => { const w = make({ show: true }); await w.loadFile(path.join(__dirname, 'page.html')); w.webContents.send('hear', Buffer.alloc(2e5)); await w.webContents.executeJavaScript('1'); w.destroy(); };
  for (let i = 0; i < 10; i++) await cycle();
  await sleep(1500);
  const a = mb();
  for (let i = 0; i < n; i++) await cycle();
  await sleep(1500);
  const b = mb();
  console.log(`${n} windows: the shell ${a.shell} -> ${b.shell} MB, ${a.procs} -> ${b.procs} processes`);
  assert.ok(b.procs <= a.procs + 1, 'web processes stay');
  if (!process.env.ASAN_OPTIONS) assert.ok(b.shell - a.shell < 6 + n / 20, 'the shell grows');
}

app.on('window-all-closed', () => {}); // the tests decide
app.whenReady().then(async () => {
  let bad = 0;
  if (!app.requestSingleInstanceLock()) throw new Error('another runs');
  for (const [name, fn] of Object.entries(tests)) {
    if (process.env.ONLY && !name.includes(process.env.ONLY)) continue;
    try { await fn(); console.log('ok  ', name); } catch (e) { bad++; console.log('FAIL', name, '\n', e.stack); for (const w of BrowserWindow.getAllWindows()) w.destroy(); }
  }
  try { await many(Number(app.commandLine.getSwitchValue('many')) || 20); } catch (e) { bad++; console.log('FAIL many', e.message); }
  console.log(bad ? `${bad} failed` : 'all ok');
  app.exit(bad ? 1 : 0);
}).catch((e) => { console.log(e); app.exit(2); });
