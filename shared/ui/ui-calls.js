// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls page (Mac, PC and Linux): the phone's calls here — the one going on, calling a name or a
// number, the sound over Bluetooth (this computer as the phone's headset) and the call history.
'use strict';

(() => {
  const searchText = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

  // Recents | Contacts, one at a time, on the left of the dialer: { el, update({recents, contacts}) }.
  const lists = (recentCard, contactsCard) => {
    const seg = UI.segmented([{ value: 'recents', label: tr('Recents') }, { value: 'contacts', label: tr('Contacts') }], (v) => { which = v; paint(); });
    seg.el.classList.add('cl-tabs');
    const panes = { recents: el0([recentCard]), contacts: el0([contactsCard]) };
    let which = 'recents';
    let have = { recents: true, contacts: true };
    const box = UI.el('div', { class: 'cl-lists' }, [seg.el, panes.recents, panes.contacts]);
    function paint() {
      const both = have.recents && have.contacts;
      const now = both ? which : have.contacts ? 'contacts' : 'recents';
      seg.el.hidden = !both;
      box.classList.toggle('one', !both);
      seg.set(now);
      for (const [k, p] of Object.entries(panes)) p.hidden = k !== now;
    }
    paint();
    return { el: box, update(h) { have = h; paint(); } };
  };
  const el0 = (kids) => UI.el('div', { class: 'cl-pane' }, kids);

  const audioStatus = (a) => {
    if (!window.I18n || window.I18n.locale === 'en' || !a.ui) return tr(a.message || '');
    const u = a.ui;
    const phone = u.phoneName || tr('the phone');
    const target = u.targetName || tr('the phone');
    switch (a.state) {
      case 'starting': return tr('Starting…');
      case 'off': return tr('Off');
      case 'unavailable': return tr(u.error || 'Bluetooth is off on this PC');
      case 'needs-pair': return tr('Not paired with {phone} over classic Bluetooth: pair them in Bluetooth settings, as below', { phone });
      case 'choose': return tr('Which one is {phone}? Pick it, or pair it below if it isn’t there', { phone });
      case 'connecting': return tr('Connecting to {phone}…', { phone: target });
      case 'ready': return tr(u.local ? 'Connected to {phone} over Bluetooth: calls play on this PC'
        : 'Connected to {phone}, but calls stay on the phone while a Bluetooth headset is connected to this PC: Windows plays calls only through wired or built-in speakers and a microphone, with no Bluetooth headset connected', { phone: target });
      case 'failed':
        if (u.denied) return u.denial === 'unregistered' ? tr('Windows keeps {phone}’s calls for another app: Forget it below and pair it again', { phone })
          : u.denial === 'privacy' ? tr('Windows’ privacy settings keep calls from TwinDesk: allow it in Settings › Privacy & security › Phone calls, then Connect') : u.error || '';
        const error = u.error && u.error !== 'stopped' ? u.error : '';
        return tr(u.retrying
          ? error ? 'Couldn’t reach {phone} over Bluetooth ({error}). Trying again soon' : 'Couldn’t reach {phone} over Bluetooth. Trying again soon'
          : error ? 'Couldn’t reach {phone} over Bluetooth ({error}). Click Connect to try again' : 'Couldn’t reach {phone} over Bluetooth. Click Connect to try again', { phone: target, error });
      default: return tr(a.message || '');
    }
  };
  // Little pictures for the calls' sound setup, drawn from a few shapes so they follow the theme.
  const P = {
    phone: (x) => `<rect x="${x}" y="8" width="30" height="54" rx="6"/><path d="M${x + 12} 57h6"/>`,
    pc: (x) => `<rect x="${x}" y="14" width="58" height="38" rx="4"/><path d="M${x - 6} 58h70"/>`,
    bt: (x, y) => `<path class="a" d="M${x - 6} ${y - 6}l12 12-6 6v-24l6 6-12 12"/>`,
    toggle: (x, y) => `<rect class="f" x="${x}" y="${y}" width="18" height="10" rx="5"/><circle class="k" cx="${x + 13}" cy="${y + 5}" r="3"/>`,
    code: (x, y) => [0, 5, 10].map((d) => `<circle class="f" cx="${x + d}" cy="${y}" r="1.7"/>`).join(''),
    speaker: (x, y) => `<path class="a" d="M${x} ${y - 3}h4l5-5v16l-5-5h-4z M${x + 13} ${y - 5}q4 5 0 10"/>`,
    mic: (x, y) => `<path class="a" d="M${x} ${y - 7}a3 3 0 0 1 3 3v4a3 3 0 0 1-6 0v-4a3 3 0 0 1 3-3z M${x - 6} ${y}a6 6 0 0 0 12 0 M${x} ${y + 6}v3"/>`,
  };
  const PICTURES = {
    bt: P.phone(14) + P.bt(66, 35) + P.pc(92),
    link: P.phone(14) + '<path class="a" d="M52 28h28m-5-5l5 5-5 5 M80 42H52m5-5l-5 5 5 5"/>' + P.pc(92),
    btPhone: P.phone(65) + P.bt(74, 28) + P.toggle(71, 42),
    btPc: P.pc(51) + P.bt(66, 33) + '<path class="a" d="M88 27v12 M82 33h12"/>',
    btCode: P.phone(14) + P.code(24, 34) + '<path class="a" d="M58 35l6 6 12-13"/>' + P.pc(92) + P.code(116, 33),
    linkOn: P.phone(20) + '<path class="a" d="M31 25l-5 5 5 5 M39 25l5 5-5 5"/>' + P.toggle(26, 42) + '<path d="M50 35h20" stroke-dasharray="3 4"/><path class="a" d="M76 29h14v12h-14z M90 32h6 M90 38h6"/>',
    linkCall: P.pc(51) + P.speaker(60, 33) + P.mic(95, 32),
  };
  const picture = (name) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 160 70');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'call-pic');
    s.innerHTML = PICTURES[name]; // our own shapes above
    return s;
  };
  const pictured = (name, row) => { row.prepend(picture(name)); return row; };

  const audioPairHow = (a) => window.I18n && window.I18n.locale !== 'en' && a && a.ui
    ? tr('In Settings › Bluetooth & devices: Add device › Bluetooth, then pick {phone} (the one with a phone icon)', { phone: a.ui.phoneName || tr('the phone') })
    : tr((a && a.pairHow) || '');

// Back up contacts (shared/contacts-backup.js), in the page's settings: all the phone's contacts in one .vcf
// file here, now or once a day. Nothing is loaded before the card is seen, unless once a day is on.
function contactsBackupCard() {
  const act = (a, more) => UI.api.hub({ do: 'contacts', a, ...more });
  const now = UI.button(tr('Back up now'), () => act('now'), 'small');
  const show = UI.button(tr('Show in folder'), () => act('reveal'), 'small');
  const folder = UI.button(tr('Choose folder…'), () => act('folder'), 'small');
  const auto = UI.switch((v) => act('auto', { on: v }), { label: tr('Once a day while connected') });
  const row = UI.row(tr('Back up contacts'), '', [show, folder, now], { literalHint: true });
  const card = UI.card(tr('Contacts'), [row, UI.row(tr('Once a day while connected'), '', [auto])]);
  const line = (c) => {
    if (c.running) return c.running.total ? tr('Backing up {done} of {total}…', { done: c.running.done, total: c.running.total }) : tr('Backing up…');
    if (c.cant) return tr(c.cant);
    if (c.error) return tr(c.error);
    if (!c.last) return tr('One vCard file with all its contacts, in {folder}', { folder: c.folder });
    const at = new Date(c.last.at).toLocaleString(I18n.locale, { dateStyle: 'medium', timeStyle: 'short' });
    return tr('{count} contacts in {file}, {when}', { count: c.last.count, file: c.last.file, when: at }) + (c.last.kept ? `. ${tr('Far fewer than before, so the older copy is kept: {file}', { file: c.last.kept })}` : '');
  };
  // Seen (the page's settings opened): asked for then.
  let c = null;
  let seen = false;
  const load = () => { if (seen && c && !c.loaded) act('load'); };
  new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; load(); }).observe(card);
  return {
    el: card,
    update(s) {
      const had = !!(c && c.loaded);
      c = (s.hub && s.hub.contacts) || null;
      card.hidden = !c;
      if (!c) return;
      if (had && !c.loaded) load(); // another phone meanwhile
      now.disabled = !c.loaded || !!c.running || !!c.cant;
      show.hidden = !(c.last && c.last.file);
      folder.disabled = !c.loaded || !!c.running;
      auto.set(!!c.auto);
      auto.disable(!c.loaded);
      row.setHint(c.loaded ? line(c) : '');
    },
  };
}

