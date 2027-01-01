// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Connection page (was Overview): this PC's address and Connect by address, pairing a phone with a
// QR code, the computers and phones found nearby, the link itself (connect, take over, Wi-Fi
// Direct, a phone's hotspot), the phone's wireless debugging and what is paired. The start page
// until something is connected; then Overview (shared/ui-device-*.js) shows the device.
'use strict';

UI.tab({
  id: 'connection',
  order: 90,
  title: window.I18n.t('Connection'),
  heading: window.I18n.t('Connection'),
  icon: 'link',
  desc: '',
  color: 'linear-gradient(#5ac8fa, #007aff)',
  badge: (s) => (s.link.state === 'identity_changed' || (s.discovery && !s.discovery.on) || s.found.some((d) => d.invited) ? 'warn' : ''),
  build(body) {
    const { el, api } = UI;
    const t = (text, vars) => window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);
    const WHERE = { driving: t('You’re using {there}'), driven: t('{There} is using {me}') };

    const linkLine = el('div', { class: 'hero-link' }, [el('span', { class: 'hero-pulse' })]);
    const linkText = el('div', { class: 'hero-link-text' });
    const pcName = el('div', { class: 'hero-name', attrs: { 'data-literal': '' } });
    const macName = el('div', { class: 'hero-name', attrs: { 'data-literal': '' } });
    const status = el('div', { class: 'hero-status', attrs: { 'data-literal': '' } });
    // The session: Disconnect it; Connect again after one (or Take over while another device has it).
    const discBtn = UI.button(t('Disconnect'), () => api.disconnect(), 'small');
    const againBtn = UI.button(t('Connect'), () => api.connectAgain(), 'small primary');
    const sessionBtns = el('div', { class: 'hero-actions' }, [againBtn, discBtn]);
    const netCancel = UI.button(t('Cancel'), () => api.netCancel(), 'small');
    const bandNote = UI.note('info', ''); // a phone on this computer's Wi-Fi Direct: its own hotspot is faster (#143)
    bandNote.hidden = true;
    netCancel.hidden = true;
    const netLocation = UI.button(t('Location settings'), () => api.netLocation(), 'small'); // joining needed Windows' Location
    netLocation.hidden = true;
    // A session on Bluetooth: onto a direct Wi-Fi link on request, until Back to Bluetooth.
    let wifiOn = false;
    const wifiBtn = UI.button(t('Connect with Wi-Fi Direct'), () => api.netWifi(!wifiOn), 'small');
    wifiBtn.hidden = true;
    // A phone: its hotspot instead. It switches it on; its name and password here once (saved for it).
    const hotspotBtn = UI.button(t('Connect with hotspot'), () => api.netWifi('hotspot'), 'small');
    hotspotBtn.hidden = true;
    const hsSsid = el('input', { type: 'text', placeholder: t('Hotspot name'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Hotspot name') } });
    const hsPass = el('input', { type: 'password', placeholder: t('Password'), autocomplete: 'off', attrs: { 'aria-label': t('Hotspot password') } });
    const hsJoin = UI.button(t('Join'), () => api.netJoinHotspot({ ssid: hsSsid.value, pass: hsPass.value }), 'small primary');
    hsSsid.onkeydown = hsPass.onkeydown = (e) => { if (e.key === 'Enter') hsJoin.click(); };
    const hsForm = el('div', { class: 'hero-actions' }, [hsSsid, hsPass, hsJoin]);
    hsForm.hidden = true;
    let hsShown = false;
    const peerDev = el('div', { class: 'device mac' });
    const how = UI.iphone ? UI.iphone.slider() : null; // an iPhone: Hybrid | TwinDesk | ANCS
    const ancsCard = UI.iphone ? UI.iphone.ancsCard() : null; // the iPhone linked over Bluetooth: Connect full, Disconnect, Unlink
    const androidConn = UI.android ? UI.android.card() : null; // an Android phone: the same popup for it (shared/ui-android.js)
    // iPhone or iPad: the popup that checks this computer, pairs and says what works (shared/ui-iphone.js).
    const iphoneConn = UI.iphone && api.qrPair ? UI.card(t('iPhone or iPad'), [UI.row(t('Connect an iPhone or iPad'),
      t('The TwinDesk app with a QR code, its notifications over Bluetooth, or both.'),
      [UI.button(t('Connect'), () => UI.iphone.connect(), 'small primary')])]) : null;
    const hero = el('div', { class: 'card hero' }, [
      el('div', { class: 'hero-devices' }, [
        el('div', { class: 'hero-device' }, [el('div', { class: 'device pc' }), pcName]),
        el('div', { class: 'hero-mid' }, [linkLine, linkText]),
        el('div', { class: 'hero-device' }, [peerDev, macName]),
      ]),
      status,
      sessionBtns,
      how && how.el,
      hsForm,
      netCancel,
      bandNote,
      netLocation,
      el('div', { class: 'hero-actions' }, [wifiBtn, hotspotBtn]),
    ]);

    // ---- this PC + connect by address (always visible) ----
    const addrVal = el('span', { class: 'value addr', attrs: { 'data-literal': '' } });
    const copyBtn = UI.button(t('Copy'), () => UI.state && api.copyText(UI.state.addresses[0] || ''), 'small');
    const addrRow = UI.row('{me}', '', [addrVal, copyBtn]);
    const ipInput = el('input', { type: 'text', placeholder: '192.168.1.20', autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': t('Address') } });
    let asking = '';
    const ipBtn = UI.button(t('Connect'), async () => {
      const v = ipInput.value.trim();
      if (!v || asking) return;
      asking = v;
      render();
      try { await api.connectAddress(v); } finally { asking = ''; render(); }
    }, 'small primary');
    ipInput.onkeydown = (e) => { if (e.key === 'Enter') ipBtn.click(); };
    const ipRow = UI.row(t('Connect by address'), '', [el('span', { class: 'field-go' }, [ipInput, ipBtn])], { literal: true });

    // ---- found nearby (always visible) ----
    const discRow = UI.row(t('Can’t look for computers on this network.'), '', [UI.button(t('Fix firewall'), () => api.fixFirewall(), 'small')], { literal: true });
    const foundList = el('div');
    // General's two Bluetooth switches, here too: who can turn up through Bluetooth.
    const bleSw = UI.switch((v) => api.setNet({ ble: v }), { label: t('Bluetooth with phones') });
    const blePcSw = UI.switch((v) => api.setNet({ blePc: v }), { label: t('Bluetooth with computers') });
    const bleRows = [UI.row(t('Bluetooth with phones'), '', [bleSw]), UI.row(t('Bluetooth with computers'), '', [blePcSw])];
    // A phone that opens TwinDesk takes the session by itself; on, whoever is connected stays (hostpair.js, pairing.js keep).
    const keepSw = UI.switch((v) => api.setNet({ keepDevice: v }), { label: t('Keep the connected device') });
    const keepRow = UI.row(t('Keep the connected device'), t('A phone or tablet that opens TwinDesk doesn’t take over from the device in use. Connect it from here, or disconnect first.'), [keepSw]);
    const refresh = UI.button(t('Refresh'), () => { // the list empties and fills again with whoever answers
      api.refreshFound();
      refresh.disabled = true;
      refresh.textContent = t('Looking…');
      setTimeout(() => { refresh.disabled = false; refresh.textContent = t('Refresh'); }, 1500);
    }, 'small grow');

    // ---- a connected phone's wireless debugging (shared/ui-adb.js) and pairing by QR code (shared/ui-qrpair.js) ----
    const adb = UI.adbCard();
    const tether = UI.tetherCard ? UI.tetherCard() : null; // Internet over USB (shared/ui-adb.js)
    const phoneNet = UI.phoneNetCard ? UI.phoneNetCard() : null; // the phone's internet here (shared/ui-adb.js)
    const qrPair = UI.qrPairCard ? UI.qrPairCard() : null;

    const pairedList = el('div');
    const webCard = UI.webConnCard ? UI.webConnCard() : null; // TwinDesk Web's paired devices (shared/ui-web.js)
    const airplay = UI.airplayPlaying ? UI.airplayPlaying() : null; // music an iPhone plays here (AirPlay)
    // A paired phone that dropped and may come back by itself (shared/reclaim.js): Disconnect stops it.
    const returnRow = UI.row('', t('Reconnecting…'), [UI.button(t('Disconnect'), () => api.disconnectPhone(), 'small')], { literal: true });
    const returnCard = UI.card('', [returnRow]);
    const doctor = UI.connectionDoctor ? UI.connectionDoctor('windows') : null;

    // Biometric unlock of the partner from this computer (shared/ui-meshmgr.js, shared/unlock-client.js).
    const unlockPeers = window.UnlockPeers ? UnlockPeers.create({ on: (v) => api.unlocker('on', v), unlock: (id) => api.unlocker('unlock', id) }) : null;
    const unlockCard = unlockPeers ? UI.card(I18n.t('Biometric unlock'), [unlockPeers.el]) : null;
    // Three groups, as General's list: Nearby (this computer's addresses, who's around, pairing), Paired (and TwinDesk Web), Settings.
    body.append(UI.groupedSections([
      { id: 'nearby', title: t('Nearby'), cards: [
          UI.card('', [addrRow, ipRow]),
          UI.card(t('Found nearby'), [discRow, foundList], { actions: [refresh] }),
          ...(qrPair ? [qrPair.el] : []),
          ...(ancsCard ? [ancsCard.el] : []),
          ...(androidConn ? [androidConn] : []),
          ...(iphoneConn ? [iphoneConn] : []),
          hero,
          returnCard,
      ] },
      { id: 'paired', title: t('Paired'), cards: [
          UI.card(t('Paired'), [pairedList]),
          ...(webCard ? [webCard.el] : []),
      ] },
      // An Android phone's wireless debugging, a page of its own (shared/ui-adb.js; hidden, and its link with it,
      // without a connected phone).
      { id: 'adb', title: t('Wireless debugging'), cards: [adb.el] },
      { id: 'settings', title: t('Settings'), cards: [
          UI.card('', [keepRow]),
          UI.card(t('Bluetooth'), bleRows),
          ...(airplay ? [airplay.el] : []),
          ...(unlockCard ? [unlockCard] : []),
          ...(doctor ? [doctor.el] : []),
          ...(tether ? [tether.el] : []),
          ...(phoneNet ? [phoneNet.el] : []),
      ] },
    ]));

    let last = null;
    let foundKey = '';
    let pairedKey = '';
    const render = () => last && update(last);

    // Each found row shows its own progress, set on the click itself and then followed from the link
    // (s.pairing, the session): Connecting… → Check the code → Waiting for Allow → Paired ✓, or the
    // reason and Retry. pending: dev id -> {kind: 'pair' | 'take', since}; done: dev id -> when it connected.
    const LIMIT_MS = 8000; // shared/pairlimit.js: connecting; Take over has no link state to time it
    const pending = {};
    const done = {};
    const redraw = () => { foundKey = ''; render(); };
    const go = (dev, kind, fn) => {
      pending[dev.id] = { kind, since: Date.now() };
      delete done[dev.id];
      redraw(); // this row changes now, before the request goes out
      fn();
      setTimeout(redraw, LIMIT_MS + 50);
    };
    const named = (text, dev) => String(text || '').replace(/\{name\}|\{Name\}/g, () => dev.name);
    // The paired computer's Network: Automatic, or one of the networks it is on (and the chosen one even
    // when it isn't seen now). {select, missed, now}.
    const routeOf = (s) => {
      const p = s.paired;
      const seen = s.found.find((dev) => dev.id === p.macId);
      const list = (seen && seen.routes) || [];
      const options = [{ value: '', label: t('Network: automatic') }, ...list.map((x) => ({ value: x.address, label: x.via ? x.via + ', ' + x.address : x.address }))];
      if (p.route && !list.some((x) => x.address === p.route)) options.push({ value: p.route, label: t('{address} (not seen now)', { address: p.route }) });
      if (options.length < 2) return { select: null, missed: p.routeMissed, now: p.now };
      const sel = UI.select(options, (v) => api.setRoute(v));
      sel.set(p.route || '');
      sel.el.classList.add('route-pick');
      sel.el.setAttribute('aria-label', t('Network to {name}', { name: p.macName }));
      return { select: sel.el, missed: p.routeMissed, now: p.now };
    };
    // {busy, text} | {code} | {wait} | {fail, text} | {ok, text} | null
    function rowState(s, dev, online) {
      const p = s.pairing && s.pairing.role !== 'host' && (s.pairing.id ? s.pairing.id === dev.id : s.pairing.address === dev.address) ? s.pairing : null;
      const mine = pending[dev.id];
      if (online) {
        if (mine) {
          delete pending[dev.id];
          done[dev.id] = { at: Date.now(), kind: mine.kind };
          setTimeout(redraw, 1550);
        }
        const d = done[dev.id];
        return d && Date.now() - d.at < 1500 ? { ok: true, text: d.kind === 'pair' ? t('Paired ✓') : t('Connected') } : null;
      }
      if (p) {
        if (mine) mine.seen = true;
        if (p.phase === 'failed') {
          const error = named(t(p.error || ''), dev);
          return { fail: true, text: s.firewall && s.firewall.ok === false ? t('{error} {hint}', { error, hint: t('The firewall blocks TwinDesk here: Fix firewall above.') }) : error };
        }
        if (p.phase === 'code') return { code: p.code };
        if (p.phase === 'waiting') return { wait: true, text: t('Waiting for {name} to allow…', { name: dev.name }) };
        return { busy: true, text: t('Connecting…') };
      }
      if (!mine) return null;
      if (mine.seen) { // its pairing ended without connecting (Cancel)
        delete pending[dev.id];
        return null;
      }
      if (Date.now() - mine.since > LIMIT_MS) {
        return { fail: true, text: t('Can’t reach {name} at {address}. Is TwinDesk open there, on the same Wi-Fi?', { name: dev.name, address: dev.address }) };
      }
      return { busy: true, text: mine.kind === 'take' ? t('Taking over…') : t('Connecting…') };
    }
    const update = (s) => {
      if (doctor) doctor.update(s);
      if (unlockPeers) { unlockPeers.render(s.unlocker); unlockCard.hidden = !s.unlocker || !(s.unlocker.can || s.unlocker.on); }
      const returning = s.phone && s.phone.returning;
      returnCard.hidden = !returning;
      if (returning) returnRow.label.textContent = returning.name;
      if (webCard) webCard.render(s);
      if (airplay) airplay.update(s);
      last = s;
      bleSw.set(!s.net || s.net.ble !== false);
      blePcSw.set(!!s.net && s.net.blePc === true);
      keepSw.set(!!s.net && s.net.keepDevice === true);
      const l = s.link;
      const connected = l.state === 'connected';
      pcName.textContent = s.device.name;
      const p = UI.peer(s);
      macName.textContent = s.peer ? s.peer.name : t('The other computer');
      peerDev.className = 'device ' + UI.osClass(p.ico || p.os);
      if (UI.phoneWall && p.phone) peerDev.style.setProperty('--phone-wall', UI.phoneWall);
      else peerDev.style.removeProperty('--phone-wall');
      linkLine.className = 'hero-link' + (connected ? ' up' : '');
      const ble = s.net && s.net.transport === 'ble';
      linkText.textContent = connected ? (l.rtt != null ? l.rtt + ' ms, ' : '') + UI.via(s)
        : s.pairing ? t('Pairing…') : s.paired ? t('Connecting…') : t('Not connected');
      const bad = l.state === 'identity_changed';
      status.textContent = bad ? t('This {kind} looks different now. Forget it and pair again.', { kind: t(p.kind) })
        : connected ? UI.fill(t(s.kvmState.message || '') || WHERE[s.input] || t('Connected'))
          : s.peer ? t('Open TwinDesk on {name}.', { name: s.peer.name })
            : t('Pick a computer below, or connect by address.');
      status.classList.toggle('bad', bad);
      // Disconnected here or by the other side, taken over, or in use by another device.
      const stopped = l.state === 'stopped';
      const busyBy = !connected && !stopped && l.busy;
      if (s.paired && !connected && (stopped || busyBy)) {
        status.textContent = stopped ? t(l.message || 'Disconnected').replace(/\{Name\}/g, () => s.paired.macName) + '.' : t(busyBy) + '.';
      }
      discBtn.hidden = !connected;
      againBtn.hidden = connected || !s.paired || !(stopped || busyBy);
      againBtn.textContent = busyBy || (stopped && l.message) ? t('Take over') : t('Connect');
      sessionBtns.hidden = discBtn.hidden && againBtn.hidden;
      if (how) how.update(s);
      if (ancsCard) ancsCard.update(s);
      if (iphoneConn) iphoneConn.hidden = !!(UI.isIphone && UI.isIphone(s) && UI.anyConnected(s));
      // Moving the session to Wi-Fi (files, screens through Bluetooth: netlink.js)
      const n = s.net || {};
      const moving = { hotspot: t('Switch on {name}’s hotspot, then type its name and password here.', { name: p.name }), asking: t('Asking {name} for Wi-Fi…', { name: p.name }), hosting: t('Starting Wi-Fi Direct for {name}…', { name: p.name }), joining: t('Joining {ssid}…', { ssid: n.ssid || 'Wi-Fi' }), joined: t('On Wi-Fi with {name}', { name: p.name }) }[n.state];
      if (connected && !bad && (moving || n.state === 'failed')) {
        status.textContent = n.state === 'failed' ? t(n.error || 'Wi-Fi didn’t come up') : moving;
        status.classList.toggle('bad', n.state === 'failed');
      }
      netCancel.hidden = !(connected && ['asking', 'hosting', 'joining', 'hotspot'].includes(n.state));
      hsForm.hidden = !(connected && n.state === 'hotspot');
      if (!hsForm.hidden && !hsShown) { // filled in once, not while typing
        hsSsid.value = n.hotspotSsid || '';
        hsPass.value = '';
        hsPass.placeholder = n.hotspotSaved ? t('Password (saved)') : t('Password');
        setTimeout(() => (n.hotspotSsid ? hsPass : hsSsid).focus(), 0);
      }
      hsShown = !hsForm.hidden;
      netLocation.hidden = !(connected && n.state === 'failed' && n.location);
      wifiOn = (n.why || []).includes('user') || !!n.linked; // made for the screen or files too
      wifiBtn.textContent = wifiOn ? t('Back to Bluetooth') : t('Connect with Wi-Fi Direct');
      wifiBtn.hidden = !connected || !netCancel.hidden || !(wifiOn || ble);
      hotspotBtn.hidden = !connected || !netCancel.hidden || wifiOn || !ble || !UI.isPhone(s);
      bandNote.set(connected && n.state === 'hosting' && n.onGroup && UI.isPhone(s) ? t('Files are often several times faster through the phone’s own 5 GHz hotspot than through this computer’s Wi-Fi Direct, which often runs on a narrower channel. Back to Bluetooth, then Connect with hotspot.') : '');


      adb.update(s);


      if (tether) tether.update(s);


      if (phoneNet) phoneNet.update(s);
      if (qrPair) qrPair.update(s);

      // this PC
      addrVal.textContent = s.addresses.length ? s.addresses[0] : t('No network'); // The one the other computer can reach
      copyBtn.hidden = !s.addresses.length;
      const busy = !!s.pairing && s.pairing.phase !== 'failed';
      ipBtn.disabled = busy || !!asking;
      const failed = s.pairing && s.pairing.phase === 'failed';
      ipRow.setHint(asking ? t('Looking for TwinDesk at {address}…', { address: asking }) : failed ? UI.fill(t(s.pairing.error || '')) : '');
      ipRow.hint.classList.toggle('bad', !asking && !!failed);

      // found nearby
      const d = s.discovery || { on: true, error: '' };
      const fwBad = s.firewall && s.firewall.ok === false && !s.firewall.checking;
      const blocked = !d.on || fwBad;
      discRow.hidden = !blocked;
      discRow.setHint(!d.on ? t('{error}. Connect by address still works.', { error: t(d.error || '') }) : t('The firewall blocks it. Connect by address may still work.'));
      // Paired both ways: the computer we connect to (s.paired) and the ones that connect to us (s.guests).
      const known = new Set([...(s.paired ? [s.paired.macId] : []), ...s.guests.map((g) => g.id)]);
      const live = s.peer && connected ? s.peer.id : '';
      const fk = JSON.stringify([s.found, [...known], live, busy, blocked, s.pairing, Object.keys(pending)]);
      if (fk !== foundKey) {
        foundKey = fk;
        let focus = null;
        const rows = UI.foundOnce(s.found, known).flatMap((dev) => {
          const isKnown = known.has(dev.id);
          const online = dev.id === live;
          const st = dev.os === 'android' || dev.os === 'ios' ? null : rowState(s, dev, online); // a phone has its own card
          // On several networks (a cable and Wi-Fi): one row per network, each with its own Connect.
          const routes = dev.os === 'android' || dev.os === 'ios' ? [] : dev.routes || [];
          const many = routes.length > 1;
          const pairIt = () => go(dev, 'pair', () => api.pair(dev.id));
          // A Mac hosts; with a PC or Linux the one who clicks is the guest. A phone is asked to pair.
          const pairLabel = st ? t('Retry') : dev.os === 'mac' || dev.os === 'android' || dev.os === 'ios' ? t('Pair') : t('Connect');
          const btn = online || isKnown || (st && !st.fail) || many ? null
            : UI.button(pairLabel, pairIt, 'small' + (dev.invited || st ? ' primary' : ''));
          if (btn) btn.disabled = (busy && !st) || connected;
          // Paired: Take over (the computer we're a guest of: a takeover hello; one that connects to us:
          // invited, and its hello takes the session from whoever has it).
          const take = !online && isKnown && !(st && !st.fail) ? UI.button(st ? t('Retry') : t('Take over'),
            () => go(dev, 'take', () => (s.paired && dev.id === s.paired.macId ? api.connectAgain() : api.connectGuest(dev.id))), 'small') : null;
          if (take) take.disabled = busy;
          const match = st && st.code ? UI.button(t('Codes match'), () => api.confirmCode(), 'small primary') : null;
          if (btn && dev.invited && !busy) focus = btn;
          const where = many ? routes.map((x) => x.address).join(', ') : dev.address;
          const hint = !st || st.ok ? dev.invited ? t('{address} · wants to connect', { address: where }) : where
            : st.code ? t('Check the code: {code} (the same on {name}?)', { code: st.code.slice(0, 3) + ' ' + st.code.slice(3), name: dev.name })
              : st.text;
          const r = UI.row(dev.name, hint, [
            st && (st.busy || st.wait) ? el('span', { class: 'spin', attrs: { 'aria-hidden': 'true' } }) : null,
            st && st.ok ? el('span', { class: 'pill good', text: st.text }) : online ? el('span', { class: 'pill good', text: t('Connected') }) : isKnown && !st ? el('span', { class: 'pill muted', text: t('Paired') }) : null,
            match, btn, take], { literal: true });
          if (st && st.fail) r.hint.classList.add('bad');
          if (st && st.code) r.hint.classList.add('code-hint');
          r.querySelector('.text').prepend(UI.osIcon(UI.osOf ? UI.osOf(dev) : dev.os));
          r.classList.add('with-ico');
          if (!many || online || isKnown || (st && !st.fail)) return [r];
          // The network rows: the adapter here and the address there; the one picked becomes its route.
          return [r, ...routes.map((x) => {
            const b = UI.button(pairLabel, () => go(dev, 'pair', () => api.pair(dev.id, x.address)), 'small' + (dev.invited ? ' primary' : ''));
            b.disabled = (busy && !st) || connected;
            if (dev.invited && !busy && !focus) focus = b;
            const sub = UI.row(x.via ? x.via + ', ' + x.address : x.address, x.local ? t('From {address} here', { address: x.local }) : '', [b], { literal: true });
            sub.classList.add('route-row');
            return sub;
          })];
        });
        if (!rows.length && !blocked) rows.push(UI.row(t('Looking for computers…'), t('Open TwinDesk on the other computer.')));
        foundList.replaceChildren(...rows);
        if (focus) focus.focus();
      }

      // paired
      const wk = s.wake || { peers: {} };
      const near = new Set(s.found.map((dev) => dev.id));
      const pairedSeen = s.paired && s.found.find((dev) => dev.id === s.paired.macId);
      const pk = JSON.stringify([s.paired, s.guests, live, [...near], l.state, Object.keys(wk.peers), wk.waking, pairedSeen ? pairedSeen.routes : null]);
      if (pk === pairedKey) return;
      pairedKey = pk;
      const all = [
        ...(s.paired ? [{ id: s.paired.macId, name: s.paired.macName, os: s.paired.os, hint: s.paired.address, mine: true, forget: () => api.forget(), connect: () => api.connectAgain() }] : []),
        ...s.guests.map((g) => ({ id: g.id, name: g.name, os: g.os, hint: g.lastSeen ? t('Last seen {time}', { time: UI.ago(g.lastSeen) }) : '', forget: () => api.forgetGuest(g.id),
          connect: near.has(g.id) ? () => api.connectGuest(g.id) : null })),
      ];
      pairedList.replaceChildren(...(all.length ? all.map((x) => {
        const online = x.id === live;
        const waking = !online && wk.waking === x.id;
        // An offline computer that told us how to wake it gets Wake.
        const wakeBtn = !online && wk.peers[x.id] ? UI.button(waking ? t('Waking…') : t('Wake'), () => api.wakePeer(x.id), 'small grow') : null;
        if (wakeBtn) wakeBtn.disabled = waking;
        const route = x.mine ? routeOf(s) : null;
        const status = online ? (route && route.now ? t('Connected · {address}', { address: route.now }) : t('Connected')) : waking ? t('Waking {name}…', { name: x.name }) : x.hint;
        const r = UI.row(x.name, route && route.missed ? t('{route} can’t be reached; trying its other networks.', { route: route.missed }) : status, [
          online ? el('span', { class: 'pill good', text: t('Online') }) : null,
          route ? route.select : null,
          wakeBtn,
          // Switch to it: whatever the session is now, it ends (paired, and nearby to be reached).
          !online && x.connect ? UI.button(live ? t('Switch') : t('Connect'), x.connect, 'small grow') : null,
          UI.button(t('Forget'), x.forget, 'small grow'),
        ], { literal: true });
        if (route && route.missed) r.hint.classList.add('bad');
        r.querySelector('.text').prepend(UI.osIcon(UI.osOf ? UI.osOf(x) : x.os));
        r.classList.add('with-ico');
        return r;
      }) : [UI.row(t('Nothing paired yet'), t('Pair with a computer in Found nearby.'))]));
    };
    return update;
  },
});
