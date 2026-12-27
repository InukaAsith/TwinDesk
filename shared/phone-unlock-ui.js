// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlock, in an Android phone's screen window and its app windows (Mac, PC and Linux). Android leaves its PIN pad out of the
// picture, so a locked phone is a black window with nothing to tap. While the phone says it's locked there's
// an Unlock button on the picture, and one in the title bar in the place of Notifications (which a locked
// phone doesn't open), so the bar is never wider. It asks for the PIN or password, types it there
// (shared/devadb.js) and says how it went, by the phone's own word.
// An app's window (app) has its own display, and some phones keep the app going there while they're locked:
// once the app answers a click, the button on the picture is gone and the title bar's stays.
//   const lock = PhoneUnlock({ api, canvas, on, app }); lock.open(); lock.frame() on every picture
// The phone is asked only when something points to it: the first picture, this window in front again, Power
// pressed, a click nothing answered, and pictures coming while it was locked. Never on a timer.
(function () {
  'use strict';
  const LOCK = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="2"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/></svg>';
  const WHY = {
    pin: 'The phone wants its PIN or password.',
    wrong: 'Still locked. Check the PIN or password and try again.',
    chars: 'Only letters, digits and signs of an English keyboard can be typed from here.',
    adb: 'The phone didn’t answer. Check wireless debugging or the cable.',
  };
  const WAITS = 'Wake and unlock the phone to open this app.';
  window.PhoneUnlock = ({ api, canvas, on, app = false }) => {
    const T = window.PlayerI18n;
    const make = (tag, cls, key) => { const e = document.createElement(tag); if (cls) e.className = cls; if (key) T.text(e, key); return e; };
    if (!on) return { open() {}, frame() {}, check() {} };
    let by = ''; // 'mac' | 'hello': its fingerprint opens this phone
    let locked = false, secure = true, askedAt = 0, frameAt = 0, busy = false, works = false, box = null;

    const pill = make('button', 'pu-pill');
    pill.type = 'button';
    pill.hidden = true;
    pill.innerHTML = LOCK;
    pill.append(make('span', '', 'Unlock'));
    pill.onclick = () => open();
    document.getElementById('stage').append(pill);
    const bar = document.getElementById('b-unlock'); // Mac and Linux: in their title bar's markup
    if (bar) bar.onclick = () => open();

    const check = (gap = 2500) => {
      if (busy || Date.now() - askedAt < gap) return;
      askedAt = Date.now();
      api.send({ t: 'lockcheck' });
    };
    const paint = () => {
      if (!locked) works = false;
      pill.hidden = !locked || works || !!box;
      document.body.classList.toggle('phone-locked', locked);
    };
    const close = () => { if (box) { box.el.remove(); box = null; paint(); canvas.focus(); } };

    function open() {
      if (!secure) return send(''); // only a swipe: nothing to ask
      if (box) return box.input.focus();
      const el = make('div', 'pu-shade');
      const form = make('form', 'pu-card');
      form.setAttribute('role', 'dialog');
      form.setAttribute('aria-modal', 'true');
      const ic = make('span', 'pu-ic');
      ic.innerHTML = LOCK;
      const input = make('input', 'pu-input');
      input.type = 'password';
      input.autocomplete = 'off';
      input.maxLength = 64;
      input.dataset.i18nPlaceholder = 'PIN or password';
      input.placeholder = T.t('PIN or password');
      input.setAttribute('aria-label', T.t('PIN or password'));
      const note = make('p', 'pu-note', 'Android hides its PIN pad from screen sharing. Type it here and it’s entered on the phone. It isn’t saved.');
      note.setAttribute('role', 'status');
      const cancel = make('button', 'pu-btn', 'Cancel');
      cancel.type = 'button';
      cancel.onclick = close;
      const go = make('button', 'pu-btn primary', 'Unlock');
      go.type = 'submit';
      const row = make('div', 'pu-row');
      row.append(cancel, go);
      form.append(ic, make('h2', '', 'Unlock the phone'), note, input, row);
      form.onsubmit = (e) => { e.preventDefault(); if (input.value) send(input.value); else input.focus(); };
      el.append(form);
      el.onpointerdown = (e) => { if (e.target === el) close(); };
      // The window's own handlers send what's typed to the phone: not from here.
      for (const k of ['keydown', 'keyup', 'keypress', 'paste', 'beforeinput', 'pointerdown', 'pointerup', 'wheel']) {
        form.addEventListener(k, (e) => { e.stopPropagation(); if (k === 'keydown' && e.key === 'Escape') close(); });
      }
      document.body.append(el);
      box = { el, input, note, go };
      paint();
      input.focus();
      if (by) send('', true); // asked at once; the PIN stays there for when it's cancelled
    }

    function send(pin, finger = false) {
      if (busy) return;
      busy = true;
      if (box) { box.go.disabled = box.input.disabled = true; box.note.classList.remove('bad'); T.text(box.note, !finger ? 'Unlocking…' : by === 'mac' ? 'Confirm with Touch ID…' : 'Confirm with Windows Hello…'); }
      api.send(finger ? { t: 'nav', key: 'unlock', finger: true } : { t: 'nav', key: 'unlock', pin });
    }

    api.on('status', (m) => {
      if (m && m.errorKey === WAITS) return check(0); // the Mac waits for the unlock before the first picture
      if (!m || !m.lock) return;
      const l = m.lock;
      if (l.done) busy = false;
      else if (busy) return; // an earlier answer, while it's being unlocked
      locked = !!l.locked;
      if (!l.done) { secure = l.secure !== false; by = l.by === 'mac' || l.by === 'hello' ? l.by : ''; }
      if (l.why === 'pin') secure = true;
      if (!locked) close();
      else if (l.done) {
        if (!box) { by = ''; open(); }
        if (box) {
          box.go.disabled = box.input.disabled = false;
          box.input.value = '';
          box.note.classList.toggle('bad', l.why !== 'pin');
          T.text(box.note, WHY[l.why] || WHY.adb);
          box.input.focus();
        }
      }
      paint();
    });

    api.on('size', () => check());
    window.addEventListener('focus', () => { if (box) box.input.focus(); check(); });
    // A click that changes nothing in the picture: the phone may have locked itself.
    canvas.addEventListener('pointerdown', () => { const at = Date.now(); setTimeout(() => {
      if (frameAt < at) check();
      else if (app && locked) { works = true; paint(); }
    }, 1200); });
    return {
      open,
      check: () => setTimeout(() => check(0), 900), // Power was pressed
      frame() { frameAt = Date.now(); if (locked && !box) check(); }, // it may have been unlocked by hand
    };
  };
})();