const KEYS = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'], ['*', ''], ['0', '+'], ['#', '']];

// The call going on, with its buttons: on this page, and on the phone's Home (shared/ui/ui-live-cards.js).
// src: another phone's call: {hub(): as state.hub, send(what)} (an iPhone's, below).
UI.callNow = (title = tr('Now'), src = null) => {
  const { el, api } = UI;
  const hub = () => (src ? src.hub() : UI.state.hub);
  const tell = (m) => (src ? src.send(m) : api.hub(m));
  // Where the call's sound is: over TwinDesk's connection (h.link) or Bluetooth (h.audio).
  const here = (h) => !!(h && ((h.link && h.link.state === 'on') || (h.audio && h.audio.state === 'ready' && h.audio.here)));
  const avatarSlot = el('span');
  const who = el('span', { class: 'label', attrs: { 'data-literal': '' } });
  const sub = el('span', { class: 'hint', attrs: { 'data-literal': '' } });
  const act = (a, extra = {}) => tell({ do: 'call', a, ...extra });
  const answer = UI.btnIcon(UI.button(tr('Answer'), () => act('answer'), 'primary'), 'call');
  const decline = UI.btnIcon(UI.button(tr('Decline'), () => act('end'), 'danger'), 'hangup');
  const mute = UI.button(tr('Mute'), () => act('mute', { on: !(hub() && hub().muted) }));
  const where = UI.button(tr('Sound here'), () => tell({ do: 'audio', a: here(hub()) ? 'phone' : 'here' }));
  const end = UI.btnIcon(UI.button(tr('End'), () => act('end'), 'danger'), 'hangup');
  // What the phone app can do on the call (call.state can): Silence while it rings; Hold and the
  // keypad once the phone allowed TwinDesk the calls themselves (over wireless debugging, once).
  const silence = UI.button(tr('Silence'), () => act('silence'));
  const hold = UI.button(tr('Hold'), () => act('hold', { on: !(hub() && hub().call && hub().call.held) }));
  const tonesBtn = UI.button(tr('Keypad'), () => { tones.hidden = !tones.hidden; tonesBtn.classList.toggle('on', !tones.hidden); });
  UI.btnIcon(tonesBtn, 'keypad');
  const sent = el('div', { class: 'hint hub-tones-sent', attrs: { 'data-literal': '' } });
  const tones = el('div', { hidden: true }, [sent, el('div', { class: 'hub-keypad' }, KEYS.map(([k, s]) => {
    const b = el('button', { class: 'hub-key', attrs: { 'aria-label': k } }, [el('span', { text: k }), el('small', { text: s })]);
    b.onclick = () => { act('dtmf', { key: k }); sent.textContent = (sent.textContent + k).slice(-24); };
    return b;
  }))]);
  const nowRow = el('div', { class: 'row hub-call' }, [avatarSlot, el('div', { class: 'text' }, [who, sub]), el('div', { class: 'controls' }, [silence, mute, hold, tonesBtn, where, decline, end, answer])]);
  const note = el('div', { class: 'hint', hidden: true, attrs: { 'data-literal': '' } });
  const nowCard = UI.card(title, [nowRow, note, tones]);
  return {
    el: nowCard,
    update(h) {
      const c = h.call;
      nowCard.hidden = !c;
      if (c) {
        avatarSlot.replaceChildren(UI.avatar(c.name || c.number, c.photo));
        who.textContent = c.name || c.number || tr('Unknown number');
        const l = h.link;
        const via = !!(l && (l.via || ['on', 'starting'].includes(l.state)) && h.callAudio);
        const bt = via || (h.audio && h.audio.state === 'ready');
        note.hidden = !(via && c.state !== 'ringing' && l.state === 'failed');
        if (!note.hidden) note.textContent = tr('{reason}. The call’s sound is on {phone}', { reason: tr(l.error), phone: h.name || tr('your phone') });
        sub.textContent = c.app ? (c.state === 'ringing' ? tr('Incoming {app} call', { app: c.app }) : tr('{app} call · {time}', { app: c.app, time: UI.duration((Date.now() - c.since) / 1000) }))
          : c.state === 'ringing' ? c.name && c.number ? tr('Incoming call · {number}', { number: c.number }) : tr('Incoming call')
          : tr(bt ? (here(h) ? '{state} · {duration} · Sound here' : '{state} · {duration} · Sound on the phone') : '{state} · {duration}', { state: tr(c.dir === 'out' ? 'Calling' : 'On a call'), duration: UI.duration((Date.now() - c.since) / 1000) });
        const ringing = c.state === 'ringing';
        answer.hidden = !ringing;
        decline.hidden = !ringing;
        end.hidden = ringing;
        mute.hidden = ringing;
        UI.btnIcon(mute, h.muted ? 'mic' : 'micOff', h.muted ? tr('Unmute') : tr('Mute'));
        where.hidden = ringing || !bt || (!via && h.audio.canMove === false);
        where.disabled = via && l.state === 'starting';
        UI.btnIcon(where, 'sound', where.disabled ? tr('Starting…') : here(h) ? tr('Sound on the phone') : tr('Sound here'));
        const can = c.can || [];
        silence.hidden = !ringing || !can.includes('silence');
        silence.disabled = !!c.silenced;
        UI.btnIcon(silence, 'silence', c.silenced ? tr('Silenced') : tr('Silence'));
        hold.hidden = ringing || !can.includes('hold');
        UI.btnIcon(hold, c.held ? 'resume' : 'hold', c.held ? tr('Resume') : tr('Hold'));
        tonesBtn.hidden = ringing || !can.includes('dtmf');
        if (tonesBtn.hidden) { tones.hidden = true; tonesBtn.classList.remove('on'); }
      } else {
        tones.hidden = true;
        tonesBtn.classList.remove('on');
        sent.textContent = '';
      }
    },
  };
};

