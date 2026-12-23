// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The controls of a plugin's row (shared/plugin-model.js row()), for the main window (ui-plugins.js) and the Plugins
// window (plugins-window.js) alike. Everything a plugin says is only ever text.
//   PluginRows.controls(row, k) → [elements];  PluginRows.icon(row) → an image, or null
//   k: {t, button(label, fn, {primary, danger}), toggle(label, on, fn, disabled), run(op, args, confirm)}
//   PluginRows.busy(box)   something in it is being written, dragged or recorded: not the moment to draw it again
'use strict';

(function () {
  const el = (tag, props = {}, kids = []) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

  // What row.keys records: Electron's words (Control+Shift+K), or with any: true one key's code (KeyW, ShiftLeft, Mouse2).
  const NAMES = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backquote: '`' };
  function shortcut(e) {
    const c = e.code;
    const key = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : /^F\d{1,2}$/.test(c) || ['Space', 'Tab', 'Backspace', 'Delete', 'Enter', 'Home', 'End', 'PageUp', 'PageDown', 'Insert'].includes(c) ? c : NAMES[c] || '';
    if (!key || !(e.ctrlKey || e.altKey || e.metaKey || /^F\d/.test(key))) return '';
    return [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && (/^Mac/.test(navigator.platform) ? 'Command' : 'Super'), key].filter(Boolean).join('+');
  }
  function recorder(x, label, k) {
    let on = false;
    const b = k.button('', () => (on ? stop() : start()), {});
    const show = () => { b.textContent = on ? k.t('Press keys…') : x.value || k.t('None'); b.classList.toggle('recording', on); };
    const done = (v) => { stop(); k.run(x.op, { ...x.args, value: v }); };
    const key = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) return stop();
      if (e.repeat) return undefined;
      const v = x.any ? e.code : shortcut(e);
      return v ? done(v) : undefined;
    };
    const mouse = (e) => { if (x.any && e.button) { e.preventDefault(); done(`Mouse${e.button}`); } }; // the main button is the recorder's own
    function start() { on = true; b.dataset.busy = '1'; window.addEventListener('keydown', key, true); window.addEventListener('mousedown', mouse, true); show(); }
    function stop() { on = false; delete b.dataset.busy; window.removeEventListener('keydown', key, true); window.removeEventListener('mousedown', mouse, true); show(); }
    b.addEventListener('blur', () => on && stop());
    b.setAttribute('aria-label', label);
    show();
    const clear = x.value ? k.button(k.t('Clear'), () => k.run(x.op, { ...x.args, value: '' }), {}) : null;
    return [b, clear];
  }

  // Colours as round swatches in a row; the last one takes any colour (the system's own picker, told once when it closes).
  function swatches(x, label, any, put) {
    const dot = (tag, on, cls, props, kids) => { const b = el(tag, { className: `swatch${cls}${on ? ' on' : ''}`, ...props }, kids); b.style.setProperty('--sw', props.color || 'var(--accent)'); if (props.colors) b.style.backgroundImage = `conic-gradient(${props.colors.map((c, i, l) => `${c} ${(i / l.length) * 100}% ${((i + 1) / l.length) * 100}%`).join()})`; return b; };
    const own = !x.options.some((o) => o.value === x.value) && x.value;
    const i = el('input', { type: 'color', value: own || '#0a84ff', ariaLabel: `${label}: ${any}` });
    i.onchange = () => put(i.value);
    return el('div', { className: 'swatches', role: 'radiogroup', ariaLabel: label }, [
      ...x.options.map((o) => dot('button', o.value === x.value, o.colors ? ' multi' : o.color ? '' : ' sys', { colors: o.colors, type: 'button', role: 'radio', ariaChecked: String(o.value === x.value), title: o.label, ariaLabel: o.label, color: o.color, onclick: () => put(o.value) })),
      dot('label', !!own, own ? ' any' : ' any none', { title: any, color: own }, [i]),
    ]);
  }

  function controls(r, k) {
    const out = [];
    const put = (x, value) => k.run(x.op, { ...x.args, value });
    const press = (b) => k.run(b.op, b.args, b.confirm);
    if (r.value) out.push(el('span', { className: `plugin-value value ${r.value.kind}`, textContent: r.value.text }));
    if (r.select) {
      const s = el('select', { ariaLabel: r.label }, r.select.options.map((o, i) => el('option', { value: String(i), textContent: o.label })));
      s.value = String(r.select.options.findIndex((o) => o.value === r.select.value));
      s.onchange = () => put(r.select, r.select.options[Number(s.value)].value);
      out.push(s);
    }
    if (r.pick) { // pictures, under the row's name (.row:has(.picks))
      out.push(el('div', { className: 'picks', role: 'radiogroup', ariaLabel: r.label }, r.pick.options.map((o) => {
        const on = o.value === r.pick.value;
        const b = el('button', { type: 'button', className: on ? 'pick on' : 'pick', role: 'radio', ariaChecked: String(on) }, [el('img', { src: o.image, alt: '' }), el('span', { textContent: o.label })]);
        b.onclick = () => put(r.pick, o.value);
        return b;
      })));
    }
    if (r.slider) {
      const x = r.slider;
      const i = el('input', { type: 'range', min: x.min, max: x.max, step: x.step, ariaLabel: r.label });
      i.value = x.value;
      const n = el('output', { textContent: i.value });
      i.onpointerdown = () => { i.dataset.busy = '1'; };
      i.onpointerup = i.onpointercancel = () => { delete i.dataset.busy; };
      i.oninput = () => { n.textContent = i.value; };
      i.onchange = () => { delete i.dataset.busy; put(x, Number(i.value)); };
      out.push(el('span', { className: 'slider' }, [i, n]));
    }
    if (r.input) {
      const x = r.input;
      const i = el('input', { type: x.password ? 'password' : 'text', value: x.value, placeholder: x.placeholder, maxLength: x.max, spellcheck: false, autocomplete: 'off', ariaLabel: r.label });
      i.className = 'plugin-input';
      i.oninput = () => { i.dataset.busy = '1'; };
      i.onchange = () => { delete i.dataset.busy; put(x, i.value); };
      i.onblur = () => { delete i.dataset.busy; };
      i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); };
      out.push(i);
    }
    if (r.color) out.push(swatches(r.color, r.label, k.t('Any colour'), (v) => put(r.color, v)));
    if (r.keys) out.push(...recorder(r.keys, r.label, k).filter(Boolean));
    for (const b of [r.button, ...(r.buttons || [])].filter(Boolean)) out.push(k.button(b.label, () => press(b), b));
    if (r.menu) { // a list that opens, and goes back to its name
      const s = el('select', { className: 'plugin-menu', ariaLabel: `${k.t('More')} ${r.label}` }, [el('option', { value: '', textContent: k.t('More') }), ...r.menu.map((b, i) => el('option', { value: String(i), textContent: b.label }))]);
      s.onchange = () => { const b = r.menu[Number(s.value)]; s.value = ''; if (b) press(b); };
      out.push(s);
    }
    if (r.switch) out.push(k.toggle(r.label, r.switch.value, (v) => put(r.switch, v), !!r.switch.disabled));
    return out;
  }

  window.PluginRows = {
    controls, swatches,
    icon: (r) => (r.icon ? el('img', { className: 'plugin-icon', src: r.icon, alt: '' }) : null),
    busy: (box) => {
      const f = document.activeElement;
      if ([...box.querySelectorAll('[data-busy]')].some((x) => x === f || x.type === 'range')) return true;
      return !!f && box.contains(f) && f.matches('select, input:not([type="checkbox"]):not([type="range"])');
    },
  };
})();
