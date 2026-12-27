// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Any theme TwinDesk takes can be read (docs/plugins.md, Themes): made-up ones at the edge of what's allowed, light and
// dark, on every page of the window. Each text's contrast with what's behind it is measured in the page.
// Run with Electron: electron shared/test/theme-contrast-window.js   (TWINDESK_SHOTS=<folder>: pictures)
'use strict';
if (!process.versions.electron) {
  console.log('theme-contrast-window: run with Electron to measure the actual window');
  return;
}
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, nativeTheme } = require('electron');
const M = require('../plugin-model.js');
const Look = require('../look.js');
const ROOT = path.join(__dirname, '..', '..');
const user = fs.mkdtempSync(path.join(os.tmpdir(), 'td-theme-'));
app.setPath('userData', user);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const dracula = { background: '#282a36', sidebar: '#21222c', card: '#343746', text: '#f8f8f2', accent: '#bd93f9' };
const paper = { background: '#efe6d2', card: '#f7f0df', text: '#5b4a2f', muted: '#776545', accent: '#a8672a' };
const THEMES = [
  { id: 'neon', name: 'Neon', radius: 0, light: { background: '#ffffff', card: '#ffffff', text: '#000000', accent: '#0a7d00' }, dark: { background: '#000000', card: '#000000', text: '#39ff14', accent: '#ffff00' } }, // no colors, no accents
  { id: 'night', name: 'Always dark', radius: 24, colors: ['#ff79c6', '#8be9fd', '#50fa7b'], light: dracula, dark: dracula }, // dark in Light too
  { id: 'paper', name: 'Always light', light: paper, dark: paper, colors: ['#5b4a2f', '#ffffff', '#a8672a'], accents: Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, name: `A rather long name ${i}`, light: `#${(0x603010 + i * 0x040804).toString(16)}`, dark: '#8a2b2b' })) },
];

// In the page: the texts that can't be read, as [contrast, text, class].
const audit = () => {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const memo = new Map();
  const rgba = (v) => { if (!memo.has(v)) { c.clearRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = v; c.fillRect(0, 0, 1, 1); memo.set(v, [...c.getImageData(0, 0, 1, 1).data].map((x, i) => (i === 3 ? x / 255 : x))); } return memo.get(v); };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
  const lum = (x) => x.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const out = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement, text = walk.currentNode.data.trim();
    if (!text || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest('script, style, option, [disabled], svg')) continue;
    const box = e.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const chain = [];
    let picture = false, dim = 1;
    for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.backgroundImage !== 'none') picture = true; dim *= Number(s.opacity); chain.push(s.backgroundColor); if (rgba(s.backgroundColor)[3] === 1) break; }
    if (picture || dim < 1) continue; // a picture behind it, or dimmed as off
    const back = chain.reverse().reduce((b, v) => over(rgba(v), b), [255, 255, 255]);
    const [a, b] = [lum(over(rgba(getComputedStyle(e).color), back)), lum(back)].sort((m, n) => n - m);
    const k = (a + 0.05) / (b + 0.05);
    if (k < 3) out.push([k.toFixed(1), text.slice(0, 40), `${e.tagName}.${e.className}`.slice(0, 60), getComputedStyle(e).color, `rgb(${back.map(Math.round)})`]);
  }
  return out;
};