UI.tab({
  id: 'calls',
  group: 'Phone',
  order: 5,
  title: tr('Calls'),
  icon: 'call',
  color: 'linear-gradient(#5ee07a, #30b94d)',
  desc: tr('Answer and make your phone’s calls here.'),
  for: ['android'], // an iPhone's: ios-calls, below
  master: { get: (s) => !!(s.hub && s.hub.calls), set: (v) => UI.api.hub({ do: 'set', what: 'calls', on: v }) },
  badge: (s) => (s.hub && s.hub.call ? 'warn' : s.hub && s.hub.calls ? 'on' : ''),
  build(body, page) {
    const { el, api } = UI;
    const top = UI.hubTop('calls');

    const now = UI.callNow(); // the call going on
    const nowCard = now.el;
    const act = (a, extra = {}) => api.hub({ do: 'call', a, ...extra });

    const empty = (text, icon) => el('div', { class: 'hub-empty' }, text ? [UI.lineIcon(icon), el('span', { text })] : []);

    // Call a number: typed, or on the keypad; the contacts it matches show under it.
    const number = el('input', { type: 'tel', class: 'hub-input hub-number', placeholder: tr('Enter a number'), spellcheck: false, autocomplete: 'off', attrs: { 'aria-label': tr('Number') } });
    const callBtn = UI.button(tr('Call'), () => dial(number.value), 'primary cl-call');
    // Two SIMs or more: which one the call goes out on ('' is the phone's default).
    const simPick = UI.select([{ value: '', label: tr('Default SIM') }], () => {});
    simPick.el.setAttribute('aria-label', tr('SIM'));
    const pad = el('div', { class: 'hub-keypad' }, KEYS.map(([k, sub]) => {
      const b = el('button', { class: 'hub-key', attrs: { 'aria-label': k } }, [el('span', { text: k }), el('small', { text: sub })]);
      b.onclick = () => key(k);
      return b;
    }));
    const eraseBtn = el('button', { class: 'cl-erase', title: tr('Delete'), attrs: { 'aria-label': tr('Delete') } }, [UI.lineIcon('erase')]);
    eraseBtn.onclick = () => { number.value = number.value.slice(0, -1); typed(); number.focus(); };
    const matches = el('div', { class: 'hub-list' });
    // A code (*#06#, call forwarding…) isn't dialed from here: the phone's dialer opens with it.
    const onPhone = el('div', { class: 'hint', hidden: true, text: tr('The code is in the phone’s dialer: tap Call there to run it.') });
    const dialCard = UI.card(tr('Call'), [el('div', { class: 'cl-dial' }, [el('div', { class: 'cl-num' }, [number, eraseBtn]), matches, simPick.el, pad, callBtn, onPhone])]);
    dialCard.classList.add('cl-dialer');
    UI.hubOn('call.done', (m) => {
      if (m.a !== 'dial') return;
      onPhone.hidden = !m.onPhone;
      if (m.onPhone) setTimeout(() => { onPhone.hidden = true; }, 15000);
    });
    const digits = (v) => String(v || '').replace(/[^\d+]/g, '');
    // Typed digits in a saved number, the trunk 0 aside (0771… finds +94 771…).
    const has = (n, d) => { const x = digits(n); const local = d.replace(/^0+/, ''); return x.includes(d) || (local.length >= 3 && x.includes(local)); };
    const isNumber = (v) => /^[\d\s()+*#.,;-]+$/.test(v.trim()) && /\d|[*#]/.test(v);
    const dial = (n) => {
      const v = String(n || '').trim();
      if (!isNumber(v)) return;
      act('dial', { number: v, sim: simPick.el.value || undefined });
      number.value = '';
      typed();
    };
    const key = (k) => {
      number.value += k;
      typed();
      number.focus();
    };
    const typed = () => {
      const v = number.value.trim();
      callBtn.disabled = !isNumber(v);
      eraseBtn.hidden = !number.value;
      const d = digits(v).replace(/^\+/, '');
      const hits = d.length >= 3 ? contacts.filter((p) => p.numbers.some((x) => has(x.n, d))).slice(0, 4) : [];
      matches.replaceChildren(...hits.map((p) => contactRow(p, d)));
    };
    number.oninput = typed;
    number.onkeydown = (e) => { if (e.key === 'Enter') dial(number.value); };
    callBtn.disabled = eraseBtn.hidden = true;

    // The phone's contacts: all of them, searched here.
    let contacts = []; // [{name, starred, numbers: [{n, label}]}]
    let contactsLoaded = false;
    let shownContacts = 60;
    const search = el('input', { type: 'search', class: 'hub-input hub-grow', placeholder: tr('Search contacts'), spellcheck: false, attrs: { 'aria-label': tr('Search contacts') } });
    const contactList = el('div', { class: 'hub-list hub-scroll' });
    const moreContacts = UI.button(tr('Show more'), () => { shownContacts += 100; showContacts(); }, 'small');
    const loadContacts = () => { contactsLoaded = true; UI.hubAsk({ t: 'contacts', q: '' }); };
    const contactsCard = UI.card(tr('Contacts'), [el('div', { class: 'row hub-dial' }, [search]), contactList, el('div', { class: 'hub-more' }, [moreContacts])],
      { actions: [UI.button(tr('Refresh'), loadContacts, 'small grow')] });
    // A contact with a Call button; with several numbers, which one (the one matching `d` first).
    const contactRow = (p, d = '') => {
      const nums = p.numbers;
      const first = (d && nums.find((x) => has(x.n, d))) || nums[0];
      const line = (x) => `${x.label ? `${x.label}, ` : ''}${x.n}`;
      let pick = null;
      if (nums.length > 1) {
        pick = UI.select(nums.map((x) => ({ value: x.n, label: line(x) })), () => {});
        pick.set(first.n);
      }
      const r = UI.row(p.name, nums.length > 1 ? tr('{count} numbers', { count: nums.length }) : line(first),
        [pick && pick.el, UI.button(tr('Call'), () => dial(pick ? pick.el.value : first.n), 'small grow')].filter(Boolean), { literal: true });
      if (p.starred) r.label.classList.add('hub-starred');
      r.prepend(UI.avatar(p.name));
      return r;
    };
    const showContacts = () => {
      const q = searchText(search.value.trim());
      const d = digits(q).replace(/^\+/, '');
      const list = !q ? contacts : contacts.filter((p) => searchText(p.name).includes(q) || (d.length >= 2 && p.numbers.some((x) => has(x.n, d))));
      contactList.replaceChildren(...list.slice(0, shownContacts).map((p) => contactRow(p, d.length >= 2 ? d : '')));
      if (!list.length) contactList.append(empty(!contactsLoaded ? '' : q ? tr('No contacts match') : contacts.length ? '' : tr('No contacts on the phone'), 'person'));
      moreContacts.hidden = list.length <= shownContacts;
    };
    let searchTimer = 0;
    search.oninput = () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
 shownContacts = 60; showContacts(); }, 120);
    };
    UI.hubOn('contacts', (m) => {
      if (m.q) return; // only the whole list is asked for
      contacts = (m.items || []).filter((p) => p && Array.isArray(p.numbers) && p.numbers.length)
        .map((p) => ({ name: String(p.name || p.numbers[0].n), starred: !!p.starred, numbers: p.numbers.filter((x) => x && x.n).map((x) => ({ n: String(x.n), label: String(x.label || '') })) }))
        .sort((a, b) => (b.starred - a.starred) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
      showContacts();
      typed();
    });

    // The sound over Bluetooth: this computer as the phone's headset.
    const audioSw = UI.switch((v) => api.hub({ do: 'opt', callAudio: v }), { label: tr('Talk and listen on this computer') });
    const audioRow = UI.row(tr('Talk and listen on {me}'), '', [audioSw]);
    const retryBtn = UI.button(tr('Connect'), () => api.hub({ do: 'audio', a: 'connect' }));
    // Which paired Bluetooth device the phone is, when its name didn't say (or to change it).
    const which = UI.select([], (id) => id && api.hub({ do: 'opt', btDevice: id }));
    which.el.setAttribute('aria-label', tr('Which phone'));
    const statusRow = UI.row(tr('Bluetooth'), '', [which.el, retryBtn], { literal: true });
    // What plays here: paused while a call rings or is under way, played again after (shared/callpause.js).
    const pauseSw = UI.switch((v) => api.hub({ do: 'opt', callPause: v }), { label: tr('Pause what plays here during calls') });
    const pauseRow = UI.row(tr('Pause what plays here during calls'), tr('Music and videos on {me} pause when a call comes in and play again when it ends'), [pauseSw]);
    // Which way the sound comes: Bluetooth while it's connected and TwinDesk's connection otherwise, or the
    // one picked. A Mac in one-to-one has only the connection.
    const pickVia = (v) => api.hub({ do: 'opt', callVia: v });
    const viaAll = UI.segmented([{ value: 'auto', label: tr('Automatic') }, { value: 'bt', label: tr('Bluetooth') }, { value: 'link', label: tr('TwinDesk’s connection') }], pickVia);
    const viaMac = UI.segmented([{ value: 'auto', label: tr('TwinDesk’s connection') }, { value: 'bt', label: tr('The phone') }], pickVia); // no calls over Bluetooth here
    for (const x of [viaAll, viaMac]) x.el.setAttribute('aria-label', tr('Call sound through'));
    const viaRow = UI.row(tr('Call sound through'), '', [viaAll.el, viaMac.el]);
    const ringSw = UI.switch((v) => api.hub({ do: 'opt', callRing: v }), { label: tr('Ring this computer') });
    const ringRow = UI.row(tr('Ring this computer'), tr('Works without a microphone: answer here and talk on the phone'), [ringSw]);
    const soundCard = UI.card(tr('Sound'), [ringRow, audioRow, viaRow, pauseRow]);

    // A game's or a chat app's voice chat: the phone tells of no call then, so it's looked for by a click.
    const findBtn = UI.button(tr('Find voice chats'), () => api.hub({ do: 'chat', a: 'find' }), 'small');
    const chatList = el('div', { class: 'hub-list' });
    const chatRow = UI.row(tr('Voice chats in apps and games'), '', [findBtn], { literalHint: true });
    const chatCard = UI.card(tr('Voice chats'), [chatRow, chatList]);
    let chatKey = '';
    const showChats = (h) => {
      const l = h.link;
      chatCard.hidden = !h.calls || !l;
      if (chatCard.hidden) return;
      const c = l.chats;
      findBtn.disabled = !l.can || !!(c && c.busy);
      const on = l.app && ['on', 'starting'].includes(l.state) ? l.app : '';
      chatRow.setHint(!l.can ? tr('Needs wireless debugging or a USB cable (Connection)') : c && c.busy ? tr('Looking…') : c && c.error ? tr(c.error)
        : c && !c.items.length && !on ? tr('No app is in a voice chat now') : tr('Hear one here and talk through this computer’s microphone. Android 13 or later'));
      const items = (c && c.items) || [];
      const k = JSON.stringify([items, on, l.state, l.error, l.app]);
      if (k === chatKey) return;
      chatKey = k;
      const rows = on && !items.some((x) => x.pkg === on) ? [{ pkg: on, name: on }, ...items] : items;
      chatList.replaceChildren(...rows.map((x) => UI.row(x.name, l.app === x.pkg && l.state === 'failed' ? tr(l.error) : on === x.pkg && l.state === 'on' ? tr('Sound here') : '',
        [UI.button(on === x.pkg ? l.state === 'starting' ? tr('Starting…') : tr('Back to the phone') : tr('Sound here'), () => api.hub({ do: 'chat', a: on === x.pkg ? 'phone' : 'here', pkg: x.pkg }), 'small')], { literal: true })));
    };

    // Setting it up: the person pairs the two in the systems' own Bluetooth settings, over classic
    // Bluetooth (what a call goes through); TwinDesk doesn't pair them itself, only says how, and
    // connects once they are. Forget at the bottom: both forget each other, classic and LE.
    const settingsBtn = UI.button(tr('Open Bluetooth settings'), () => api.hub({ do: 'audio', a: 'settings' }), 'small primary');
    const step1 = pictured('btPhone', UI.row('', '', [], { literal: true }));
    const step2 = pictured('btPc', UI.row('', '', [settingsBtn], { literal: true }));
    const step3 = pictured('btCode', UI.row(tr('3. Confirm the code on both'), '', [], { literal: true }));
    const pairedRow = UI.row('', '', [], { literal: true });
    const forgetBtn = UI.button(tr('Forget'), () => {
      if (forgetBtn.dataset.sure !== '1') { forgetBtn.dataset.sure = '1'; forgetBtn.textContent = tr('Forget?'); forgetBtn.classList.add('danger'); return; }
      unsure();
      api.hub({ do: 'audio', a: 'forget' });
    }, 'small');
    const unsure = () => { forgetBtn.dataset.sure = ''; forgetBtn.textContent = tr('Forget'); forgetBtn.classList.remove('danger'); };
    const forgetRow = UI.row(tr('Forget'), '', [forgetBtn], { literal: true });
    const btHead = pictured('bt', UI.row(tr('Recommended'), tr('For every call, once the two are paired'), []));
    const setupCard = UI.card(tr('Bluetooth'), [btHead, statusRow, step1, step2, step3, pairedRow, forgetRow]);
    // The other way: TwinDesk's own connection.
    const linkHead = pictured('link', UI.row(tr('Without Bluetooth'), tr('Android 13 or later, over wireless debugging or a USB cable. Some phones keep the phone line’s sound to themselves'), []));
    const link1 = pictured('linkOn', UI.row(tr('1. Turn on wireless debugging, or connect a USB cable'), '', [UI.button(tr('Open Connection'), () => UI.go('connection'), 'small')]));
    const link2 = pictured('linkCall', UI.row(tr('2. Answer or call from {me}'), tr('The sound comes here by itself. Sound here and Sound on the phone move it'), []));
    const linkCard = UI.card(tr('TwinDesk’s connection'), [linkHead, link1, link2]);
    // While calls have no way here yet: a card on top says so, and goes to the settings above. Not now: never again.
    const ASKED = 'td.calls.soundAsked';
    let notNow = (() => { try { return !!localStorage.getItem(ASKED); } catch (_) { return false; } })();
    const askIc = el('span', { class: 'call-ask-ic', attrs: { 'aria-hidden': 'true' } }, [UI.icon('call')]);
    if (UI.glassIcon) UI.glassIcon(askIc, 'linear-gradient(#5ee07a, #30b94d)', 'call');
    const askTitle = el('b');
    const askText = el('span', { class: 'hint', attrs: { 'data-literal': '' } });
    const askCard = el('div', { class: 'card call-ask', hidden: true }, [askIc, el('div', { class: 'text' }, [askTitle, askText]),
      el('div', { class: 'call-ask-do' }, [
        UI.button(tr('Not now'), () => { notNow = true; askCard.hidden = true; try { localStorage.setItem(ASKED, '1'); } catch (_) { /* this time only */ } }),
        UI.button(tr('Set up sound'), () => { showSettings(true); const to = UI.state.hub.canAudio ? setupCard : linkCard; (to.el || to).scrollIntoView({ block: 'start' }); }, 'primary'),
      ])]);
    const askSound = (s, h, on) => {
      askCard.hidden = !on || notNow;
      if (askCard.hidden) return;
      askTitle.textContent = tr('Enable sound on {me}', { me: UI.fill('{me}') });
      askText.textContent = h.canAudio ? tr('Hear calls here and talk through this computer’s microphone. Bluetooth is the usual way: pair {phone} once. TwinDesk’s connection works without it.', { phone: UI.phoneName(s) })
        : tr('Hear calls here and talk through this computer’s microphone, over TwinDesk’s connection.');
    };
    // The Microsoft Store's build has no calls' sound here (windows/storepkg.js): it says so instead.
    const storeRow = UI.row(tr('Not in the Microsoft Store version'), '', [], { literal: true });
    const storeCard = UI.card(tr('Sound'), [storeRow]);
    // Back in this window from pairing (Settings, or the phone): connected at once when they are.
    window.addEventListener('focus', () => {
      const a = UI.state && UI.state.hub && UI.state.hub.audio;
      if (a && ['needs-pair', 'choose'].includes(a.state)) api.hub({ do: 'audio', a: 'check' });
    });

    // The call history.
    const recent = el('div', { class: 'hub-list hub-scroll' });
    const reload = UI.button(tr('Refresh'), () => UI.hubAsk({ t: 'call.log', n: 100 }), 'small grow');
    const recentCard = UI.card(tr('Recent'), [recent], { actions: [reload] });
    const TYPE = { in: tr('Incoming'), out: tr('Outgoing'), missed: tr('Missed'), rejected: tr('Declined'), blocked: tr('Blocked'), voicemail: tr('Voicemail') };
    UI.hubOn('call.log', (m) => {
      recent.replaceChildren(...(m.items || []).map((c) => {
        const r = UI.row(c.name || c.number || tr('Unknown number'), `${TYPE[c.type] || ''}${c.dur && c.type !== 'missed' ? `, ${UI.duration(c.dur)}` : ''}, ${UI.clock(c.at)}`,
          c.number ? [UI.button(tr('Call'), () => dial(c.number), 'small grow')] : [], { literal: true });
        if (c.type === 'missed' || c.type === 'rejected') r.label.classList.add('hub-missed');
        r.querySelector('.hint').prepend(UI.lineIcon(c.type === 'out' ? 'callOut' : c.type === 'missed' || c.type === 'rejected' ? 'callMissed' : 'callIn'));
        r.prepend(UI.avatar(c.name || c.number));
        return r;
      }));
      if (!recent.children.length) recent.append(empty(m.items ? tr('No calls yet') : '', 'call'));
    });

    // As Notifications and Messages: the calls themselves here, their settings (Sound, Bluetooth setup) behind
    // the gear at the top right; Back returns.
    const backup = contactsBackupCard();
    const sides = lists(recentCard, contactsCard);
    const callsMain = el('div', { class: 'calls-main' }, [el('div', {}, [askCard, nowCard]), sides.el, dialCard]);
    const callsSettings = el('div', { class: 'msg-settings', hidden: true }, [soundCard, setupCard, linkCard, chatCard, storeCard, backup.el]);
    let gearBar = null; // the gear's row: hidden while the settings are open (Back is there)
    const showSettings = (on) => { callsSettings.hidden = !on; callsMain.hidden = on; if (gearBar) gearBar.hidden = on; };
    if (UI.gearButton) {
      gearBar = UI.headGear(body, UI.gearButton(() => showSettings(true)));
      body.append(top.el, callsMain, callsSettings);
      callsSettings.prepend(el('div', { class: 'feed-back' }, [UI.button(tr('Back'), () => showSettings(false), 'small')]));
    } else body.append(top.el, nowCard, dialCard, recentCard, contactsCard, soundCard, setupCard, linkCard, chatCard, storeCard, backup.el);

    let loaded = false;
    let hadCall = false;
    const canContacts = (s) => UI.hubReady(s, 'calls') && !(s.hub.perm.calls.missing || []).includes('contacts');
    let loadedAt = 0;
    const load = () => {
      loaded = true;
      if (Date.now() - loadedAt < 2000) return; // shown and rendered at once: asked once
      loadedAt = Date.now();
      UI.hubAsk({ t: 'call.log', n: 100 });
      if (!contactsLoaded && canContacts(UI.state)) loadContacts();
    };
    UI.onShown(page, (shown) => { if (shown && UI.hubReady(UI.state, 'calls')) load(); });
    UI.onDeviceChange(() => { // another device: its call log and contacts, not the previous one's
      loaded = false;
      loadedAt = 0;
      contactsLoaded = false;
      contacts = [];
      showContacts();
      typed();
      if (!page.hidden && UI.hubReady(UI.state, 'calls')) load();
    });

    // A tel: link opened with TwinDesk (shared/phonelinks.js): the number, ready to call.
    if (UI.api.onPhoneLink) UI.api.onPhoneLink((l) => {
      if (!l || l.kind !== 'tel') return;
      number.value = String(l.number || '');
      typed();
      number.focus();
    });

    return (s) => {
      const h = s.hub || {};
      top.render(s);
      backup.update(s);
      const ready = UI.hubReady(s, 'calls');
      if (!ready) {
        loaded = false;
        if (contactsLoaded || contacts.length) { contactsLoaded = false; contacts = []; showContacts(); typed(); } // another phone, or none: asked again
      } else if (!loaded && !page.hidden) load();
      else if (!contactsLoaded && !page.hidden && canContacts(s)) loadContacts(); // allowed since
      const c = h.call;
      if (hadCall && !c && ready) setTimeout(() => UI.hubAsk({ t: 'call.log', n: 100 }), 1500); // the call just ended is in the log now
      hadCall = !!c;

      now.update(h);
      const sims = (h.perm && h.perm.calls && h.perm.calls.sims) || [];
      simPick.options([{ value: '', label: tr('Default SIM') }, ...sims.map((x) => ({ value: x.id, label: x.label }))]);
      simPick.el.hidden = sims.length < 2;
      dialCard.hidden = !ready;
      contactsCard.hidden = !canContacts(s);
      recentCard.hidden = !ready || !(h.perm && !(h.perm.calls.missing || []).includes('numbers'));
      sides.update({ recents: !recentCard.hidden, contacts: !contactsCard.hidden });

      // Sound
      // The calls' sound over Bluetooth where this computer can carry it; Pause what plays here
      // everywhere (the Mac has no Bluetooth calls' sound, #293).
      const link = h.link;
      const via = h.callVia || 'auto';
      const btSound = !!h.calls && !!h.canAudio && via !== 'link';
      const anySound = !!h.calls && (!!h.canAudio || !!link);
      soundCard.hidden = false; // off too: greyed, so what it holds is seen
      // Not available here (no Bluetooth calls' sound, off): shown greyed, not hidden.
      audioRow.classList.toggle('td-na', !anySound);
      statusRow.classList.toggle('td-na', !btSound);
      viaRow.hidden = !link || !anySound;
      if (!viaRow.hidden) {
        viaAll.el.hidden = !h.canAudio;
        viaMac.el.hidden = !!h.canAudio;
        viaAll.set(via);
        viaMac.set(via === 'link' ? 'auto' : via);
        viaRow.setHint(via === 'bt' ? '' : !link.can ? tr('TwinDesk’s connection needs wireless debugging or a USB cable, and Android 13 or later')
          : h.canAudio && via === 'auto' ? tr('Bluetooth while it’s connected, else TwinDesk’s connection')
          : tr('Some phones keep the phone line’s sound to themselves. Calls in apps work on more of them'));
      }
      showChats(h);
      storeCard.hidden = !h.audioStore;
      if (!storeCard.hidden) storeRow.setHint(tr('Talking and listening on {me} over Bluetooth needs the TwinDesk installer from GitHub. Calls sound on {phone}', { phone: UI.phoneName(s), me: UI.fill('{me}') }));
      audioSw.set(!!h.callAudio);
      pauseSw.set(!!h.callPause);
      ringSw.set(h.callRing !== false);
      audioRow.setHint(tr(h.audioLimit || ''));
      const a = h.audio;
      const bt = h.perm && h.perm.bt;
      let status = '';
      if (!h.callAudio) status = tr('Off: calls sound on {phone}', { phone: UI.phoneName(s) });
      else if (!h.connected) status = tr('When {phone} is connected', { phone: UI.phoneName(s) });
      else if (!a) status = tr('Starting…');
      else status = audioStatus(a);
      const phone = UI.phoneName(s);
      const needsPair = !!(a && ['needs-pair', 'choose'].includes(a.state));
      if (h.callAudio && h.connected && needsPair && bt) {
        // The phone's side of the pairing (Hub.kt): LE only can't carry a call.
        if (bt.bonding) status = tr('Pairing… Confirm the code on {phone} and on {me}', { phone, me: UI.fill('{me}') });
        else if (bt.le) status = tr('{phone} and {me} are paired over Bluetooth LE only, which can’t carry a call: Forget below, then pair them again in Bluetooth settings', { phone, me: UI.fill('{me}') });
        else if (bt.forget) status = tr('{phone} keeps its old pairing with {me}: forget {me} in Bluetooth settings on {phone} (they opened there), then pair them again in Bluetooth settings', { phone, me: UI.fill('{me}') });
        else if (bt.radio === false) status = tr('Bluetooth is off on {phone}', { phone, me: UI.fill('{me}') });
        else if (a.state === 'needs-pair') status = tr('Not paired with {phone} over classic Bluetooth: pair them in Bluetooth settings, as below. TwinDesk connects once they are', { phone, me: UI.fill('{me}') });
      }
      statusRow.setHint(status);
      retryBtn.hidden = !(a && ['failed', 'off'].includes(a.state));
      const devices = (a && h.connected && a.devices) || [];
      which.el.hidden = !(a && (a.state === 'choose' || (devices.length > 1 && a.state !== 'ready')));
      if (!which.el.hidden) {
        which.options([{ value: '', label: tr('Which one is {phone}?', { phone, me: UI.fill('{me}') }) }, ...devices.map((d) => ({ value: d.id, label: d.name }))]);
        which.set(a.device || '');
      }

      // Setup: the steps until they're paired, Forget always at the bottom.
      setupCard.hidden = !h.canAudio;
      btHead.classList.toggle('td-na', !btSound);
      const steps = btSound && h.callAudio && h.connected && a && !['off', 'starting', 'unavailable'].includes(a.state);
      forgetRow.hidden = !steps;
      linkCard.hidden = !link;
      linkCard.classList.toggle('td-na', via === 'bt');
      link1.hidden = !!(link && link.can);
      askSound(s, h, ready && !c && h.callAudio && via !== 'bt' && (h.canAudio ? a && ['needs-pair', 'choose', 'failed', 'off', 'unavailable'].includes(a.state) : link && link.state === 'off'));
      const paired = !needsPair && !!(a && a.device);
      for (const r of [step1, step2, step3]) r.hidden = !steps || paired;
      pairedRow.hidden = !steps || !paired;
      if (paired) {
        pairedRow.label.textContent = tr('Paired with {phone}', { phone, me: UI.fill('{me}') });
        pairedRow.setHint(tr('Over classic Bluetooth, which carries the calls’ sound'));
      } else {
        step1.label.textContent = tr('1. On {phone}: Settings › Bluetooth › Pair new device', { phone, me: UI.fill('{me}') });
        step1.setHint(tr('{phone} can be found while that screen is open', { phone, me: UI.fill('{me}') }));
        step2.label.textContent = tr('2. Pair from {me}', { me: UI.fill('{me}') });
        step2.setHint(audioPairHow(a) || tr('In {me}’s Bluetooth settings, add a device and pick {phone}', { phone, me: UI.fill('{me}') }));
        settingsBtn.hidden = !h.btSettings;
        step3.setHint(bt && bt.bonding ? tr('Pairing… Confirm it on {phone} and on {me}', { phone, me: UI.fill('{me}') })
          : h.pairWatch ? tr('Looking for {phone}… TwinDesk connects as soon as they’re paired', { phone, me: UI.fill('{me}') })
            : tr('TwinDesk connects as soon as they’re paired'));
      }
      forgetRow.setHint(tr('{phone} and {me} forget each other, over classic Bluetooth and LE, then pair again from the start', { phone, me: UI.fill('{me}') }));
      if (!steps) unsure();
    };
  },
});

