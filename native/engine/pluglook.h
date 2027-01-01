// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How TwinDesk's window looks now, for a plugin's own page to look the same (ctx.look(), docs/plugins.md): run in the window's page, only reads.
// In TwinDesk 3 the plugins ran this there themselves (theme.js in twindesk-plugins); nothing of a plugin's runs in TwinDesk's page any more.
#pragma once

namespace td {

inline constexpr const char *kPluginLook = R"js((() => {
  // TwinDesk's own “Starting…” lies under a plugin's page, which may be see-through.
  for (const x of document.querySelectorAll('.plugin-sheet > .hint')) if (x.offsetParent) x.style.visibility = 'hidden';
  const names = ['--text', '--muted', '--line', '--row-line', '--sheen', '--control', '--control-line', '--track-off', '--accent', '--accent-text', '--accent-soft', '--base', '--content', '--bad', '--good', '--warn'];
  const c = getComputedStyle(document.documentElement), probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden';
  probe.innerHTML = '<div class="card"></div><button class="btn">x</button><button class="btn primary">x</button><select><option>x</option></select><input type="search">';
  document.body.append(probe);
  const [card, btn, main, sel, field] = [...probe.children].map((x) => getComputedStyle(x)), opt = getComputedStyle(probe.querySelector('option'));
  const box = (x) => ({ bg: x.background, border: x.border, r: x.borderRadius, sh: x.boxShadow, fg: x.color });
  const out = {
    vars: Object.fromEntries(names.map((n) => [n, c.getPropertyValue(n).trim()])), font: getComputedStyle(document.body).fontFamily,
    dark: c.colorScheme === 'dark' || (c.colorScheme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches),
    card: card.backgroundColor, as: { card: box(card), btn: box(btn), main: box(main), sel: box(sel), field: box(field), opt: { bg: opt.backgroundColor, fg: opt.color } },
  };
  probe.remove();
  return JSON.stringify(out);
})())js";

} // namespace td
