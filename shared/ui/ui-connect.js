// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connecting any device, from one place (the Connection page of every app, both modes):
//   UI.connect.open(way)     the popup: on this network or through Tailscale (way 'tail'), then what it is: a computer, an
//     iPhone or iPad, an Android phone or TV, or a web browser. The phones' own popups (shared/ui/ui-iphone.js,
//     shared/ui/ui-android.js) go on from there, and their Back comes back here; Web opens TwinDesk Web.
//   UI.connect.button(cls)   the button that opens it; UI.connect.big() the big one under Nearby;
//     UI.connect.here(address, copy) the page's first row, with one.
//   UI.connect.nearby({…})   the page's lists of who is around: on the network, and over Bluetooth.
//   UI.connect.tailscale()   its Tailscale section: what is missing, step by step.
//   UI.connect.near(want, then)  Found nearby inside a popup.
// Nothing runs until the popup is opened, and everything stops when it closes.
'use strict';

(function () {
  const { el } = UI;
  const t = (s, v) => (window.I18n ? I18n.t(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? v[k] : m)));
  const list = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const isPhone = (d) => d.os === 'android' || d.os === 'ios';
  const isBle = (d) => !!d && (!!d.ble || String(d.address || '').startsWith('ble:'));
  // Where a device was found: its address, or Bluetooth (whose own address says nothing to anyone).
  const where = (d) => (isBle(d) ? t('Over Bluetooth') : (d && d.address) || '');
  const tail = (s) => (s && s.net && s.net.tailnet) || [];
  const tailOn = (s) => !(s && s.net && s.net.tailscale === false);

  // ---- each kind of device: its own coloured icon, as on Home's What each device can do (shared/ui/ui-home.js) ----
  const LOOK = { pc: ['laptop', 'display', '#64d2ff,#0a84ff'], ios: ['iphone', 'iphone', '#64d2ff,#0a84ff'], android: ['android', 'android', '#8df07a,#1fae5b'], web: ['globe', 'globe', '#6ff0c0,#1f8bff'] };
  function picture(kind) {
    const e = el('span', { class: 'cx-pic', attrs: { 'aria-hidden': 'true' } });
    const [line, sign, colors] = LOOK[kind];
    if (window.TwinFeatures) e.innerHTML = TwinFeatures.ICON(line, 36);
    if (UI.glassIcon) UI.glassIcon(e, `linear-gradient(${colors})`, sign);
    return e;
  }

  // ---- who is around ----
  function connectedIds(s) {
    const ids = list(s.peers).filter((p) => p && p.connected).map((p) => p.id);
    if (s.client) ids.push(s.client.id);
    if (s.peer && s.link && s.link.state === 'connected') ids.push(s.peer.id);
    return new Set(ids);
  }
  const pairedIds = (s) => new Set([...list(s.paired).map((p) => p.macId || p.id), ...list(s.guests).map((p) => p.id), ...list(s.guest && s.guest.hosts).map((p) => p.id)]);
  // Everything near that isn't connected: phones the way their own list has them, the rest from the page's.
  // Paired computers are left out: they're under Paired, with their own buttons.
  function around(s) {
    const on = connectedIds(s), paired = pairedIds(s), out = new Map();
    const phones = UI.api.connectPhone ? list(s.phone && s.phone.nearby).filter((d) => d && isPhone(d) && !d.connected) : [];
    for (const d of UI.foundOnce ? UI.foundOnce(phones, paired) : phones) out.set(d.id, { ...d, phone: true });
    for (const d of UI.foundOnce ? UI.foundOnce(s.found || [], paired) : s.found || []) {
      if (!d || !d.name || on.has(d.id) || out.has(d.id) || paired.has(d.id)) continue;
      if (isPhone(d) && [...out.values()].some((x) => x.name === d.name && x.os === d.os)) continue;
      out.set(d.id, d);
    }
    return [...out.values()].filter((d) => !on.has(d.id));
  }
  const pair = (d) => (d.phone ? UI.api.connectPhone(d.id) : UI.api.pair ? UI.api.pair(d.id) : UI.api.pairWith && UI.api.pairWith(d.id));

  // Found nearby in a popup: rows, as the page's. want(d): which ones; then(d): after one is clicked. none: [title, hint] when empty.
  function near(want, then, none = null) {
    const rows = el('div', { class: 'card' });
    const box = el('div', { class: 'im-near' }, [el('div', { class: 'card-title' }, [el('span', { text: t('Found nearby') })]), rows]);
    let key = '';
    return { el: box, paint(s) {
      const all = around(s).filter(want).slice(0, 6);
      const busy = s.phone && s.phone.connecting && s.phone.connecting.id;
      const k = JSON.stringify([all.map((d) => [d.id, d.name, d.os, d.address]), busy]);
      if (k === key) return;
      key = k;
      if (!none) box.hidden = !all.length;
      rows.replaceChildren(...(all.length ? all.map((d) => {
        const b = UI.button(busy === d.id ? t('Connecting…') : t('Connect'), () => { pair(d); if (then) then(d); }, 'small');
        b.disabled = busy === d.id;
        b.dataset.dev = d.id;
        const r = UI.row(d.name, where(d), [b], { literal: true });
        r.querySelector('.text').prepend(UI.osIcon(UI.osOf ? UI.osOf(d) : d.os));
        r.classList.add('with-ico');
        return r;
      }) : none ? [UI.row(none[0], none[1])] : []));
    } };
  }

  // ---- the popup ----
  let dialog = null;
  let way = 'lan'; // the last one used, for Back
  function open(at, first = '') {
    if (dialog || !UI.iphone) return;
    if (at) way = at === 'tail' ? 'tail' : 'lan';
    const { line, modes } = UI.iphone.parts;
    let step = first; // '' what it is, 'pc' a computer
    const title = el('h2');
    const verdict = el('p', { class: 'dr-verdict' });
    const body = el('div', { class: 'im-body' });
    const back = UI.button(t('Close'), () => (step ? go('') : close()));
    const dlg = el('dialog', { class: 'sf-dialog dr-dialog im-dialog cx-dialog' }, [el('div', { class: 'sf-sheet dr-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Connect device') } }, [
      el('div', { class: 'dr-head' }, [title, verdict]), body,
      el('div', { class: 'sf-foot' }, [back, el('span', { class: 'sf-grow' })]),
    ])]);
    const pick = modes((id) => { way = id; paint(); }, [
      { id: 'lan', icon: 'wifi', name: t('On this network'), sub: t('On this network') },
      { id: 'tail', icon: 'globe', name: t('Tailscale'), sub: t('Connect through Tailscale') },
    ], t('Connect device'));
    const top = el('div', { class: 'cx-way' }, [pick.el]);

    // What it is.
    const leave = (fn) => { close(); fn(); };
    const phone = (kind) => leave(() => UI[kind].connect('', false, false, { tail: way === 'tail', back: () => open() }));
    const tile = (kind, name, sub, fn) => {
      const b = el('button', { class: 'card im-tile cx-tile', attrs: { type: 'button' } }, [picture(kind), el('span', { class: 'cx-name', text: name }), el('span', { class: 'hint', text: sub })]);
      b.dataset.kind = kind;
      b.onclick = fn;
      return b;
    };
    const tiles = el('div', { class: 'cx-tiles' }, [
      tile('pc', t('Computer'), 'Windows, macOS, Linux', () => go('pc')),
      ...(UI.api.qrPair ? [tile('ios', t('iPhone or iPad'), 'iOS, iPadOS', () => phone('iphone')),
        ...(UI.android ? [tile('android', t('Android phone or TV'), 'Android, Android TV', () => phone('android'))] : [])] : []),
      ...(UI.webConnCard ? [tile('web', t('Web browser'), t('No app needed'), () => leave(() => UI.go('web')))] : []),
    ]);
    // A phone's way goes on in its own popup; a computer shows its code under this one: the page has its row.
    const taken = (d) => {
      if (!isPhone(d)) return leave(() => UI.goSection('connection', 'nearby'));
      return undefined;
    };
    const found = near(() => true, taken, [t('Looking for devices…'), t('Open TwinDesk on the other device.')]);

    // Through Tailscale: is it on here, and its address for the other one.
    const here = line('globe', t('This computer on Tailscale'));
    const there = line('devices', t('The other device'));
    there.set('off', t('Install Tailscale there too, and sign in to the same account.'));
    const get = UI.button(t('Get Tailscale'), () => UI.api.openLink('tailscale'), 'small primary');
    const copy = UI.button(t('Copy'), () => UI.api.copyText(tail(UI.state)[0] || ''), 'small');
    here.el.insertBefore(el('span', { class: 'cx-act' }, [get, copy]), here.el.lastChild);
    const net = el('div', { class: 'dr-list cx-tail' }, [here.el, there.el]);

    // A computer.
    const steps = el('ol', { class: 'im-ol' });
    const pcs = near((d) => !isPhone(d), taken, [t('Looking for computers…'), t('Open TwinDesk on the other computer.')]);
    const field = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Address') } });
    const dial = UI.button(t('Connect'), () => {
      const v = field.value.trim();
      if (!v) return field.focus();
      UI.api.connectAddress(v);
      return leave(() => UI.goSection('connection', 'nearby')); // its hint says how it goes
    }, 'small primary');
    field.onkeydown = (e) => { if (e.key === 'Enter') dial.click(); };
    const byAddress = UI.card('', [UI.row(t('Connect by address'), '', [el('span', { class: 'field-go' }, [field, dial])], { literal: true })]);
    const pcTop = el('div', { class: 'cx-pc-top' }, [picture('pc'), steps]);
    body.append(top, tiles, pcTop, net, found.el, pcs.el, byAddress);

    function say(h, v) { if (title.textContent !== h) title.textContent = h; if (verdict.textContent !== v) verdict.textContent = v; }
    function go(x) { step = x; paint(); (x ? back : tiles.firstChild).focus(); }
    function paint() {
      const s = UI.state || {};
      const far = way === 'tail';
      const mine = tail(s);
      pick.set(way);
      here.set(mine.length ? 'ok' : 'bad', mine.length ? mine.join(', ') : t('Not on Tailscale now'));
      get.hidden = mine.length > 0;
      copy.hidden = !mine.length;
      const label = step ? t('Back') : t('Close');
      if (back.textContent !== label) back.textContent = label;
      const pc = step === 'pc';
      tiles.hidden = pc;
      pcTop.hidden = byAddress.hidden = !pc;
      net.hidden = !far;
      found.el.hidden = pc || far;
      pcs.el.hidden = !pc || far;
      if (!pc) {
        if (!far) found.paint(s);
        say(t('Connect device'), far ? t('Reach it from anywhere, also on mobile data.') : t('What do you want to connect?'));
        return;
      }
      field.placeholder = far ? '100.64.0.2' : '192.168.1.20';
      if (steps.dataset.k !== way) {
        steps.dataset.k = way;
        steps.replaceChildren(...[
          t('Install TwinDesk on the other computer, from twindesk.org.'),
          far ? t('Open it there, with Tailscale on and the same account.') : t('Open it there, on the same network.'),
          far ? t('Type its Tailscale address here, and check that both show the same code.') : t('Click Connect here, and check that both show the same code.'),
        ].map((x) => el('li', { text: x })));
      }
      if (!far) pcs.paint(s);
      say(t('Connect a computer'), far ? t('Reach it from anywhere, also on mobile data.') : t('It connects by itself once it’s paired.'));
    }
    const timer = setInterval(paint, 400); // only while it's open
    function close() {
      clearInterval(timer);
      dialog = null;
      try { dlg.close(); } catch (_) { /* gone */ }
      dlg.remove();
    }
    dialog = { close };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) close(); });
    document.body.append(dlg);
    paint();
    dlg.showModal();
    (step ? back : tiles.firstChild).focus();
  }

  const button = (cls = 'small primary') => UI.button(t('Connect device'), () => open('lan'), cls);
  const big = () => el('div', { class: 'cx-big' }, [button('primary im-big')]);

  // The page's first row: this computer, the address the others reach it at, and Connect device.
  function here(address, copy) {
    const row = UI.row('{me}', '', [button('primary')]);
    row.classList.add('cx-here');
    row.prepend(picture('pc'));
    row.querySelector('.text').append(el('span', { class: 'cx-addr' }, [address, copy]));
    return row;
  }

  // ---- the page's lists: on the network, and over Bluetooth ----
  // top: rows kept above the network's list. ble: rows kept above Bluetooth's (the Mac's Find). fill(rows): a row
  // marked by mark(row, dev) as Bluetooth's goes there.
  function nearby({ top = [], ble = [], actions = [] } = {}) {
    const net = el('div'), air = el('div');
    const netCard = UI.card(t('Nearby devices'), [...top, net], { actions });
    const bleCard = UI.card(t('Over Bluetooth'), [...ble, air]);
    bleCard.hidden = !ble.length;
    return {
      cards: [netCard, bleCard],
      fill(rows, empty) {
        const b = rows.filter((r) => r.classList.contains('by-ble'));
        const w = rows.filter((r) => !b.includes(r));
        net.replaceChildren(...(w.length || !empty ? w : [empty]));
        air.replaceChildren(...b);
        bleCard.hidden = !ble.length && !b.length;
      },
    };
  }
  const mark = (row, dev) => { if (isBle(dev)) row.classList.add('by-ble'); return row; };

  // ---- the page's Tailscale section ----
  // other: what its last step does on another page (shared/ui/ui-webshare.js): {title, hint, button, open(), show(state)}.
  function tailscale(other = null) {
    if (!UI.iphone) return null;
    const { line } = UI.iphone.parts;
    const one = line('globe', t('This computer on Tailscale'));
    const two = line('devices', t('The other device'));
    const three = line(other ? 'system' : 'link', other ? other.title : t('Connect device'));
    const act = (l, ...b) => l.el.insertBefore(el('span', { class: 'cx-act' }, b), l.el.lastChild);
    const get = UI.button(t('Get Tailscale'), () => UI.api.openLink('tailscale'), 'small primary');
    const copy = UI.button(t('Copy'), () => UI.api.copyText(tail(UI.state)[0] || ''), 'small');
    const go = UI.button(other ? other.button : t('Connect device'), other ? other.open : () => open('tail'), 'small');
    act(one, get, copy);
    act(three, go);
    two.set('off', t('Install Tailscale there too, and sign in to the same account.'));
    three.set('off', other ? other.hint : t('A phone scans the QR code. For a computer, type its Tailscale address.'));
    const sw = UI.switch((v) => UI.api.setNet({ tailscale: v }), { label: t('Connect through Tailscale') });
    const row = UI.row(t('Connect through Tailscale'), '', [sw]);
    const steps = UI.card(t('How to set it up'), [el('div', { class: 'dr-list cx-steps' }, [one.el, two.el, three.el])], { cls: 'keep-on' });
    return {
      cards: [UI.card('', [row], { cls: 'keep-on' }), steps],
      update(s) {
        const mine = tail(s), on = tailOn(s);
        sw.set(on);
        row.setHint(on ? t('When the other device isn’t on this network, TwinDesk tries its Tailscale address') : t('Off: only this network, Bluetooth and the cable'));
        one.set(mine.length ? 'ok' : 'warn', mine.length ? mine.join(', ') : t('Install Tailscale and sign in. It’s free for personal use.'));
        get.hidden = mine.length > 0;
        copy.hidden = !mine.length;
        go.disabled = !mine.length || !on;
        if (other) three.el.hidden = !other.show(s);
      },
    };
  }

  UI.connect = { open, button, big, here, near, nearby, mark, where, isBle, tailscale };
})();
