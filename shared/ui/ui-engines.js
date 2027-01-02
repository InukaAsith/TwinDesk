// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Settings › General › Advanced › Engines in use (Mac, PC and Linux), while connected: the link, how
// input travels (tdv2 native or JS, tdv1), how files go (fx2, fx, file.chunk) and why a fallback,
// the files engine, and the screen's codec and encoder. state.engines from shared/engines.js.
// UI.enginesRows() → {rows, update(state)}.
// UI.portRows() → the same: Advanced's TCP port, UDP port and Everything through one port (shared/ports.js,
// shared/oneport.js). Read at the start: a change shows Restart, for as long as this run uses other ones.
'use strict';

UI.enginesRows = () => {
  const t = (...args) => (typeof I18n === 'undefined' ? args[0] : I18n.t(...args));
  const value = () => UI.el('span', { class: 'value', attrs: { 'data-literal': '' } });
  const make = (label) => {
    const v = value();
    const row = UI.row(label, '', []);
    row.querySelector('.controls').append(v);
    row.hidden = true;
    return { row, v };
  };
  const head = make(t('Engines in use'));
  head.row.setHint(t('What this session uses now, and the way back when a faster one can’t be'));
  const link = make(t('Connection'));
  const input = make(t('Input'));
  const files = make(t('Files'));
  const engine = make(t('Files engine'));
  const screen = make(t('Screen'));
  const all = [head, link, input, files, engine, screen];

  const LINK = { ble: () => t('Bluetooth'), direct: () => t('Wi-Fi Direct'), hotspot: () => t('Hotspot') };
  const WHY_INPUT = { setting: () => t('TCP chosen above'), bluetooth: () => t('through Bluetooth'), peer: () => t('the other app can’t') };
  const WHY_FILES = {
    peer: () => t('the other app can’t'), bluetooth: () => t('through Bluetooth'), failed: () => t('the faster way failed this session'),
    off: () => t('off on this computer'), engine: () => t('the files engine isn’t up'),
  };
  const WAY = { fx2: 'fx2', fx: 'fx', chunk: 'file.chunk' };
  const ENGINE = {
    running: () => t('Running'), 'in-process': () => t('Running'), starting: () => t('Starting…'),
    stopped: () => t('Stopped until needed'), failed: () => t('Stopped (files go the fx way)'), off: () => t('Off'),
  };

  return {
    rows: all.map((x) => x.row),
    update(s) {
      const e = s && s.engines;
      for (const x of all) x.row.hidden = !e;
      if (!e) return;
      const l = e.link || {};
      const kind = LINK[l.kind] ? LINK[l.kind]() : l.lan || t('Network');
      link.v.textContent = l.address ? `${kind}, ${l.address}` : kind;

      const i = e.input || {};
      if (i.proto === 'tdv2') {
        input.v.textContent = `${i.native ? 'TdFast (tdv2, UDP)' : 'tdv2 (UDP, JS)'}${i.up && i.rttMs != null ? `, ${i.rttMs} ms` : ''}`;
        input.row.setHint(i.up ? '' : t('Waiting for the lane: input goes by TCP meanwhile'));
      } else {
        input.v.textContent = 'tdv1 (TCP)';
        input.row.setHint(WHY_INPUT[i.why] ? WHY_INPUT[i.why]() : '');
      }

      const f = e.files || {};
      files.v.textContent = `${WAY[f.next] || f.next}${f.plain ? ` (${t('unencrypted')})` : ''}`;
      const why = (WHY_FILES[f.why] ? WHY_FILES[f.why]() : '') + (f.detail ? ` (${f.detail})` : ''); // the error that made it fall back (#143)
      const last = f.last ? t('Last file: {way}, {dir}', { way: WAY[f.last.way] || f.last.way, dir: f.last.dir === 'recv' ? t('received') : t('sent') }) : '';
      files.row.setHint([why, last].filter(Boolean).join(', '));

      engine.v.textContent = `${ENGINE[e.engine] ? ENGINE[e.engine]() : String(e.engine || '')}${e.engine === 'running' ? ' (C++)' : ''}`;
      engine.row.setHint(e.engineWhy ? t('In TwinDesk itself: {why}', { why: e.engineWhy }) : '');
      screen.row.hidden = !e.screen;
      if (e.screen) screen.v.textContent = [e.screen.encoder, e.screen.codec].filter(Boolean).join(', ');
    },
  };
};

UI.portRows = () => {
  const { el } = UI;
  const t = (...args) => (typeof I18n === 'undefined' ? args[0] : I18n.t(...args));
  const STANDARD = { tcp: 47800, udp: 47801 };
  // TwinDesk's own for other things, and those Chromium never connects to (shared/ports.js)
  const TAKEN = { tcp: [47801, 47802, 47803, 47806, 47807, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080], udp: [5353] };
  const restart = () => { const b = UI.button(t('Restart'), () => UI.api.relaunch(), 'small primary'); b.hidden = true; return b; };
  const port = (kind, key, label, hint) => {
    const input = el('input', { type: 'text', class: 'port-in', placeholder: String(STANDARD[kind]), maxLength: 5, inputMode: 'numeric', autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': label } });
    const again = restart();
    const row = UI.row(label, hint, [input, again]);
    let saved = '';
    input.onchange = () => {
      const text = input.value.trim(), n = Number(text);
      const std = !text || n === STANDARD[kind];
      if (!std && (!/^\d+$/.test(text) || n > 65535 || (n < 1024 && ![53, 80, 443].includes(n)))) row.setHint(t('Use 80, 443 or a number from 1024 to 65535'));
      else if (TAKEN[kind].includes(n)) row.setHint(t('Port {port} can’t be used here. Use another one', { port: n }));
      else { row.setHint(hint); UI.api.setApp({ [key]: std ? 0 : n }); return; }
      input.value = saved;
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    return { row, update(s) {
      const v = (s.app && s.app[key]) || 0;
      saved = v ? String(v) : '';
      if (document.activeElement !== input) input.value = saved;
      again.hidden = !s.ports || s.ports[kind] === (v || STANDARD[kind]);
    } };
  };
  const tcp = port('tcp', 'tcpPort', t('TCP port'), t('Where other devices connect to this computer. Empty: {port}. Needs a restart', { port: STANDARD.tcp }));
  const udp = port('udp', 'udpPort', t('UDP port'), t('For finding devices, beside the standard one. Empty: {port}. Needs a restart', { port: STANDARD.udp }));
  const again = restart();
  const sw = UI.switch((v) => UI.api.setApp({ onePort: v }), { label: t('Everything through one port') });
  const one = UI.row(t('Everything through one port'), t('Screens, sound, files, mouse and keyboard all use the TCP port, for networks that open only one. Turn it on on the computer the others connect to. A little slower. Needs a restart'), [sw, again]);
  return {
    rows: [tcp.row, udp.row, one],
    update(s) {
      if (!s.app) return;
      tcp.update(s);
      udp.update(s);
      sw.set(s.app.onePort === true);
      again.hidden = !s.ports || s.ports.one === (s.app.onePort === true);
    },
  };
};
