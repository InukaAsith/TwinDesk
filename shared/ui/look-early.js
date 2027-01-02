// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// In the control window's <head>, before it paints: Aether (html.glass) or Simple (General › Appearance › Style)
// from the window's ?look= query (the main process passes settings.ui.style), so the first frame is
// already the right one. Aether unless it says simple; UI.look keeps it in step afterwards.
// A plugin's theme (contributes.themes) is colours only: SkinLook.set(theme, the id of one of its accents) puts them into the
// window's own CSS variables, light or dark as the window is (shared/ui/ui-skin.css has the rest). One with a base is a former look of TwinDesk's: 'glass' or 'simple'.
'use strict';
const SkinLook = (() => {
  const root = document.documentElement;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let skin = null, own = '', last = '', put = [];
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((n, c, i) => n + c * [0.2126, 0.7152, 0.0722][i], 0);
  const ink = (hex) => (lum(hex) > 0.35 ? '#161618' : '#ffffff'); // what is read on that colour
  const now = (s) => (dark.matches ? s.dark : s.light);
  function draw() {
    const key = skin ? JSON.stringify([skin, own, dark.matches]) : '';
    if (key === last) return;
    last = key;
    for (const k of put) root.style.removeProperty(k);
    put = [];
    root.classList.toggle('skin', !!skin);
    root.classList.toggle('plain', !!skin && skin.base === 'simple');
    root.style.colorScheme = '';
    root.classList.toggle('glass', skin ? skin.base === 'glass' : root.classList.contains('glass'));
    if (!skin || skin.base) return; // a former look, as it was, in the person's own accent
    const c = now(skin);
    const mix = (n, over = 'transparent') => `color-mix(in srgb, ${c.text} ${n}%, ${over})`;
    const pick = (skin.accents || []).find((a) => a.id === own);
    const accent = pick ? now(pick) : c.accent;
    const vars = {
      '--accent': accent, '--on-accent': ink(accent), '--content': c.background, '--sidebar': c.sidebar || c.background, '--card': c.card, '--text': c.text,
      '--muted': c.muted || mix(68, c.card), '--faint': mix(48, c.card), '--idle': mix(48, c.card), '--line': mix(9), '--row-line': mix(8),
      '--control': c.control || mix(8, c.card), '--control-line': mix(12), '--track-off': mix(18), '--nav-hover': mix(6), '--shadow': 'none',
      '--skin-r': `${skin.radius}px`,
    };
    // Dark or light by its card, not by the system: a theme may be dark in Light too.
    const night = lum(c.card) < 0.18;
    root.style.colorScheme = night ? 'dark' : 'light'; // the lists, scroll bars and fields the browser draws
    const usual = night ? { good: '#30d158', warn: '#ff9f0a', bad: '#ff6961' } : { good: '#1a7a34', warn: '#955400', bad: '#c42b26' };
    for (const k of ['good', 'warn', 'bad']) vars[`--${k}`] = c[k] || usual[k];
    (skin.colors || [accent, accent, accent]).forEach((x, i) => { vars[`--tint-${i}`] = x; vars[`--ink-${i}`] = ink(x); });
    for (const [k, x] of Object.entries(vars)) root.style.setProperty(k, x);
    put = Object.keys(vars);
  }
  dark.addEventListener('change', draw);
  return { set(s, accent) { skin = s || null; own = accent || ''; draw(); } };
})();
try {
  const q = new URLSearchParams(location.search);
  if (q.get('line')) document.documentElement.style.setProperty('--boot-line', JSON.stringify(q.get('line'))); // shared/ui/boot.css
  if (q.get('by')) document.documentElement.style.setProperty('--boot-by', JSON.stringify(q.get('by')).replace('\\n', '\\a '));
  const s = q.get('look');
  const skin = JSON.parse(q.get('skins') || '[]').find((x) => x.id === s);
  document.documentElement.classList.toggle('glass', !skin && s !== 'simple');
  document.documentElement.dataset.brand = q.get('brand') || '';
  document.documentElement.classList.toggle('solid', !skin && s !== 'simple' && q.get('backdrop') === 'solid');
  if (skin) SkinLook.set(skin, q.get('themeAccent'));
  if ((!skin || skin.base) && /^#[0-9a-f]{6}$/i.test(q.get('accent') || '')) document.documentElement.style.setProperty('--accent', q.get('accent')); // the accent from the first frame too, not once the state is here
} catch {
  document.documentElement.classList.add('glass');
}

// While the window isn't the one in front (behind another, or hidden), the animations that never
// end wait where they are: a connected device's breathing dot alone repaints the whole window 60
// times a second for as long as it's open. Only those, and only ours: a header that rises in once
// still does, and what the page paused itself stays paused. They go on when the window is back.
(() => {
  const root = document.documentElement;
  const held = new Set(); // what this paused
  const endless = (a) => { try { return a.effect.getTiming().iterations === Infinity; } catch { return false; } };
  const hold = (a) => {
    if (!endless(a) || a.playState !== 'running' || (a.effect.target && a.effect.target.closest && a.effect.target.closest('#boot'))) return; // the loading picture (shared/ui/boot.css) is gone in a moment
    a.pause();
    held.add(a);
    if (held.size > 500) for (const x of held) if (!(x.effect && x.effect.target && x.effect.target.isConnected)) held.delete(x);
  };
  const still = () => {
    const now = document.hidden || !document.hasFocus();
    root.classList.toggle('still', now);
    if (!document.getAnimations) return;
    if (now) document.getAnimations().forEach(hold);
    else {
      for (const a of held) try { a.play(); } catch { /* gone */ }
      held.clear();
    }
  };
  // One that starts meanwhile (a list drawn again) waits too.
  addEventListener('animationstart', (e) => {
    if (root.classList.contains('still') && e.target && e.target.getAnimations) e.target.getAnimations().forEach(hold);
  }, true);
  addEventListener('focus', still);
  addEventListener('blur', still);
  document.addEventListener('visibilitychange', still);
  still();
})();
