// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plugins add to TwinDesk's window: pages in the sidebar, cards on its own pages, sections in General. Loaded
// after the pages and before the shell, and only when a plugin that is on adds something (modload.js data-if): the
// window's address then carries the list (shared/plugins-app.js query()), and it stays as it is until the window loads
// again. What is in each comes from the plugin while it can be seen: when it comes into view, after something in it
// was pressed, and when the plugin says so (ctx.ui.refresh()). Nothing is asked in between, and there is no timer.
// A plugin's fault shows in its own card; it never reaches the page around it.
//   UI.pluginGeneral() → the sections for General (each app's ui-general.js)
'use strict';

(function () {
  let list = [];
  try { list = JSON.parse(new URLSearchParams(location.search).get('plug') || '[]'); } catch { return; }
  if (!Array.isArray(list) || !list.length || !UI.api || !UI.api.plugins) return;
  const t = (s, v) => I18n.t(s, v);
  const { el } = UI;
  const accent = () => { const c = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(); return /^#[0-9a-f]{6}$/i.test(c) ? c : undefined; };
  const ask = async (a) => { try { return await UI.api.plugins({ accent: accent(), ...a }); } catch (e) { return { ok: false, error: String((e && e.message) || e) }; } };
  const spots = new Set(); // every place, to tell when its plugin has something new

  // In view or not, from the browser: also right for a tab, a section and a page that isn't the one shown.
  const eyes = new IntersectionObserver((seen) => { for (const e of seen) e.target.plugin.see(e.isIntersecting); });

  function watch(node, id, look) {
    const s = { id, seen: false, old: true,
      see(on) { s.seen = on; if (on && s.old) s.look(); },
      look() { if (!s.seen || document.hidden) { s.old = true; return; } s.old = false; look(); } };
    node.plugin = s;
    spots.add(s);
    eyes.observe(node);
    return s;
  }
  if (UI.api.onPluginsUi) UI.api.onPluginsUi((o) => { for (const s of spots) if (o && Array.isArray(o.changed) && o.changed.includes(s.id)) s.look(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) for (const s of spots) if (s.old) s.look(); });

  // One place that a plugin fills with cards. heading: the card's title, when it is one card.
  function place(plugin, kind, what, heading) {
    const box = el('div', { class: `plugin-spot plugin-${kind}`, attrs: { 'data-literal': '' } });
    const bad = UI.note('bad', '', { literal: true });
    bad.hidden = true;
    let failed = ''; // what the last press came back with
    let asking = false, again = false, waiting = false;
    let mine = false; // something here was just used: drawn again even while it has the focus, which stays there

    async function run(op, args, confirm) {
      if (confirm && !window.confirm(confirm)) return;
      const r = await ask({ do: 'call', id: plugin.id, op, args });
      failed = r && r.ok ? '' : (r && r.error) || t('That didn’t work');
      mine = true;
      look();
    }
    const kit = {
      t, run,
      button: (label, fn, b = {}) => UI.button(label, fn, `small${b.primary ? ' primary' : ''}${b.danger ? ' danger' : ''}`),
      toggle: (label, on, fn, disabled) => { const s = UI.switch(fn, { label, disabled }); s.set(on); return s.el; },
    };
    const row = (r) => {
      const x = UI.row(r.label, r.hint, PluginRows.controls(r, kit), { literal: true });
      const i = PluginRows.icon(r);
      if (i) x.prepend(i);
      return x;
    };
    function card(c, title) {
      const rows = c.rows.map(row);
      if (c.note && c.note.text) rows.unshift(UI.note({ good: 'ok', warn: 'warn', bad: 'bad' }[c.note.kind] || 'info', c.note.text, { literal: true }));
      if (c.list) rows.push(el('div', { class: 'plugin-list', attrs: { tabindex: '0', role: 'group', 'aria-label': c.title || title } }, c.list.map(row)));
      if (!rows.length) return null;
      const w = UI.card((c.title || title || '').replace(/[{}]/g, ''), rows, { cls: 'keep-on' }); // its own, not the page's switch
      w.dataset.literal = '';
      return w;
    }
    const said = (text) => UI.card(heading || '', [UI.row(text, '', [], { literal: true })]);
    function draw(r) {
      if (PluginRows.busy(box) && (!mine || (document.activeElement.dataset || {}).busy)) { // being written in: when that's done
        if (!waiting) {
          waiting = true;
          const ENDS = ['focusout', 'pointerup', 'change'];
          const go = () => { for (const e of ENDS) box.removeEventListener(e, go); setTimeout(() => { waiting = false; look(); }, 50); };
          for (const e of ENDS) box.addEventListener(e, go);
        }
        return;
      }
      mine = false;
      const all = () => [...box.querySelectorAll('button, input, select')];
      const at = all().indexOf(document.activeElement);
      const tops = [...box.querySelectorAll('.plugin-list')].map((x) => x.scrollTop);
      let cards = [];
      const error = failed || (r && r.error) || '';
      if (r && r.on === false) cards = kind !== 'card' ? [said(kind === 'page' ? t('Off') : t('Off. Switch {name} on in Plugins & Modules.', { name: plugin.name }))] : [];
      else if (!r || (!r.running && !error)) cards = [said(t('Starting…'))];
      else cards = (r.cards || []).map((c) => card(c, heading)).filter(Boolean);
      if (!cards.length && heading && kind === 'general') cards = [said(t('Nothing here yet'))];
      bad.set(error ? `${plugin.name}: ${t(error)}` : ''); // TwinDesk's own refusals are in the catalogs
      box.replaceChildren(...cards, bad);
      if (at >= 0 && all()[at]) all()[at].focus({ preventScroll: true });
      box.querySelectorAll('.plugin-list').forEach((x, i) => { x.scrollTop = tops[i] || 0; });
    }
    async function look() {
      if (asking) { again = true; return; }
      asking = true;
      try { draw(await ask({ do: 'surface', id: plugin.id, kind, what })); } catch (e) { console.error(`plugin ${plugin.id}:`, e); }
      asking = false;
      if (again) { again = false; look(); }
    }
    if (heading) box.append(said(t('Starting…')), bad);
    watch(box, plugin.id, look);
    return box;
  }

  // On and off, in the page's header: the switch the Plugins window has. Asked for when the page comes into view.
  function power(plugin, page) {
    const head = page && page.querySelector('.page-head');
    if (!head) return;
    const show = (r) => {
      if (!r || typeof r.on !== 'boolean') return;
      sw.set(r.on);
      const wait = page.querySelector('.plugin-sheet .hint'); // a page of its own html: behind its view
      if (wait) wait.textContent = r.on ? t('Starting…') : t('Off');
    };
    const look = async () => show(await ask({ do: 'state', id: plugin.id }));
    const sw = UI.switch(async (on) => {
      const r = await ask({ do: 'set', id: plugin.id, on });
      bad.set(r && r.ok ? '' : t((r && (r.why || r.error)) || 'That didn’t work'));
      if (r && r.ok) bad.remove(); else head.after(bad);
      look();
    }, { label: plugin.name });
    sw.set(true);
    sw.el.classList.add('plugin-power');
    head.append(sw.el);
    const bad = UI.note('bad', '', { literal: true });
    watch(head, plugin.id, look);
  }

  // A page of its own html: a view of its own over this window (shared/plugin-windows.js), kept where the page is and
  // out of the way of anything drawn over it.
  function sheet(plugin, p) {
    const box = el('div', { class: 'plugin-sheet' }, [el('p', { class: 'hint', text: t('Starting…') })]);
    let last = '', frame = 0;
    const put = async (rect) => {
      const k = JSON.stringify(rect);
      if (k === last) return;
      last = k;
      const r = await ask({ do: 'view', id: plugin.id, what: p.id, rect });
      if (rect && (!r || !r.ok) && last === k) last = ''; // not running yet: asked again when it says so
    };
    const where = () => {
      frame = 0;
      const content = document.getElementById('content');
      const c = content.getBoundingClientRect(), b0 = box.getBoundingClientRect();
      if (!s.seen || document.hidden || !b0.width) return put(null);
      box.style.height = `${Math.max(240, Math.floor(c.bottom - (b0.top + content.scrollTop) - 16))}px`;
      const b = box.getBoundingClientRect();
      const inset = 12;
      const clear = [[b.left + inset, b.top + inset], [b.right - inset, b.top + inset], [b.left + b.width / 2, b.top + b.height / 2], [b.left + inset, b.bottom - inset], [b.right - inset, b.bottom - inset]]
        .every(([x, y]) => { const at = document.elementFromPoint(x, y); return at && box.contains(at); });
      return put(clear ? { x: b.left, y: b.top, w: b.width, h: b.height } : null);
    };
    const soon = () => { if ((s.seen || last !== 'null') && !frame) frame = requestAnimationFrame(where); };
    const s = watch(box, plugin.id, () => { last = ''; soon(); });
    s.see = (on) => { s.seen = on; soon(); };
    new ResizeObserver(soon).observe(box);
    new MutationObserver(soon).observe(document.body, { childList: true, subtree: false, attributes: true });
    for (const ev of ['resize', 'scroll', 'click', 'keyup', 'close', 'toggle', 'transitionend', 'animationend', 'animationcancel']) window.addEventListener(ev, soon, { capture: true, passive: true });
    document.addEventListener('visibilitychange', soon);
    return box;
  }

  // A page's own icon, drawn as TwinDesk's are: UI.icon() knows it by the page's id.
  const drawings = new Map();
  const plain = UI.icon;
  UI.icon = (name, ...a) => {
    const d = drawings.get(name);
    if (!d) return plain(name, ...a);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '6 6 52 52');
    svg.style.strokeWidth = '4.6';
    for (const [k, path] of Object.entries(d)) {
      const x = document.createElementNS(NS, 'path');
      x.setAttribute('d', path);
      if (k === 'fill') { x.style.fill = 'currentColor'; x.style.stroke = 'none'; }
      svg.append(x);
    }
    return svg;
  };

  for (const plugin of list) {
    for (const p of plugin.pages || []) {
      const id = `p-${plugin.id}-${p.id}`;
      if (typeof p.icon === 'object') { drawings.set(id, p.icon); p.icon = id; }
      FeatureArt.FREE.push(id); // there with nothing connected, and for every kind of device
      UI.TV_PAGES.push(id);
      UI.ALWAYS_PAGES.push(id);
      UI.tab({ id, plugin: plugin.id, title: p.title, desc: p.desc, icon: p.icon, color: p.color, order: 80,
        build(body, page) { body.append(p.html ? sheet(plugin, p) : place(plugin, 'page', p.id, '')); power(plugin, page); } });
    }
    for (const c of plugin.cards || []) {
      if (c.page === 'general') continue;
      for (const def of UI.tabs.filter((d) => !d.web && !d.plugin && (d.id === c.page || UI.baseOf(d) === c.page))) { // a page this app hasn't: nowhere
        const { build } = def;
        FeatureArt.skip(def.id); // or the card waits behind the page's introduction
        def.build = function (body, page) {
          const render = build.call(this, body, page);
          try {
            const box = place(plugin, 'card', c.id, c.title);
            const tabs = c.tab && body.querySelector('.tabbed, .sections');
            const tab = plugin.id === 'flick' && c.page === 'files' ? 'flick' : c.tab; // made when Flick was in Settings
            if (!(tabs && tabs.add && (tabs.add(tab, box) || tabs.add(c.tab, box)))) body.append(box);
            const own = plugin.id === 'flick' && body.querySelector('[data-flick]'); // the Flick plugin's animations: over TwinDesk's own Flick card
            if (own && own.parentNode === box.parentNode) own.before(box);
          } catch (e) { console.error(`plugin ${plugin.id}:`, e); }
          return render;
        };
      }
    }
  }
  UI.pluginGeneral = () => {
    const out = [];
    for (const plugin of list) {
      const mine = [...(plugin.general || []).map((g) => ['general', g]), ...(plugin.cards || []).filter((c) => c.page === 'general').map((c) => ['card', c])];
      for (const [kind, g] of mine) try { out.push(place(plugin, kind, g.id, g.title)); } catch (e) { console.error(`plugin ${plugin.id}:`, e); }
    }
    return out;
  };
})();
