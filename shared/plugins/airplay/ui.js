// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The AirPlay receiver plugin's window part (manifest ui, shared/plugin-ui.js): it fills the app's slots
// from the plugin's state (./main.js, ctx.state), and its buttons call the plugin (TdPlugin.call):
//   UI.airplayCard()     the AirPlay card on AirPlay & SMB (shared/ui-web.js)
//   UI.airplayMacTip()   on Receive screen, while the other computer is a Mac (linux/ and windows/ui-receive.js)
//   UI.airplayPlaying()  the music a device plays here, on Audio, Overview and the devices' pages
// Without the plugin these slots are empty and those pages draw without them.
'use strict';

(function () {
  if (typeof UI === 'undefined' || !window.TdPlugin) return;
  const { el } = UI;
  const tr = (text, vars) => (window.I18n ? window.I18n.t(text, vars) : String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)));
  const P = TdPlugin('airplay');
  const A = (s) => P.state(s);
  P.places(['airplay', 'web', 'receive', 'audio', 'overview']); // its card on AirPlay & SMB and TwinDesk Web, the Mac tip, what plays
  const me = (s) => (s && (s.macName || s.pcName || s.name)) || tr('this computer');
  // The device being managed: the device bar's pick in Multi-device, else the one-to-one peer.
  const picked = (s) => (s && ((s.peers || []).find((p) => p && p.selected) || s.peer)) || null;

  // ---------------------------------------------------------------- Mac → this computer with AirPlay
  // On Receive screen while the other computer is a Mac (a PC or Linux computer here): the Mac can show
  // its screen here by itself, from its own Screen Mirroring, while Receive AirPlay is on (AirPlay &
  // SMB, this plugin). A picture of it, the steps, and a button that turns the receiver on.
  // Hide is remembered on this computer. UI.airplayMacTip() → {el, update(state)}.
  UI.airplayMacTip = () => {
    const KEY = 'twindesk.airplayMacTip.hidden';
    let gone = false;
    try { gone = localStorage.getItem(KEY) === '1'; } catch (_) {}
    const pic = el('div', { class: 'apt-pic', attrs: { 'aria-hidden': 'true' } });
    // The Mac (left) mirrors to this computer (right): the AirPlay sign between, waves going across.
    const rep = 'repeatCount="indefinite"';
    const wave = (d) => `<path class="apt-wave" d="M188 88q12 -12 24 0">`
      + `<animate attributeName="opacity" values="0;1;0" dur="1.8s" begin="${d}s" ${rep}/>`
      + `<animateTransform attributeName="transform" type="translate" values="-30 0;30 0" dur="1.8s" begin="${d}s" ${rep}/></path>`;
    pic.innerHTML = '<svg viewBox="0 0 400 150">'
      // the Mac: a laptop with a menu bar and a dock
      + '<rect class="apt-dev" x="40" y="34" width="118" height="76" rx="7"/>'
      + '<rect class="apt-scr" x="46" y="40" width="106" height="64" rx="3"/>'
      + '<rect class="apt-bar" x="46" y="40" width="106" height="6"/>'
      + '<rect class="apt-dock" x="76" y="96" width="46" height="5" rx="2.5"/>'
      + '<path class="apt-dev" d="M26 112h146l-9 10H35z"/>'
      // this computer: a monitor showing the same screen
      + '<rect class="apt-dev" x="236" y="26" width="132" height="84" rx="7"/>'
      + '<rect class="apt-scr on" x="242" y="32" width="120" height="72" rx="3"/>'
      + '<rect class="apt-bar" x="242" y="32" width="120" height="6"/>'
      + '<rect class="apt-dock" x="278" y="96" width="48" height="5" rx="2.5"/>'
      + '<rect class="apt-dev" x="295" y="110" width="14" height="12"/>'
      + '<rect class="apt-dev" x="278" y="122" width="48" height="6" rx="3"/>'
      // AirPlay: a screen with a triangle at its foot
      + '<g class="apt-ap"><path d="M190 66h-4a3 3 0 0 1-3-3V45a3 3 0 0 1 3-3h28a3 3 0 0 1 3 3v18a3 3 0 0 1-3 3h-4"/>'
      + '<path class="fill" d="M200 58l9 11h-18z"/></g>'
      + wave(0) + wave(0.6) + wave(1.2)
      + '</svg>';
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const svg = pic.firstChild;
      if (svg && svg.pauseAnimations) svg.pauseAnimations();
    }
    const head = el('div', { class: 'apt-head', text: tr('Mirror the Mac with AirPlay, no app needed') });
    const steps = el('ol', { class: 'web-steps apt-steps' });
    const state = el('div', { class: 'apt-state' });
    const onBtn = UI.button(tr('Turn on Receive AirPlay'), () => P.call('set', { on: true }), 'small primary');
    const setBtn = UI.button(tr('AirPlay settings'), () => UI.go('airplay'), 'small');
    let card = null;
    const hide = UI.button(tr('Hide'), () => {
      gone = true;
      try { localStorage.setItem(KEY, '1'); } catch (_) {}
      card.hidden = true;
    }, 'small');
    card = el('div', { class: 'card apt', hidden: true }, [
      pic,
      el('div', { class: 'apt-body' }, [head, steps, state, el('div', { class: 'apt-actions' }, [onBtn, setBtn, hide])]),
    ]);
    let key = '';
    return {
      el: card,
      update(s) {
        const a = A(s);
        const peer = picked(s);
        card.hidden = gone || !a || !peer || peer.os !== 'mac';
        if (card.hidden) return;
        const name = a.name || me(s);
        const mac = peer.name || tr('the Mac');
        const live = a.session && a.session.mirroring !== false ? a.session.name : '';
        const k = [name, mac, !!a.on, live].join('|');
        if (k === key) return;
        key = k;
        steps.replaceChildren(
          el('li', { text: tr('On {mac}, open Control Center (top right of the menu bar) and click Screen Mirroring.', { mac }) }),
          el('li', { text: tr('Pick {name}. The Mac’s screen and its sound show in a window here.', { name }) }),
          el('li', { text: tr('Or choose Use As Separate Display there, for a second screen. Over Wi-Fi or a cable between the two.') }),
        );
        state.textContent = live
          ? tr('{device} is mirroring now.', { device: live })
          : a.on ? tr('Receive AirPlay is on: the Mac lists {name}.', { name }) : tr('Receive AirPlay is off, so the Mac doesn’t list this computer yet.');
        state.classList.toggle('on', !!a.on);
        onBtn.hidden = !!a.on;
      },
    };
  };

  // ---------------------------------------------------------------- the AirPlay card
  // On AirPlay & SMB (shared/ui-web.js, on a PC or Linux computer): the receiver's switch, where Screen
  // Mirroring is on the device, who mirrors now with Stop, the receiver's switches, and what plays here.
  // UI.airplayCard() → {els: [elements], update(state)}.
  UI.airplayCard = () => {
    const airSw = UI.switch((v) => P.call('set', { on: v }), { label: tr('Receive AirPlay') });
    const airRow = UI.row(tr('Receive AirPlay'), '', [airSw.el], { literalHint: true });
    const liveRow = UI.row(tr('Mirroring'), '', [UI.button(tr('Stop'), () => P.call('stop'), 'small')], { literalHint: true });
    const opt = (k, label) => UI.switch((v) => P.call('opt', { [k]: v }), { label });
    const musicSw = opt('music', tr('Music from apps'));
    const soundSw = opt('sound', tr('Mirroring sound'));
    const fullSw = opt('full', tr('Open full screen'));
    const optRows = [
      UI.row(tr('Music from apps'), tr('Spotify, Music, YouTube and other apps can play to this computer as a speaker, from their AirPlay button.'), [musicSw.el]),
      UI.row(tr('Mirroring sound'), tr('A mirrored screen’s sound from this computer’s speakers. Off: the picture only (the window’s Sound button mutes just that session).'), [soundSw.el]),
      UI.row(tr('Open full screen'), tr('The mirrored screen fills the display. Esc leaves full screen, F11 goes back.'), [fullSw.el]),
    ];
    const airErr = el('div', { class: 'note warn', hidden: true, attrs: { role: 'status' } });
    // Where Screen Mirroring is on the iPhone or iPad, right under the switch.
    const guide = UI.mirrorGuide ? UI.mirrorGuide() : null;
    const airCard = UI.card(tr('AirPlay'), [airRow, ...(guide ? [guide.el] : []), liveRow, ...optRows]);
    const playing = UI.airplayPlaying();
    return {
      els: [playing.el, airErr, airCard],
      update(s) {
        airCard.hidden = !A(s); // the plugin off (Plugins): gone
        if (!A(s)) { playing.update(s); airErr.hidden = true; return; }
        const a = A(s) || {};
        if (guide) guide.target(a.name || me(s));
        airSw.set(!!a.on);
        airRow.setHint(a.on
          ? tr('On iPhone or iPad: Control Center › Screen Mirroring › {name}. The screen and its sound show in a window here.', { name: a.name || me(s) })
          : tr('Shows an iPhone’s, iPad’s or Mac’s screen here with Screen Mirroring, for anyone on the same network.'));
        musicSw.set(a.music !== false);
        soundSw.set(a.sound !== false);
        fullSw.set(a.full === true);
        for (const r of optRows) r.hidden = !a.on;
        liveRow.hidden = !a.session;
        if (a.session) {
          liveRow.label.textContent = a.session.mirroring === false ? tr('Playing') : tr('Mirroring');
          const VIA = { ethernet: tr('over Ethernet'), wifi: tr('over Wi-Fi') };
          const via = VIA[a.session.via] ? ', ' + VIA[a.session.via] : '';
          liveRow.setHint(tr('{name} · since {when}', { name: a.session.name, when: new Date(a.session.since).toLocaleTimeString() }) + via);
        }
        playing.update(s);
        airErr.hidden = !a.error;
        airErr.textContent = a.error ? tr('AirPlay couldn’t start: {why}', { why: a.error }) : '';
      },
    };
  };

  // Music an iPhone, iPad or Mac plays here over AirPlay (./viewer.js: this plugin's state
  // .session.now): its art, title, artist and album, where it is, Previous, Play/Pause and Next (sent
  // back to the device) and Stop. On the Audio and Overview pages, only while it plays.
  // UI.airplayPlaying() → {el, update(state)}.
  UI.airplayPlaying = () => {
    const t = (...args) => typeof I18n === 'undefined' ? args[0] : I18n.t(...args);
    const { el } = UI;
    const call = (a) => P.call('ctl', { a });
    const svg = (d) => {
      const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      s.setAttribute('viewBox', '0 0 20 20');
      s.innerHTML = d;
      return s;
    };
    const PLAY = '<path d="M6.5 4.5v11l9-5.5z"/>';
    const PAUSE = '<path d="M6 4.5h2.5v11H6z M11.5 4.5H14v11h-2.5z"/>';
    const ctl = (a, d, label) => {
      const b = el('button', { class: 'np-btn', title: label, attrs: { 'aria-label': label } }, [svg(d)]);
      b.onclick = () => call(a);
      return b;
    };
    const art = el('div', { class: 'np-art', attrs: { 'aria-hidden': 'true' } });
    const title = el('div', { class: 'np-title' });
    const sub = el('div', { class: 'np-sub' });
    const from = el('div', { class: 'np-sub' });
    const prev = ctl('prev', '<path d="M5 4.5v11 M15.5 4.5v11L7 10z"/>', t('Previous'));
    const play = ctl('toggle', PLAY, t('Play'));
    const next = ctl('next', '<path d="M15 4.5v11 M4.5 4.5v11L13 10z"/>', t('Next'));
    const stop = ctl('stop', '<rect x="5" y="5" width="10" height="10" rx="1.5"/>', t('Stop'));
    const bar = el('div', { class: 'np-bar', attrs: { 'aria-hidden': 'true' } }, [el('div', { class: 'np-fill' })]); // the time says it
    const time = el('div', { class: 'np-time' });
    const box = el('div', { class: 'np' }, [
      art,
      el('div', { class: 'np-main' }, [title, sub, from, el('div', { class: 'np-pos' }, [bar, time])]),
      el('div', { class: 'np-ctl' }, [prev, play, next, stop]),
    ]);
    const card = el('div', { class: 'card dv-media', hidden: true }, [box]);

    let now = null;
    let lastArt = null;
    const clock = (sec) => { const s = Math.max(0, Math.round(sec)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
    const tick = () => {
      if (!now || card.hidden) return;
      const d = now.duration;
      const p = Math.min(d || Infinity, Math.max(0, now.playing ? now.position + (Date.now() - now.at) / 1000 : now.position));
      bar.hidden = time.hidden = !(d > 0);
      bar.firstChild.style.width = d > 0 ? (100 * p / d).toFixed(1) + '%' : '0';
      time.textContent = clock(p) + ' / ' + clock(d);
    };
    setInterval(tick, 1000);

    return {
      el: card,
      update(s) {
        const a = A(s);
        const ses = a && a.session;
        now = ses && ses.now ? ses.now : null;
        card.hidden = !now;
        if (!now) return;
        if (now.art !== lastArt) {
          lastArt = now.art;
          art.style.backgroundImage = now.art ? `url("${now.art}")` : '';
          art.classList.toggle('none', !now.art);
        }
        title.textContent = now.title || t('AirPlay');
        sub.textContent = [now.artist, now.album].filter(Boolean).join(', ');
        sub.hidden = !sub.textContent;
        from.textContent = t('AirPlay from {device}', { device: ses.name });
        play.replaceChildren(svg(now.playing ? PAUSE : PLAY));
        play.title = now.playing ? t('Pause') : t('Play');
        play.setAttribute('aria-label', play.title);
        for (const b of [prev, play, next]) b.disabled = !now.control;
        tick();
      },
    };
  };
})();