app.whenReady().then(async () => {
  const m = M.manifest({ id: 'hard', name: 'Hard', version: '1.0.0', contributes: { themes: THEMES } });
  assert.ok(m.ok, m.why);
  const skins = m.m.contributes.themes.map((x) => ({ ...x, id: `hard/${x.id}` }));
  Look.setSkins(skins);
  const { ipcMain } = require('electron');
  ipcMain.handle = ((was) => (n, f) => was.call(ipcMain, n, f))(ipcMain.handle);
  const dir = path.join(ROOT, 'windows');
  const settings = require(path.join(dir, 'settings.js')).normalize({ ui: { tab: 'general' }, setup: { done: true } });
  const Mods = require('../modules.js');
  let win = null;
  const state = () => ({
    ...settings, device: { id: 'local', name: 'This PC' }, peer: { deviceId: 'mac1', id: 'mac1', name: 'MacBook Air', os: 'mac', caps: {} }, link: { state: 'connected', macName: 'MacBook Air', rtt: 3 }, paired: { id: 'mac1', name: 'MacBook Air', os: 'mac' }, guests: [], found: [], addresses: ['192.0.2.10'], discovery: { on: true }, stream: {}, wake: { peers: {} }, input: 'home', kvmState: { helper: '' },
    clipboard: { ...settings.clipboard, history: [{ at: Date.now(), dir: 'in', text: 'copied', from: 'MacBook Air' }, { at: Date.now() - 6e4, dir: 'out', text: 'here', pinned: true }] }, vcam: {}, pcScreen: { ...settings.pcScreen, mode: 'off', monitors: [], extendPx: [1920, 1080], mac: { accept: false }, vdd: { checked: true, installed: true } }, pcApps: {}, apps: { list: [] },
    terminal: { ...settings.terminal, server: {} }, files: { ...settings.files, received: '', smb: {}, incoming: [], drag: {}, clip: {} }, notifs: { ...settings.notifs, history: [{ id: '1', at: Date.now(), app: 'App', appName: 'App', title: 'Hello', body: 'a message' }], apps: [] }, phone: { nearby: [], assets: 0, settings: settings.phone },
    setup: { missing: [], show: false }, net: { ...settings.net, radio: 'on' }, hub: { ...settings.hub, connected: false }, about: { app: { name: 'TwinDesk', version: '3.4.0' }, pc: {} }, updates: {}, mesh: {}, peers: [],
    modules: Mods.view(settings.modules, []), look: Look.view(settings.ui),
  });
  const push = () => { if (win) win.webContents.send('state', state()); };
  require(path.join(dir, 'ipc.js'))({ settings, buildState: state, save() {}, push, onLanguage() {}, phone: { assetsView: () => ({ wallpaper: '', apps: [] }) }, link: { peerOs: 'mac' }, peerApps: { refresh() {} }, apps: { refresh() {} }, hub: () => ({ act() {} }) });
  win = new BrowserWindow({ show: false, width: 1000, height: 850, webPreferences: { preload: path.join(dir, 'preload-app.js'), sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  await win.loadFile(path.join(dir, 'app.html'), { query: { language: 'en', off: '' } });
  const js = (code) => win.webContents.executeJavaScript(code);
  for (let i = 0; i < 100 && !(await js('!!UI.state')); i++) await delay(50);
  await win.webContents.insertCSS('*, *::before, *::after { transition: none !important; animation: none !important; }');
  await js("document.querySelectorAll('dialog').forEach((d) => d.close()); 1");
  const pages = ['home', 'connection', 'general', 'cursor', 'keyboard', 'clipboard', 'notifications', 'activity', 'files', 'drop', 'audio', 'camera', 'rezume', 'terminal', 'multi', 'about'];
  const bad = new Map();
  let texts = 0;
  // Aether with solid surfaces too, in some of its accents.
  const solid = ['#0a84ff', '#ff9f0a', '#8e8e93'].map((accent) => ({ id: 'glass', name: 'Solid' + accent.slice(1), accent, pages: ['home', 'connection', 'general', 'clipboard', 'files'] }));
  for (const skin of [...skins, ...solid]) for (const th of ['light', 'dark']) {
    Object.assign(settings.ui, { style: skin.id, accent: skin.accent || '', backdrop: skin.accent ? 'solid' : '' });
    nativeTheme.themeSource = th;
    push();
    await delay(350);
    for (const id of skin.pages || pages) {
      win.webContents.send('go', id);
      await delay(110);
      await js("[...document.querySelectorAll('#content button')].filter((b) => b.textContent.trim() === 'Dismiss' && b.offsetParent).forEach((b) => b.click()); 1"); // the page's introduction
      await delay(60);
      texts += await js("document.querySelectorAll('#content .label').length");
      for (const [k, text, where, fg, bg] of await js(`(${audit})()`)) { const key = `${where} ${fg} on ${bg}`; if (!bad.has(key)) bad.set(key, `${skin.accent || skin.id} ${th} ${id}: ${k} "${text}" ${key}`); }
      if (process.env.TWINDESK_SHOTS && ['general', 'cursor', 'notifications'].includes(id)) { await delay(250); fs.writeFileSync(path.join(process.env.TWINDESK_SHOTS, `theme-${skin.name.replace(/ /g, '')}-${th}-${id}.png`), (await win.webContents.capturePage()).toPNG()); }
    }
  }
  assert.ok(texts > 500, `pages were shown (${texts})`);
  assert.ok(!bad.size, `can’t be read:\n${[...bad.values()].join('\n')}`);
  console.log(`theme-contrast-window: ${skins.length} themes, light and dark, ${pages.length} pages: ok`);
  app.exit(0);
}).catch((e) => { console.error(e); app.exit(1); });
app.on('quit', () => { try { fs.rmSync(user, { recursive: true, force: true }); } catch (_) { /* still open */ } });
