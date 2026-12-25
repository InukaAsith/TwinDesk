// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Connection troubleshooter (it began as PR #289's Connection Doctor): a sheet of its own, opened from Connection.
// A line for each thing the link needs: how it is, and the button that puts it right where TwinDesk can. It reads the
// window's existing state; Check again asks for the firewall and the devices nearby anew, and Test the connection
// watches the link's own round trips for a few seconds. Nothing here runs while the sheet is closed.
'use strict';

(function () {
  const t = window.I18n.t;

  // The checks, from the state alone: { id, icon, label, text, level: ok | warn | bad | off, fix? }.
  // off: not in use, or not known here; it never counts as a problem.
  function checks(platform, s) {
    const mac = platform === 'mac', linux = platform === 'linux';
    const list = [];
    const add = (id, icon, label, text, level, fix) => list.push({ id, icon, label, text, level, fix });
    const permission = (allowed) => allowed === true ? t('Allowed') : allowed === false ? t('Not allowed') : t('Unknown');
    const level = (allowed) => allowed === true ? 'ok' : allowed === false ? 'bad' : 'off';

    const link = mac ? s.guest?.status : s.link;
    const peer = mac ? s.client : linux ? s.peerSession : s.session;
    const connected = !!peer && (mac || link?.state === 'connected');
    const phone = s.phone?.connected;
    const phoneSelected = connected && !!peer.id && peer.id === phone?.id;

    if (Array.isArray(s.addresses)) add('network', 'globe', t('Network'), s.addresses[0] || t('No network'), s.addresses.length ? 'ok' : 'bad');

    if (connected) {
      const transport = phoneSelected && phone.usb ? t('USB cable')
        : UI.onBle(s) || s.net?.onGroup || s.net?.lan ? UI.via(s) : 'IP';
      const rtt = mac ? peer.rttMs : link.rtt;
      add('link', 'link', t('Transport'), Number.isFinite(rtt) && rtt >= 0 ? `${transport}, ${t('Round-trip time')} ${rtt} ms` : transport, 'ok');
    } else {
      const status = link?.state;
      const under = s.phone?.returning || status === 'reconnecting' ? t('Reconnecting…')
        : s.pairing || (mac && s.guest?.pairing) ? t('Pairing…') : status === 'connecting' ? t('Connecting…') : '';
      if (under) add('link', 'link', t('Transport'), under, 'warn');
      else if (status === 'identity_changed') add('link', 'link', t('Transport'), t('Identity could not be verified'), 'bad');
      else add('link', 'link', t('Transport'), t('Not connected'), 'warn', 'connect');
    }

    const d = s.discovery;
    add('discovery', 'wifi', t('Discovery'), d?.on === true ? t('On') : d?.on === false ? t('Off') : t('Unknown'), d?.on === true ? 'ok' : d?.on === false ? 'warn' : 'off');
    if (mac) {
      add('localNetwork', 'lock', t('Local Network'), permission(d?.localNetwork), level(d?.localNetwork), 'localNetwork');
      const p = s.permissions?.screen;
      const screen = p === 'granted' ? true : ['denied', 'restricted', 'not-determined'].includes(p) ? false : null;
      add('screen', 'system', t('Screen Recording'), permission(screen), level(screen), 'screen');
      add('accessibility', 'cursor', t('mac.accessibility'), permission(s.permissions?.accessibility), level(s.permissions?.accessibility), 'accessibility');
    } else {
      const fw = s.firewall;
      const unknown = fw?.error || fw?.unread || fw?.ok == null || (linux && !fw.tool);
      const why = !unknown && !fw.ok && UI.firewallHint ? UI.firewallHint(fw) : '';
      if (fw?.checking) add('firewall', 'lock', t('Firewall'), t('Checking…'), 'off');
      else add('firewall', 'lock', t('Firewall'), unknown ? t('Unknown') : fw.ok ? t('Ready') : why || t('Problem'), unknown ? 'off' : fw.ok ? 'ok' : 'bad', 'firewall');
      if (linux) {
        add('session', 'system', t('Desktop session'), s.session?.type === 'wayland' ? 'Wayland' : s.session?.type === 'x11' ? 'X11' : t('Unknown'), s.session?.type ? 'ok' : 'off');
        const access = s.session?.access?.uinput;
        if (s.session?.helperError) add('input', 'cursor', t('Input'), t('Problem'), 'bad');
        else if (access != null) add('input', 'cursor', t('Input'), permission(access), level(access), 'input');
      }
    }

    if (phoneSelected && (mac ? peer?.os : phone.os) === 'android') {
      const adb = s.phone.bridge;
      const label = t('Wireless debugging');
      if (adb?.state === 'ready') add('adb', 'terminal', label, adb.inputBlocked ? t('Touch blocked') : t('Ready'), adb.inputBlocked ? 'warn' : 'ok', 'adb');
      else if (adb?.state === 'needsPair') add('adb', 'terminal', label, t('Not paired'), 'warn', 'adb');
      else if (adb?.state === 'waitingWifi') add('adb', 'terminal', label, t('Waiting for Wi-Fi'), 'warn');
      else if (adb?.state === 'error' || adb?.state === 'missing') add('adb', 'terminal', label, t('Problem'), 'bad', 'adb');
      else add('adb', 'terminal', label, t('Not in use'), 'off');
    }

    const candidate = mac ? s.stream : s.pcScreen;
    // Explicit identities are supplied by Mac and Windows Multi-device senders.
    const scoped = candidate && (mac
      ? (candidate.deviceId ? candidate.deviceId === peer?.id : !s.mesh)
      : (!s.mesh || linux || (candidate.deviceId && candidate.deviceId === peer?.id)));
    const stream = scoped ? candidate : null;
    const on = mac ? !!s.sharing?.on : !!stream && stream.mode !== 'off';
    const stats = mac ? stream : stream?.stats;
    const status = typeof stream?.status === 'string' ? stream.status : '';
    let text, lv = 'off';
    // A ready transport does not imply frames. Dimensions here need measured sender output.
    if (connected && on && status === 'live' && (mac || stream.sending) && stats &&
        stats.fps > 0 && stats.width > 0 && stats.height > 0) {
      const video = [`${stats.width} × ${stats.height}`, t('{value} fps', { value: stats.fps })];
      if (stats.mbps > 0) video.push(t('{value} Mb/s', { value: stats.mbps }));
      text = video.join(', ');
      lv = 'ok';
    } else if (mac && s.sharing?.on === false) text = t('Off');
    else if (!connected) text = t('Not connected');
    else if (!mac && !scoped) text = t('Unknown');
    else if (!on) text = t('Off');
    else if (status.startsWith('error') || status === 'failed') { text = t('Problem'); lv = 'bad'; }
    else if (status === 'live') { text = t('Ready'); lv = 'ok'; }
    else { text = status === 'waiting for Wi-Fi' ? t('Waiting for Wi-Fi') : t('Waiting for the picture…'); lv = 'warn'; }
    add('stream', 'share', t('Screen sharing'), text, lv);
    return list;
  }

  // The link's round trip as the state has it now, or null.
  const roundTrip = (platform, s) => {
    const v = platform === 'mac' ? s?.client?.rttMs : s?.link?.state === 'connected' ? s.link.rtt : null;
    return Number.isFinite(v) && v >= 0 ? v : null;
  };

  const FIX = { connect: 'Connect', firewall: 'Fix', input: 'Fix', adb: 'Open', localNetwork: 'Allow', screen: 'Allow', accessibility: 'Allow' };
  const SIGN = { ok: 'check', warn: 'warn', bad: 'warn', off: 'minus' };
  const WATCH = 6000, EVERY = 500; // a test's length, and how often it looks

  UI.connectionDoctor = (platform) => {
    const { el } = UI;
    let last = null;
    let open = null; // the sheet, while it's shown

    function fix(kind) {
      const api = UI.api;
      if (kind === 'firewall') return api.fixFirewall();
      if (kind === 'input') return api.fixInput();
      if (kind === 'connect' || kind === 'adb') { open.close(); return UI.goSection('connection', kind === 'adb' ? 'adb' : 'nearby'); }
      return api.allowPermission(kind);
    }

    function show() {
      if (open) return;
      const rows = new Map();
      const list = el('div', { class: 'dr-list' });
      const verdict = el('div', { class: 'dr-verdict', attrs: { role: 'status' } });
      const again = UI.button(t('Check again'), () => {
        const api = UI.api;
        if (api.checkFirewall) api.checkFirewall();
        if (api.refreshFound) api.refreshFound(); else if (api.refreshDiscovery) api.refreshDiscovery();
        again.disabled = true;
        again.textContent = t('Checking…');
        setTimeout(() => { again.disabled = false; again.textContent = t('Check again'); }, 1500);
      });
      const result = el('span', { class: 'hint' });
      const measure = t('Measures the round trip to the connected device.');
      const testBtn = UI.button(t('Test'), test, 'small');
      const testRow = el('div', { class: 'dr-row dr-test' }, [el('span', { class: 'dr-ic' }, [UI.lineIcon('bolt')]),
        el('div', { class: 'dr-text' }, [el('span', { class: 'label', text: t('Test the connection') }), result]), testBtn]);
      result.textContent = measure;
      const dlg = el('dialog', { class: 'sf-dialog dr-dialog' }, [el('div', { class: 'sf-sheet dr-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Connection troubleshooter') } }, [
        el('div', { class: 'dr-head' }, [el('h2', { text: t('Connection troubleshooter') }), verdict]),
        list, testRow,
        el('div', { class: 'sf-foot' }, [again, el('span', { class: 'sf-grow' }), UI.button(t('Done'), () => open.close(), 'primary')]),
      ])]);
      let testing = null;

      async function test() {
        if (testing || !open) return;
        const seen = [];
        testBtn.disabled = true;
        result.textContent = t('Measuring…');
        const until = Date.now() + WATCH;
        await new Promise((done) => {
          testing = setInterval(async () => {
            const s = await Promise.resolve(UI.api.getState()).catch(() => null);
            if (!testing) return done();
            const v = roundTrip(platform, s);
            if (v != null) seen.push(v);
            if (v == null || Date.now() >= until) { clearInterval(testing); testing = null; done(); }
          }, EVERY);
        });
        if (!open) return;
        paint();
        result.textContent = seen.length < 3 ? t('The connection dropped during the test.')
          : Math.min(...seen) === Math.max(...seen) ? `${seen[0]} ms`
          : t('{avg} ms on average, {min} to {max} ms', { avg: Math.round(seen.reduce((a, b) => a + b, 0) / seen.length), min: Math.min(...seen), max: Math.max(...seen) });
      }

      function paint() {
        if (!last) return;
        const now = checks(platform, last);
        for (const [id, r] of rows) if (!now.some((c) => c.id === id)) { r.el.remove(); rows.delete(id); }
        now.forEach((c, i) => {
          let r = rows.get(c.id);
          if (!r) {
            const sign = el('span', { class: 'dr-sign', attrs: { 'aria-hidden': 'true' } });
            const hint = el('span', { class: 'hint' });
            const btn = UI.button(t(FIX[c.fix] || 'Fix'), () => fix(r.fix), 'small primary');
            r = { sign, hint, btn, key: '', el: el('div', { class: 'dr-row' }, [el('span', { class: 'dr-ic' }, [UI.lineIcon(c.icon)]),
              el('div', { class: 'dr-text' }, [el('span', { class: 'label', text: c.label }), hint]), btn, sign]) };
            rows.set(c.id, r);
          }
          if (list.children[i] !== r.el) list.insertBefore(r.el, list.children[i] || null);
          const needs = !!c.fix && (c.level === 'bad' || c.level === 'warn');
          const key = [c.text, c.level, c.fix].join('|');
          if (key === r.key) return;
          r.key = key;
          r.fix = c.fix;
          r.hint.textContent = c.text;
          r.btn.hidden = !needs;
          r.sign.hidden = needs;
          r.el.dataset.level = c.level;
          r.sign.replaceChildren(UI.lineIcon(SIGN[c.level]));
        });
        const worst = now.some((c) => c.level === 'bad') ? 'bad' : now.some((c) => c.level === 'warn') ? 'warn' : 'ok';
        verdict.dataset.level = worst;
        verdict.textContent = worst === 'ok' ? t('Everything looks right.') : t('Something needs your attention.');
        testBtn.disabled = !!testing || roundTrip(platform, last) == null;
      }

      open = {
        paint,
        close() {
          clearInterval(testing);
          testing = null;
          open = null;
          try { dlg.close(); } catch (_) { /* gone */ }
          dlg.remove();
        },
      };
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); open.close(); });
      dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) open.close(); });
      document.body.append(dlg);
      paint();
      dlg.showModal();
    }

    return {
      el: UI.card('', [UI.row(t('Connection troubleshooter'), t('Checks what the connection needs, and fixes it where it can.'), [UI.button(t('Open'), show, 'small')])]),
      update(s) {
        last = s;
        if (open) open.paint();
      },
      show,
    };
  };
  UI.connectionDoctor.checks = checks;
})();
