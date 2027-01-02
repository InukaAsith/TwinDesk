// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The window's look (General › Appearance), in the main process of each app: the style (Aether, the
// default, saved as 'glass', or Simple; shared/ui/ui-glass.css, ui-look.css), the theme (System, Light, Dark) and the accent colour.
// settings.ui.style, settings.ui.theme and settings.ui.accent (Aether and Simple); an empty accent
// follows the system's accent colour (macOS and Windows; Linux has none to read: blue).
// A local preference, never synchronized to another device.
'use strict';

const THEMES = ['system', 'light', 'dark'];
const STYLES = ['glass', 'simple'];
// The swatches offered beside "System"; any #rrggbb is accepted.
const ACCENTS = ['#0a84ff', '#5e5ce6', '#bf5af2', '#d6409f', '#ff375f', '#ff453a', '#ff7a59', '#ff9f0a', '#30d158', '#00c7be', '#32ade6', '#ac8e68', '#8e8e93'];
const FALLBACK = '#0a84ff';
const HEX = /^#[0-9a-f]{6}$/;
// A theme of a plugin (contributes.themes): '<plugin>/<theme>'. The choice is kept while the plugin is away; until it's
// back, the window has Aether. The themes there are come from plugins-app.js.
const SKIN = /^[a-z][a-z0-9-]{1,39}\/[a-z][a-z0-9-]{0,19}$/;
let skins = [];
// settings.ui.themeAccent: which of a theme's own accents (its id); '' or one it hasn't got is the theme's own colour.
const setSkins = (list) => { skins = list; };
const skinOf = (v) => skins.find((s) => s.id === v) || null;
const styles = () => [...STYLES, ...skins.map((s) => s.id)];

const style = (v) => (STYLES.includes(v) || (typeof v === 'string' && SKIN.test(v)) ? v : 'glass');
const theme = (v) => (THEMES.includes(v) ? v : 'system');
const accent = (v) => (typeof v === 'string' && HEX.test(v.toLowerCase()) ? v.toLowerCase() : '');

const themeAccent = (v) => (typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,19}$/.test(v) ? v : '');

// settings.ui.backdrop: what is behind Aether, '' its gradient or 'solid' (plain dark or light surfaces with a touch of the
// accent, as the Android app's).
const backdrop = (v) => (v === 'solid' ? 'solid' : '');
// settings.ui.tray: the tray icon, '' in colour or 'plain' (white, or black on a light taskbar). The Mac's: '' plain, as the menu bar's others, or 'colour'.
const tray = (v) => (v === 'plain' || v === 'colour' ? v : '');

// settings.ui.logo: TwinDesk's own icon, '' the one it comes with ('own'), 'glass' (3.6.5's Liquid Glass) or 'flat' (without a box, but in the Dock), 'first' (3.6.4's first) or 'classic', dark or light as the window is; or
// 'glass-dark', 'classic-light'…: always that, on its box.
const LOGOS = ['glass', 'flat', 'first', 'classic', ...['own', 'glass', 'flat', 'first', 'classic'].flatMap((l) => [l + '-dark', l + '-light'])];
// settings.ui.brand: where TwinDesk's mark and name are, '' at the top of the sidebar (up in the title bar once it's scrolled) or 'bar' (always there).
const brand = (v) => (v === 'bar' ? 'bar' : '');
const logo = (v) => (LOGOS.includes(v) ? v : '');
// The picture for the window, the taskbar or the Dock; '': the app's own.
const logoFile = (assets, v) => {
  if (!logo(v)) return '';
  const bare = process.platform !== 'darwin' && /^(own|glass|flat)/.test(v); // its dark one is a file of its own: without either, no box
  return require('path').join(assets, `logo-${bare ? v : v.replace(/-dark$/, '')}.png`);
};

// systemPreferences.getAccentColor(): "rrggbbaa" on macOS and Windows; missing or throwing elsewhere.
function osAccent(systemPreferences) {
  try {
    const c = systemPreferences && typeof systemPreferences.getAccentColor === 'function' ? systemPreferences.getAccentColor() : '';
    if (typeof c === 'string' && /^[0-9a-f]{6}/i.test(c)) return '#' + c.slice(0, 6).toLowerCase();
  } catch {}
  return '';
}

// What the window gets in its state: the choice, and the colour to use now.
function view(ui, systemPreferences) {
  const os = osAccent(systemPreferences);
  const a = accent(ui && ui.accent);
  const skin = skinOf(ui && ui.style);
  const s = style(ui && ui.style);
  return { style: skin || STYLES.includes(s) ? s : 'glass', skin, skins: skins.map(({ id, name, light, dark, colors, base }) => ({ id, name, light, dark, colors, base })), theme: theme(ui && ui.theme), accent: a, themeAccent: themeAccent(ui && ui.themeAccent), backdrop: backdrop(ui && ui.backdrop), brand: brand(ui && ui.brand), tray: tray(ui && ui.tray), logo: logo(ui && ui.logo), os: os || FALLBACK, color: a || os || FALLBACK, accents: ACCENTS };
}

// nativeTheme.themeSource for a theme choice. On Linux, "system" is left to linux/theme.js.
function applyTheme(nativeTheme, t) {
  const want = theme(t);
  if (nativeTheme && nativeTheme.themeSource !== want) nativeTheme.themeSource = want;
}

// The main window's own colour, seen until its page paints: the page's (ui-look.css --base, a theme's background, Simple's --content).
function ground(ui, dark) {
  const v = view(ui);
  if (v.skin && !v.skin.base) return (dark ? v.skin.dark : v.skin.light).background;
  return (v.skin ? v.skin.base : v.style) === 'simple' ? (dark ? '#1e1e1f' : '#f2f2f5') : dark ? '#151518' : '#f2f2f5';
}

module.exports = { ground, setSkins, styles, THEMES, STYLES, ACCENTS, FALLBACK, style, theme, accent, themeAccent, backdrop, tray, brand, logo, logoFile, osAccent, view, applyTheme };