// An iPhone's calls (Windows and Linux; shared/ancscall.js): they come over Bluetooth, with or without the
// TwinDesk app there. The iPhone's contacts and past calls
// come the way a car reads them (shared/ancsbook.js), once Sync Contacts is on there; else Recents is what came here.
if (UI.api.ancsDo) UI.tab({
  id: 'ios-calls',
  variantOf: 'calls',
  group: 'Phone',
  order: 5,
  title: tr('Calls'),
  icon: 'call',
  color: 'linear-gradient(#5ee07a, #30b94d)',
  desc: tr('Answer and make your iPhone’s calls here, over Bluetooth.'),
  for: ['ios'],
  ancs: true,
  master: { get: (s) => !!(s.ancs && s.ancs.call && s.ancs.mode !== 'app'), set: (v) => UI.api.setAncs({ call: v }) },
  badge: (s) => (s.ancs && s.ancs.now ? 'warn' : s.ancs && s.ancs.call && s.ancs.mode !== 'app' ? 'on' : ''),
  build(body, page) {
    const { el, api } = UI;
    const send = (m) => api.ancsDo(m);
    const hub = () => { const n = UI.state.ancs && UI.state.ancs.now; return { call: null, ...(n || {}), link: null, callAudio: false }; };
    const now = UI.callNow(tr('Now'), { hub, send });
    const link = UI.iphone.linkCard('call');

    // This computer's own speaker and microphone: Windows plays a call through its default ones, never Bluetooth.
    const dev = { out: '', mic: '', known: false, outs: [], mics: [] };
    const bare = (l) => String(l || '').replace(/ \((Bluetooth|[0-9a-f]{4}:[0-9a-f]{4})\)$/i, '');
    const MIX = /stereo mix|what u hear|wave out|loopback|cable output/i;
    const isBt = (l) => /bluetooth|hands-?free|headset \(|airpods|buds/i.test(l);
    const devices = async () => {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        const pick = (kind) => { const l = all.filter((d) => d.kind === kind); const d = l.find((x) => x.deviceId === 'communications') || l.find((x) => x.deviceId === 'default') || l[0]; return d ? (d.label || tr('Default')).replace(/^(Default|Communications) - /, '') : ''; };
        const names = (kind) => [...new Set(all.filter((d) => d.kind === kind && d.label && !['default', 'communications'].includes(d.deviceId) && !/iphone.*hands-?free|A2DP SNK/i.test(d.label)).map((d) => bare(d.label)))];
        dev.outs = names('audiooutput'); dev.mics = names('audioinput');
        dev.out = pick('audiooutput'); dev.mic = pick('audioinput'); dev.known = true;
      } catch { dev.known = false; }
      if (!page.hidden) render(UI.state);
    };
    if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', () => { if (!page.hidden) devices(); });

    const askTitle = el('b');
    const askText = el('span', { class: 'hint' });
    const askIc = el('span', { class: 'call-ask-ic', attrs: { 'aria-hidden': 'true' } }, [UI.icon('call')]);
    if (UI.glassIcon) UI.glassIcon(askIc, 'linear-gradient(#5ee07a, #30b94d)', 'call');
    const ask = el('div', { class: 'card call-ask', hidden: true }, [askIc, el('div', { class: 'text' }, [askTitle, askText]),
      el('div', { class: 'call-ask-do' }, [UI.button(tr('Sound settings'), () => show(true), 'primary')])]);

    // A number, typed or on the keypad.
    const number = el('input', { type: 'tel', class: 'hub-input hub-number', placeholder: tr('Enter a number'), spellcheck: false, autocomplete: 'off', attrs: { 'aria-label': tr('Number') } });
    const ok = (v) => /^\+?[\d\s().-]{2,30}$/.test(v.trim());
    const dial = (n) => { if (ok(n)) { send({ do: 'dial', number: n.trim() }); number.value = ''; typed(); } };
    const callBtn = UI.button(tr('Call'), () => dial(number.value), 'primary cl-call');
    const erase = el('button', { class: 'cl-erase', title: tr('Delete'), attrs: { 'aria-label': tr('Delete') } }, [UI.lineIcon('erase')]);
    const typed = () => { callBtn.disabled = !ready || !ok(number.value); erase.hidden = !number.value; };
    erase.onclick = () => { number.value = number.value.slice(0, -1); typed(); number.focus(); };
    number.oninput = typed;
    number.onkeydown = (e) => { if (e.key === 'Enter' && ready) dial(number.value); };
    const pad = el('div', { class: 'hub-keypad' }, KEYS.filter(([k]) => /[\d]/.test(k)).map(([k, sub]) => {
      const b = el('button', { class: 'hub-key', attrs: { 'aria-label': k } }, [el('span', { text: k }), el('small', { text: sub })]);
      if (k === '0') b.style.gridColumn = '2';
      b.onclick = () => { number.value += k; typed(); number.focus(); };
      return b;
    }));
    const dialCard = UI.card(tr('Call'), [el('div', { class: 'cl-dial' }, [el('div', { class: 'cl-num' }, [number, erase]), pad, callBtn])]);
    dialCard.classList.add('cl-dialer');
    let ready = false;

    const recent = el('div', { class: 'hub-list hub-scroll' });
    const clear = UI.button(tr('Clear'), () => send({ do: 'clear', what: 'calls' }), 'small grow');
    const recentCard = UI.card(tr('Recent'), [recent], { actions: [clear] });
    const TYPE = { in: tr('Incoming'), out: tr('Outgoing'), missed: tr('Missed'), rejected: tr('Declined') };
    const list = (items) => {
      clear.hidden = !items.length;
      recent.replaceChildren(...items.map((c) => {
        const r = UI.row(c.name || c.number || tr('Unknown number'), [c.app, TYPE[c.type], c.dur ? UI.duration(c.dur) : '', UI.clock(c.at)].filter(Boolean).join(', '),
          c.number && ready ? [UI.button(tr('Call'), () => dial(c.number), 'small grow')] : [], { literal: true });
        if (c.type === 'missed' || c.type === 'rejected') r.label.classList.add('hub-missed');
        r.querySelector('.hint').prepend(UI.lineIcon(c.type === 'out' ? 'callOut' : c.type === 'missed' || c.type === 'rejected' ? 'callMissed' : 'callIn'));
        r.prepend(UI.avatar(c.name || c.number));
        return r;
      }));
      if (!items.length) recent.append(el('div', { class: 'hub-empty' }, [UI.lineIcon('call'), el('span', { text: tr('Calls that come while TwinDesk runs show here') })]));
    };

    // Its contacts, or how to let this computer have them.
    let people = [];
    let shown = 60;
    const digits = (v) => String(v || '').replace(/\D/g, '');
    const has = (n, d) => { const x = digits(n); const local = d.replace(/^0+/, ''); return x.includes(d) || (local.length >= 3 && x.includes(local)); };
    const search = el('input', { type: 'search', class: 'hub-input hub-grow', placeholder: tr('Search contacts'), spellcheck: false, attrs: { 'aria-label': tr('Search contacts') } });
    const found = el('div', { class: 'hub-list hub-scroll' });
    const more = UI.button(tr('Show more'), () => { shown += 100; showPeople(); }, 'small');
    const pull = () => send({ do: 'pull', force: true });
    const person = (p, d) => {
      const first = (d && p.numbers.find((x) => has(x.n, d))) || p.numbers[0];
      const line = (x) => [x.label && tr(x.label), x.n].filter(Boolean).join(', ');
      const pick = p.numbers.length > 1 ? UI.select(p.numbers.map((x) => ({ value: x.n, label: line(x) })), () => {}) : null;
      if (pick) pick.set(first.n);
      const b = UI.button(tr('Call'), () => dial(pick ? pick.el.value : first.n), 'small grow');
      b.disabled = !ready;
      const r = UI.row(p.name, pick ? tr('{count} numbers', { count: p.numbers.length }) : line(first), [pick && pick.el, b].filter(Boolean), { literal: true });
      r.prepend(UI.avatar(p.name));
      return r;
    };
    const step = (n, text) => el('div', { class: 'cl-step' }, [el('b', { text: String(n) }), el('span', { text })]);
    const how = el('div', { class: 'cl-how', hidden: true });
    const showPeople = () => {
      const q = searchText(search.value.trim());
      const d = digits(q);
      const l = !q ? people : people.filter((p) => searchText(p.name).includes(q) || (d.length >= 2 && p.numbers.some((x) => has(x.n, d))));
      found.replaceChildren(...l.slice(0, shown).map((p) => person(p, d.length >= 2 ? d : '')));
      if (!l.length && people.length) found.append(el('div', { class: 'hub-empty' }, [UI.lineIcon('person'), el('span', { text: tr('No contacts match') })]));
      more.hidden = l.length <= shown;
    };
    let wait = 0;
    search.oninput = () => { clearTimeout(wait); wait = setTimeout(() => { shown = 60; showPeople(); }, 120); };
    const finder = el('div', { class: 'row hub-dial' }, [search]);
    const contactsCard = UI.card(tr('Contacts'), [finder, how, found, el('div', { class: 'hub-more' }, [more])], { actions: [UI.button(tr('Refresh'), pull, 'small grow')] });
    let howKey = '';
    const contactsHow = (c, linked) => {
      const st = c.state || '';
      const ok = c.count > 0;
      const k = `${st}|${ok}|${linked}`;
      finder.hidden = found.hidden = !ok;
      how.hidden = ok;
      if (ok || k === howKey) return;
      howKey = k;
      if (st === 'reading') { how.replaceChildren(el('div', { class: 'hub-empty' }, [UI.lineIcon('person'), el('span', { text: tr('Reading the iPhone’s contacts…') })])); return; }
      how.replaceChildren(el('b', { text: st === 'failed' ? tr('Couldn’t read the iPhone’s contacts') : tr('Let this computer have the iPhone’s contacts') }),
        step(1, tr('On the iPhone, open Settings › Bluetooth.')),
        step(2, tr('Tap ⓘ beside {me}.', { me: UI.fill('{me}') })),
        step(3, tr('Turn on Sync Contacts, then press Try again here.')),
        UI.button(tr('Try again'), pull, 'primary'));
    };
    const sides = lists(recentCard, contactsCard);

    // Its settings, behind the gear: the sound.
    const talk = UI.switch((v) => api.setAncs({ talk: v }), { label: tr('Talk and listen on this computer') });
    const ringSw = UI.switch((v) => api.setAncs({ ring: v }), { label: tr('Ring this computer') });
    const ringRow = UI.row(tr('Ring this computer'), tr('Works without a microphone: answer here and talk on the phone'), [ringSw]);
    const talkRow = UI.row(tr('Talk and listen on {me}'), '', [talk]);
    const again = UI.button(tr('Connect'), () => send({ do: 'connect' }), 'small');
    const lineRow = UI.row(tr('iPhone'), '', [again], { literal: true });
    const outPick = UI.select([], (v) => api.setAncs({ out: v }));
    const micPick = UI.select([], (v) => api.setAncs({ mic: v }));
    outPick.el.setAttribute('aria-label', tr('Speaker'));
    micPick.el.setAttribute('aria-label', tr('Microphone'));
    // A short tone on the speaker picked: heard before a call, not found out in one.
    const beep = async () => {
      const want = (UI.state.ancs && UI.state.ancs.out) || '';
      const d = want && (await navigator.mediaDevices.enumerateDevices()).find((x) => x.kind === 'audiooutput' && bare(x.label) === want);
      const ctx = new AudioContext(d ? { sinkId: d.deviceId } : {});
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 660; g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.7);
      o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.75); o.onended = () => ctx.close();
    };
    const outRow = UI.row(tr('Speaker'), '', [UI.button(tr('Test'), () => beep().catch(() => {}), 'small'), outPick.el], { literalHint: true });
    const micRow = UI.row(tr('Microphone'), '', [micPick.el], { literalHint: true });
    const sysBtn = UI.button(tr('Open sound settings'), () => send({ do: 'sound' }), 'small');
    const sysRow = UI.row(tr('Change them'), tr('Automatic uses this computer’s default speaker and microphone'), [sysBtn]);
    const main = el('div', { class: 'calls-main' }, [el('div', {}, [link.el, ask, now.el]), sides.el, dialCard]);
    const settings = el('div', { class: 'msg-settings', hidden: true }, [el('div', { class: 'feed-back' }, [UI.button(tr('Back'), () => show(false), 'small')]), UI.card(tr('Sound'), [ringRow, talkRow, lineRow, outRow, micRow, sysRow])]);
    const gear = UI.gearButton ? UI.headGear(body, UI.gearButton(() => show(true))) : null;
    const show = (on) => { settings.hidden = !on; main.hidden = on; if (gear) gear.hidden = on; if (on) devices(); };
    body.append(main, settings);

    let stamp = -1;
    let wasReady = null;
    UI.onShown(page, (shown) => { if (shown) { stamp = -1; devices(); if (UI.state.ancs && UI.state.ancs.running && UI.state.ancs.contacts) send({ do: 'pull' }); render(UI.state); } });
    typed();
    function render(s) {
      const a = s.ancs || {};
      const k = a.talk; // null: this computer can't be the iPhone's hands-free
      const on = !!a.call && a.mode !== 'app';
      link.update(s);
      now.update(hub());
      ready = !!(on && k && k.on && k.state === 'ready');
      dialCard.hidden = !(on && k); // there while calls are on; Call waits for the iPhone's call line
      typed();
      callBtn.title = ready ? '' : tr('Calling from here needs the iPhone’s call line: see above, or Sound settings');
      const c = a.contacts;
      sides.update({ recents: true, contacts: !!c && on });
      if (c) contactsHow(c, !!a.running);
      const mute = !!(on && k && k.on && k.state === 'waiting');
      ask.hidden = !mute || !!a.now;
      if (mute) {
        askTitle.textContent = k.why === 'mic' ? tr('No microphone on this computer') : tr('Calls can’t sound here now');
        askText.textContent = k.why === 'mic' ? tr('Calls ring here and you can answer them here, then talk on the iPhone. To talk here too, connect a wired or USB microphone, or pick one in Sound settings.')
          : tr('Windows plays calls only through wired or built-in speakers and a microphone, with no Bluetooth headset connected. Until then their sound stays on the iPhone.');
      }
      ringSw.set(a.ring !== false);
      talkRow.hidden = lineRow.hidden = outRow.hidden = micRow.hidden = !k;
      if (k) {
        talk.set(!!k.on);
        const st = !on || !k.on ? tr('Off') : k.state === 'ready' ? tr('Connected as its headset. {me} is in the iPhone’s call audio list', { me: UI.fill('{me}') })
          : k.state === 'waiting' ? tr('Not its headset now: this computer needs a microphone and speakers that aren’t Bluetooth') : ['starting', 'connecting'].includes(k.state) ? tr('Connecting…') : k.state === 'needs-pair' ? tr('Looking for the iPhone’s call line…')
          : tr(k.error || 'Couldn’t connect to the iPhone for calls');
        lineRow.setHint(st);
        again.hidden = !(on && k.on && ['failed', 'off', 'unavailable'].includes(k.state));
        const p = k.picks; // null: this computer's own ones only (Linux)
        outPick.el.hidden = micPick.el.hidden = !p;
        const auto = (n) => ({ value: '', label: n ? tr('Automatic ({name})', { name: bare(n) }) : tr('Automatic') });
        const opts = (names, n, v) => [auto(n), ...[...names, ...(v && dev.known && !names.includes(v) ? [v] : [])].map((x) => ({ value: x, label: x }))];
        if (p) { outPick.options(opts(dev.outs, dev.out, p.out)); outPick.set(p.out); micPick.options(opts(dev.mics, dev.mic, p.mic)); micPick.set(p.mic); }
        const gone = (v, names) => v && dev.known && !names.includes(v);
        outRow.setHint(p ? gone(p.out, dev.outs) ? tr('Not connected now') : tr('Where you hear the call') : dev.out || tr('None found'));
        micRow.setHint(p ? gone(p.mic, dev.mics) ? tr('Not connected now')
          : MIX.test(p.mic) ? tr('Sends what this computer plays, not your voice. If the call plays on the same sound card, they hear themselves')
          : isBt(p.mic) ? tr('Bluetooth: may not work together with the iPhone’s call. If it doesn’t, the call goes back to the iPhone') : tr('What they hear') : dev.mic || tr('None found'));
      }
      sysRow.hidden = !(k && k.sound) || !!(k.picks && k.picks.mic && k.picks.out);
      if (!page.hidden && (a.stamp !== stamp || ready !== wasReady)) {
        stamp = a.stamp;
        wasReady = ready;
        Promise.resolve(send({ do: 'log' })).then((l) => list((l && l.calls) || []));
        if (c && c.count) { Promise.resolve(send({ do: 'contacts' })).then((l) => { people = (l || []).slice().sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' })); showPeople(); }); }
      }
    }
    return render;
  },
});

})();
