// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › the mixer: which computers play this computer's sound, on which of their speakers and how
// loud on each (From), and the same for each computer's sound here (To). Several at once, a volume per
// speaker. Multi-device lists every connected computer (state.audio.edges, shared/sound-mesh.js and
// mac/mesh/audioset.js); one-to-one the other computer. The routes live with the receiver
// (shared/sound-route.js). Every computer's speakers are listed (wired, Bluetooth, HDMI…) as soon as it's
// connected, each with a volume and, behind its gear, a delay so speakers of different speeds play in step.
// This device: the system's own output, and more of its speakers at once (shared/own-sound.js); the page's only card
// while nothing is connected, with a switch (UI.ownSpeakers).
//
// UI.soundMixer(page) → {el, update(state)}. Rows are kept while the devices and speakers stay the same,
// so a slider being dragged isn't rebuilt under the pointer.
'use strict';

(function () {
  const t = (k, v) => I18n.t(k, v);
  const OSNAME = { mac: 'macOS', win: 'Windows', windows: 'Windows', linux: 'Linux', android: 'Android', ios: 'iPhone', tv: 'TV' };
  const live = (x) => x === true || !!(x && x.status === 'live');
  const pct = (v) => Math.round((Number(v) || 0) * 100) + '%';

  function checkbox(onChange, label) {
    const el = UI.el('input', { class: 'smx-check', attrs: { type: 'checkbox', 'aria-label': label || '' } });
    el.onchange = () => onChange(el.checked);
    return el;
  }

  // A range with its percentage; onInput(v) at once, onCommit(v) shortly after the last move.
  function volume(onInput, onCommit, label) {
    const input = UI.el('input', { class: 'smx-range', attrs: { type: 'range', min: '0', max: '1', step: '0.01', 'aria-label': label || '' } });
    const out = UI.el('span', { class: 'smx-pct' });
    let timer = null;
    let dragging = false;
    const paint = () => {
      out.textContent = pct(input.value);
      input.style.setProperty('--fill', (Number(input.value) * 100) + '%');
    };
    input.oninput = () => {
      dragging = true;
      paint();
      if (onInput) onInput(Number(input.value));
      clearTimeout(timer);
      timer = setTimeout(() => { dragging = false; onCommit(Number(input.value)); }, 150);
    };
    return {
      els: [input, out],
      set(v) {
        if (dragging || v == null) return;
        input.value = String(v);
        paint();
      },
    };
  }

  // A speaker's sync: a gear that opens a delay slider under the row (0–500 ms).
  function syncer(onCommit, label) {
    const gear = UI.el('button', { class: 'smx-gear', attrs: { type: 'button', 'aria-label': t('Sync'), title: t('Sync') } });
    gear.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6h9 M15 6h2 M3 14h2 M8 14h9"/><circle cx="13.5" cy="6" r="1.8"/><circle cx="6.5" cy="14" r="1.8"/></svg>';
    const input = UI.el('input', { class: 'smx-range', attrs: { type: 'range', min: '0', max: '500', step: '5', 'aria-label': label || t('Delay') } });
    const out = UI.el('span', { class: 'smx-pct' });
    const row = UI.el('div', { class: 'smx-sync' }, [UI.el('span', { class: 'smx-sync-label', text: t('Delay') }), input, out]);
    row.hidden = true;
    let timer = null;
    let dragging = false;
    const paint = () => { out.textContent = t('{ms} ms', { ms: input.value }); input.style.setProperty('--fill', (Number(input.value) / 5) + '%'); };
    gear.onclick = () => { row.hidden = !row.hidden; gear.classList.toggle('on', !row.hidden); };
    input.oninput = () => { dragging = true; paint(); clearTimeout(timer); timer = setTimeout(() => { dragging = false; onCommit(Number(input.value)); }, 200); };
    return { gear, row, set(v) { if (dragging) return; input.value = String(Math.max(0, Math.min(500, Number(v) || 0))); paint(); } };
  }

  // This computer's speakers (the windows' device ids), as the settings window sees them; also told to the
  // sound classes, so every connected device's mixer lists them before any sound plays.
  const HIDE = /TwinDesk-(Capture|Sound)|twindesk_(cap|sound)/i;
  let mine = [];
  let mineKey = '';
  let listed = false;
  const listeners = new Set();
  async function relistMine() {
    try {
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'communications' && !HIDE.test(d.label));
      const def = all.find((d) => d.deviceId === 'default');
      const defName = def ? def.label.replace(/^Default\s*[-–]\s*/i, '') : '';
      const real = all.filter((d) => d.deviceId !== 'default');
      const defId = (real.find((d) => d.label === defName) || {}).deviceId || '';
      mine = real.map((d) => ({ id: d.deviceId, name: d.label || t('Speaker'), ...(d.deviceId === defId ? { def: true } : {}) }));
    } catch (_) { return; }
    const k = JSON.stringify(mine);
    if (k === mineKey && listed) return;
    listed = true;
    mineKey = k;
    sayDef();
    if (UI.api && UI.api.soundSpeakers) UI.api.soundSpeakers(mine);
    for (const fn of listeners) fn();
  }
  // Listing them starts the browser's camera and sound services (about 40 MB), so not until they're needed: a
  // device connected with sound on, this computer's sound on several of its speakers, or the mixer opened for a device.
  let listing = false;
  function startList() {
    if (listing || !navigator.mediaDevices) return;
    listing = true;
    navigator.mediaDevices.addEventListener('devicechange', relistMine);
    relistMine();
  }
  const ownOn = (s) => !!(s && s.audio && s.audio.own && s.audio.own.mode === 'custom');
  // The default speaker, told to own-sound.js: it plays the sound itself, so never a copy on it.
  let playsOwn = false;
  let saidDef = '';
  function sayDef() {
    const def = mine.find((o) => o.def);
    if (!playsOwn || !def || def.id === saidDef || !UI.api.soundOwn) return;
    saidDef = def.id;
    UI.api.soundOwn({ def: def.id });
  }
  const soundOn = (s) => {
    const a = s && s.audio;
    if (!a) return false;
    if (ownOn(s) && (a.own.outs || []).length) return true; // playing now: a new default speaker must never get a copy too
    if (Array.isArray(a.edges)) return a.edges.some((e) => e.connected !== false && (e.sendOn || e.recvOn));
    return !!(a.send || a.receive) && UI.anyConnected(s);
  };
  const look = (s) => { playsOwn = ownOn(s); sayDef(); if (!listing && soundOn(s)) startList(); };
  if (UI.api && UI.api.onState) {
    UI.api.onState(look);
    if (UI.api.getState) Promise.resolve(UI.api.getState()).then(look, () => {});
  }

  // The devices the mixer shows, the same shape in Multi-device and one-to-one.
  // From (out): phones too (they play this computer's sound on their System default); To (in): computers.
  function devicesOf(s, dir) {
    const a = s.audio || {};
    if (Array.isArray(a.edges)) return a.edges.filter((e) => dir === 'out' || !/^(android|ios)$/.test(e.os || ''));
    // One-to-one: the other device, a phone or TV too, connected or not (its switches work either way).
    const p = UI.peer(s);
    const connected = s.client !== undefined ? !!s.client : !!(s.link && s.link.state === 'connected');
    if (!p || !p.name) return [];
    return [{ connected, phone: !!p.phone,
      id: 'peer', name: p.name, os: p.os, sendOn: !!a.send, recvOn: !!a.receive, sending: live(a.sending), receiving: live(a.receiving),
      accepts: a.macAccepts !== undefined ? !!a.macAccepts : !!a.peerAccepts, remote: a.remote || null, local: a.local || null,
    }];
  }

  // The Audio page's switch at the top. One-to-one: both ways with the other computer, as before. Multi-device:
  // on only opens the page, with no device ticked (each is ticked in the mixer); off turns sound off with
  // every device, both ways. On while any device plays or hears sound.
  let meshOpen = false;
  UI.soundMaster = {
    get(s, plain) {
      const a = (s && s.audio) || {};
      if (!Array.isArray(a.edges)) return plain(s);
      return meshOpen || a.edges.some((e) => e.sendOn || e.recvOn);
    },
    set(v, s, plain) {
      const a = (s && s.audio) || {};
      if (!Array.isArray(a.edges)) return plain(v);
      meshOpen = !!v;
      if (v) return;
      for (const e of a.edges) {
        if (e.sendOn) UI.api.setConsent(e.id, 'audio', 'out', false);
        if (e.recvOn) UI.api.setConsent(e.id, 'audio', 'in', false);
      }
      UI.api.setAudio({ send: false, receive: false });
    },
  };

  // This computer's own speakers: the system's output (it plays the sound itself: ticked, it isn't muted while sending)
  // at the system volume, then every other speaker of this computer, each a copy of its sound with its own volume and
  // delay. With a device connected it's the first section of the mixer (System default or Choose devices). With nothing
  // connected it's a card with a switch, all the page has. Over Bluetooth, where the other device can't get sound, it's
  // the one part that works, once the page's switch is on. No speaker is listed until it's needed.
  //   UI.ownSpeakers(page) → {row, update(state)}
  UI.ownSpeakers = function (page) {
    const { api } = UI;
    let s = null;
    let sysVol = null;
    const sw = UI.switch((v) => api.soundOwn({ mode: v ? 'custom' : 'system' }), { label: t('Several speakers at once') });
    sw.el.classList.add('local-setting'); // this computer's own: on or off with nothing connected (shared/ui/feature-art.js)
    const selfCheck = checkbox((on) => api.setAudio({ muteLocal: !on }), t('Play on {me} too'));
    const selfVol = volume(null, (v) => api.soundVolume && api.soundVolume(v).then((r) => { sysVol = r && r.volume; }), t('Volume'));
    const selfName = UI.el('span', { class: 'smx-name' });
    const ownBox = UI.el('div', { class: 'smx-outs' });
    const ownNote = UI.el('div', { class: 'hint smx-note' });
    const sysRow = UI.el('div', { class: 'smx-out smx-sysrow' }, [
      UI.el('label', { class: 'smx-line' }, [selfCheck, selfName, UI.el('span', { class: 'smx-sub', text: t('System default') })]), UI.el('span', { class: 'smx-vol' }, selfVol.els)]);
    // System default: the system's default output plays it, as always. Choose devices: also the speakers ticked here.
    const modeSeg = UI.segmented([
      { value: 'system', icon: 'speaker', label: t('System default') },
      { value: 'custom', icon: 'pick', label: t('Choose devices') },
    ], (v) => { modeSeg.set(v); if (api.soundOwn) api.soundOwn({ mode: v }); });
    const modeRow = UI.el('div', { class: 'smx-mode' }, [modeSeg.el]);
    const selfRow = UI.el('div', { class: 'smx-dev smx-self novol' }, [modeRow, sysRow, ownBox, ownNote]);
    const home = UI.el('div', {}, [selfRow]); // where it is with nothing connected; else the mixer has it
    const el = UI.el('div', { class: 'card keep-on smx-own' }, [
      UI.row(t('Several speakers at once'), t('This computer’s sound on more of its own speakers and headphones, each with its own volume. No other device needed.'), [sw]), home]);
    const head = page.querySelector('.page-head');
    const master = head.querySelector('.switch');
    head.after(el);

    let ownKey = '';
    const ownRows = new Map();
    const isAlone = (x) => !!(x && x.audio && x.audio.own) && !!api.soundOwn && !UI.anyConnected(x) && !UI.preview;
    function paint() {
      const a = (s && s.audio) || {};
      const own = a.own || null; // null: this app can't play on more of its speakers
      const can = !!own && !!api.soundOwn;
      const custom = can && own.mode === 'custom';
      const outs = custom ? own.outs || [] : [];
      const alone = isAlone(s);
      page.classList.toggle('own-only', alone); // the rest of the page isn't there (ui-sound-mix.css)
      if (master) master.hidden = alone;
      el.hidden = !alone;
      if (alone && selfRow.parentNode !== home) home.append(selfRow);
      home.hidden = !custom;
      modeRow.hidden = !can || alone;
      modeSeg.set(custom ? 'custom' : 'system');
      sw.set(custom);
      if (alone && !custom) return;
      if (alone || UI.anyConnected(s)) startList();

      // The system output can be unticked (muted while sending) only while something else plays this sound:
      // another device, or a speaker picked here. Else it's ticked and stays so (unticking would do nothing).
      const elsewhere = (!alone && devicesOf(s, 'out').some((d) => d.sendOn)) || outs.length > 0;
      selfCheck.checked = !a.muteLocal || !elsewhere;
      selfCheck.disabled = !elsewhere;
      selfCheck.title = elsewhere ? '' : t('Plays here while nothing else plays this sound');
      const def = mine.find((o) => o.def);
      selfName.textContent = def ? def.name : UI.fill('{me}');
      if (Date.now() - volAt > 1500 && el.offsetParent) readVolume(); // the slider follows the system's volume

      // Every other speaker: a copy of the sound with its own volume and delay, never of a capture that hears TwinDesk (no echo).
      const extra = custom ? mine.filter((o) => !o.def) : [];
      const k = extra.map((o) => o.id + o.name).join('|');
      if (k !== ownKey) {
        ownKey = k;
        ownRows.clear();
        ownBox.textContent = '';
        for (const o of extra) {
          const set = (patch) => {
            const cur = ((s && s.audio && s.audio.own) || {}).outs || [];
            const next = cur.filter((x) => x.id !== o.id);
            if (patch) next.push({ id: o.id, vol: 1, delay: 0, ...(cur.find((x) => x.id === o.id) || {}), ...patch });
            api.soundOwn(next);
          };
          const c = checkbox((on) => set(on ? {} : null), o.name);
          const vol = volume(null, (v) => set({ vol: v }), o.name);
          const sync = syncer((ms) => set({ delay: ms }), o.name);
          const volEl = UI.el('span', { class: 'smx-vol' }, [...vol.els, sync.gear]);
          const r = UI.el('div', { class: 'smx-out' }, [UI.el('label', { class: 'smx-line' }, [c, UI.el('span', { class: 'smx-oname', text: o.name })]), volEl]);
          ownBox.append(r, sync.row);
          ownRows.set(o.id, { c, vol, sync, volEl, r });
        }
      }
      for (const o of extra) {
        const x = ownRows.get(o.id);
        const on = outs.find((y) => y.id === o.id);
        x.c.checked = !!on;
        x.volEl.hidden = !on;
        if (!on) x.sync.row.hidden = true;
        x.r.classList.toggle('off', !on);
        if (on) { x.vol.set(on.vol); x.sync.set(on.delay); }
      }
      ownBox.hidden = !extra.length;
      ownNote.textContent = !custom ? '' : own.unsupported ? t(own.unsupported) : listed && !extra.length ? t('No other speaker on this computer') : '';
      ownNote.hidden = !ownNote.textContent;
    }
    let volAt = 0;
    function readVolume() {
      if (!api.soundVolume) return;
      volAt = Date.now();
      api.soundVolume().then((r) => { sysVol = r && r.volume; selfVol.set(sysVol); selfRow.classList.toggle('novol', sysVol == null); }).catch(() => {});
    }
    listeners.add(() => { if (s) paint(); });
    return { row: selfRow, alone: isAlone, update(state) { s = state; paint(); } };
  };

  UI.soundMixer = function (page) {
    const api = UI.api;
    const own = UI.ownSpeakers(page);
    let tab = 'out';
    let s = null;
    let shape = '';
    const rows = new Map(); // key → {update(d)}
    const title = UI.el('span');
    const seg = UI.segmented([
      { value: 'out', label: UI.fill(t('From {me}')) },
      { value: 'in', label: UI.fill(t('To {me}')) },
    ], (v) => { tab = v; seg.set(v); render(); });
    seg.set(tab);
    const list = UI.el('div', { class: 'smx smx-sections' });
    const empty = UI.el('div', { class: 'smx-empty hint' });
    const syncSw = UI.switch((v) => api.setAudio({ sync: v }), { label: t('Keep speakers in sync') });
    const syncRow = UI.row(t('Keep speakers in sync'), t('Every computer plays 0.2 s late, so speakers in one room play together.'), [syncSw]);
    // Sound buffer (#501): what's received here, and on a phone, held back a little for a Wi-Fi that stutters.
    const bufSeg = UI.pictures([{ value: '0', pic: 'buf-0', label: t('Low latency') }, { value: '100', pic: 'buf-100', label: t('Balanced') }, { value: '250', pic: 'buf-250', label: t('Steady') }], (v) => api.setAudio({ buffer: Number(v) }), t('Sound buffer'));
    const bufRow = UI.row(t('Sound buffer'), '', [bufSeg.el]);
    const head = UI.el('div', { class: 'card-title smx-head' }, [title, UI.el('span', { class: 'actions' }, [seg.el])]);
    // A section per connected device with its speakers.
    const syncCard = UI.el('div', { class: 'card smx-card' }, [syncRow]);
    const bufCard = UI.el('div', { class: 'card smx-card' }, [bufRow]);
    const el = UI.el('div', { class: 'card-wrap' }, [head, list, empty, syncCard, bufCard]);
    const section = (name, sub, child) => UI.el('div', { class: 'card smx-card smx-section' }, [
      UI.el('div', { class: 'smx-sec-head' }, [UI.el('b', { text: name }), sub ? UI.el('span', { class: 'smx-sub', text: sub }) : null]), child]);

    // outs null: the device's System default (no route: its default speaker, as before the mixer).
    function setRoute(d, outs) {
      if (api.soundRoute) api.soundRoute({ id: d.id, dir: tab, outs });
    }

    function onOf(d) { return tab === 'out' ? d.sendOn : d.recvOn; }
    function sideOf(d) { return tab === 'out' ? d.remote : d.local; }
    function setOn(d, on) {
      const dir = tab === 'out' ? 'out' : 'in';
      if (d.id !== 'peer' && api.setConsent) api.setConsent(d.id, 'audio', dir, on);
      else api.setAudio(dir === 'out' ? { send: on } : { receive: on });
    }

    function status(d) {
      if (d.connected === false) return { text: t('Not connected'), cls: '' };
      if (!onOf(d)) return { text: '', cls: '' };
      const side = sideOf(d);
      const ms = side && side.lat ? ', ' + t('{ms} ms', { ms: side.lat }) : '';
      if (tab === 'out') {
        if (d.sending) return { text: t('Playing') + ms, cls: 'good' };
        if (!d.accepts) return { text: t('Turned off on {device}', { device: d.name }), cls: '' };
        return { text: t('Connecting…'), cls: '' };
      }
      if (d.receiving) return { text: t('Playing') + ms, cls: 'good' };
      return { text: t('Waiting for {device}', { device: d.name }), cls: '' };
    }

    function deviceRow(d0) {
      let d = d0;
      const check = checkbox((on) => setOn(d, on), d.name);
      const name = UI.el('span', { class: 'smx-name', text: d.name });
      const sub = UI.el('span', { class: 'smx-sub' });
      const st = UI.el('span', { class: 'smx-status' });
      const outsEl = UI.el('div', { class: 'smx-outs' });
      // System default (its default speaker plays it, as always) or Choose devices (the speakers ticked below).
      const modeSeg = UI.segmented([
        { value: 'system', icon: 'speaker', label: t('System default') },
        { value: 'custom', icon: 'pick', label: t('Choose devices') },
      ], (v) => {
        modeSeg.set(v);
        if (v === 'system') return setRoute(d, null);
        const side = sideOf(d);
        const def = side && (side.outs || []).find((o) => o.def);
        if (!onOf(d)) setOn(d, true);
        setRoute(d, route.length ? route : def ? [{ id: def.id, vol: 1 }] : []);
      });
      const modeRow = UI.el('div', { class: 'smx-mode' }, [modeSeg.el]);
      const row = UI.el('div', { class: 'smx-dev' }, [
        UI.el('div', { class: 'smx-top' }, [UI.el('label', { class: 'smx-line' }, [check, name, sub]), st]), modeRow, outsEl,
      ]);
      const outRows = new Map();
      let route = [];
      function outRow(o) {
        const c = checkbox((on) => {
          const next = route.filter((r) => r.id !== o.id);
          if (on) next.push({ id: o.id, vol: 1 });
          if (!next.length) { c.checked = true; return; } // the last one stays: untick the device to stop its sound there
          route = next;
          if (on && !onOf(d)) setOn(d, true); // a speaker ticked: this device plays (or sends) it
          setRoute(d, next);
        }, o.name);
        const vol = volume(null, (v) => {
          route = route.map((r) => (r.id === o.id ? { ...r, vol: v } : r));
          setRoute(d, route);
        }, o.name);
        const sync = syncer((ms) => {
          route = route.map((r) => (r.id === o.id ? { ...r, delay: ms } : r));
          setRoute(d, route);
        }, o.name);
        const volEl = UI.el('span', { class: 'smx-vol' }, [...vol.els, sync.gear]);
        const r = UI.el('div', { class: 'smx-out' }, [UI.el('label', { class: 'smx-line' }, [c, UI.el('span', { class: 'smx-oname', text: o.name })]), volEl]);
        outsEl.append(r, sync.row);
        return {
          update(rt, devOn) {
            const hit = devOn ? rt.find((x) => x.id === o.id) : null;
            c.checked = !!hit;
            volEl.hidden = !hit;
            if (!hit) sync.row.hidden = true;
            r.classList.toggle('off', !hit);
            if (hit) { vol.set(hit.vol); sync.set(hit.delay); }
          },
          lock(on) { c.disabled = on; c.title = on ? t('At least one speaker plays it. Untick the device to stop its sound there') : ''; },
        };
      }
      return {
        el: row,
        update(next) {
          d = next;
          const on = onOf(d);
          check.checked = on;
          name.textContent = d.name;
          sub.textContent = OSNAME[d.os] || '';
          row.classList.toggle('off', !on);
          const stt = status(d);
          st.textContent = stt.text;
          st.className = 'smx-status ' + stt.cls;
          const side = sideOf(d);
          const outs = side ? side.outs || [] : []; // every speaker it has, ticked or not
          route = (side && Array.isArray(side.route)) ? side.route.slice() : [];
          const choose = !!(side && side.choose); // a phone (or an older TwinDesk): its System default only
          const custom = choose && !!side.custom;
          modeRow.hidden = !outs.length || !choose;
          modeSeg.set(custom ? 'custom' : 'system');
          outsEl.hidden = !outs.length || !custom;
          const def = outs.find((o) => o.def);
          if (!choose && def && !st.textContent) st.textContent = t('Plays on {speaker}', { speaker: def.name });
          if (!outs.length && d.connected !== false) st.textContent = st.textContent || t('Its speakers show once it says them (an older TwinDesk there: once the sound plays)');
          for (const o of outs) {
            if (!outRows.has(o.id)) outRows.set(o.id, outRow(o));
            outRows.get(o.id).update(route, on);
          }
          const ticked = on && custom ? route.filter((r) => outs.some((o) => o.id === r.id)) : [];
          for (const [id, x] of outRows) x.lock(ticked.length === 1 && ticked[0].id === id); // the last one can't go
        },
      };
    }

    // Over Bluetooth the other device can't get sound: with the page's switch on, this computer's own speakers work and
    // the rest is dimmed until there is Wi-Fi. (The app holds the whole page over Bluetooth, before it renders this.)
    let mySection = null;
    function holdRest() {
      const body = el.parentNode;
      if (!body) return;
      const ble = ((s.net && s.net.transport) || (s.client && s.client.transport)) === 'ble';
      const part = ble && !!(s.audio && s.audio.own) && !!api.soundOwn && !page.classList.contains('off');
      if (part) body.inert = false;
      const hold = (x, on) => { x.inert = on; x.classList.toggle('smx-held', on); };
      for (const x of body.children) if (x !== el) hold(x, part);
      for (const x of el.children) if (x !== list) hold(x, part);
      for (const x of list.children) if (x !== mySection) hold(x, part);
      return part;
    }

    function render() {
      if (!s) return;
      if (holdRest() && tab !== 'out') { tab = 'out'; seg.set(tab); } // the side with this computer's speakers
      const a = s.audio || {};
      const devs = devicesOf(s, tab);
      const [fromBtn, toBtn] = seg.el.children;
      fromBtn.textContent = t('From this device');
      toBtn.textContent = t('To this device');
      title.textContent = tab === 'out' ? t('Play this device’s sound on') : t('Play on this device');
      // Rebuilt only when what's listed changes (devices, their switch, their speakers).
      const key = tab + '|' + devs.map((d) => {
        const side = sideOf(d);
        return d.id + ':' + ((side && side.outs) || []).map((o) => o.id).join(',');
      }).join('|');
      if (key !== shape || (tab === 'out' && !own.alone(s) && !mySection.contains(own.row))) {
        shape = key;
        rows.clear();
        list.textContent = '';
        if (tab === 'out') { mySection = section(t('This device'), UI.fill('{me}'), own.row); list.append(mySection); }
        for (const d of devs) {
          const r = deviceRow(d);
          rows.set(d.id, r);
          list.append(section(d.name, OSNAME[d.os] || '', r.el));
        }
      }
      for (const d of devs) rows.get(d.id).update(d);
      holdRest(); // the sections may be new
      empty.hidden = devs.length > 0;
      empty.textContent = tab === 'out' ? t('No other computer is connected: its speakers show here once it is.') : t('No computer is connected.');
      syncCard.hidden = tab !== 'out' || !devs.length;
      syncSw.set(!!a.sync);
      bufSeg.set(String(a.buffer || 0));
      bufRow.setHint(t('For Wi-Fi where the sound stutters: other devices’ sound plays here, and {me}’s sound on a phone, up to a quarter of a second later. Keep speakers in sync uses its own delay.'));
      syncRow.setHint(a.sync && !a.muteLocal ? t('Every computer plays 0.2 s late, so speakers in one room play together. {me}’s own speakers play without the delay.') : t('Every computer plays 0.2 s late, so speakers in one room play together.'));
    }

    return {
      el,
      update(state) {
        s = state;
        render(); // it takes This device's row back from the card of a page with nothing connected
        own.update(s);
      },
    };
  };
})();
