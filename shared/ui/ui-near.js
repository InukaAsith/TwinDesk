// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's Do Not Disturb, and near or away (shared/phonestate.js, docs/phone-state.md), as the pages
// show them on this computer, one-to-one and Multi-device. The switches are on the phone; this only says
// what it does and why. s.phoneState: every Android phone connected.
//   UI.nearOf(s)            the entry of the phone whose pages show, or null
//   UI.nearNote(what)       → {el, update(s)}: a note while away; what 'hold' (notifications, any phone) or 'screen' (its pages)
//   UI.dndRow()             → {el, update(s)}: Notifications › Follow the phone's Do Not Disturb
//   UI.lockAwayRow()        → {el, update(s, canLock)}: General › Security, Lock when the phone moves away
'use strict';

(() => {
  const t = (...a) => (typeof I18n === 'undefined' ? a[0] : I18n.t(...a));
  // Why the phone counts as away (Near.kt).
  const WHY = {
    far: 'It’s too far from this computer.',
    lost: 'It doesn’t hear this computer’s Bluetooth any more.',
    searching: 'It’s looking for this computer’s Bluetooth.',
    othernet: 'It isn’t on the same network as this computer.',
    btoff: 'Bluetooth is off on the phone, so it counts as away.',
    permission: 'TwinDesk may not use Bluetooth on the phone, so it counts as away.',
    pcbtoff: 'Bluetooth is off on this computer, so it counts as away.',
    cant: 'This computer can’t send the Bluetooth signal the phone measures, so it counts as away.',
    update: 'TwinDesk on this computer needs an update, so it counts as away.',
  };
  const phones = (s) => (s && Array.isArray(s.phoneState) ? s.phoneState : []);
  const away = (p) => !!(p.near && !p.near.near);

  UI.nearOf = (s) => {
    const all = phones(s);
    const c = s && s.phone && s.phone.connected;
    return (c && all.find((p) => p.id === c.id)) || (all.length === 1 && !c ? all[0] : null);
  };

  UI.nearNote = (what) => {
    const { el } = UI;
    const box = el('div', { class: 'note info', attrs: { 'data-literal': '' } });
    box.hidden = true;
    return {
      el: box,
      update(s) {
        const mine = UI.nearOf(s);
        const held = (what === 'hold' ? phones(s) : mine ? [mine] : []).filter((p) => away(p) && p.near[what]);
        box.hidden = !held.length;
        const text = held.map((p) => `${t(what === 'hold' ? 'Held while {name} is away' : 'Screen and control wait while {name} is away', { name: p.name })}. ${t(WHY[p.near.why] || WHY.searching)}`).join('\n');
        if (box.textContent !== text) box.textContent = text;
        box.style.whiteSpace = 'pre-line';
      },
    };
  };

  UI.dndRow = () => {
    const label = t('Follow the phone’s Do Not Disturb');
    const sw = UI.switch((v) => UI.api.setNotifs({ followDnd: v }), { label });
    const row = UI.row(label, '', [sw]);
    return {
      el: row,
      update(s) {
        const on = !!(s.notifs && s.notifs.followDnd);
        sw.set(on);
        const known = phones(s).filter((p) => p.known);
        const old = known.filter((p) => p.dnd === null);
        const quiet = known.filter((p) => p.dnd === true);
        const lines = [];
        if (old.length) lines.push(t('TwinDesk on {name} needs an update for this', { name: old.map((p) => p.name).join(', ') }));
        if (on && quiet.length) lines.push(t('{name} is in Do Not Disturb: no pop-ups from it', { name: quiet.map((p) => p.name).join(', ') }));
        row.setHint(lines.join('. ') || t('While it’s on there, its notifications go in Recent only, and only calls it lets ring pop up'));
      },
    };
  };

  UI.lockAwayRow = () => {
    const label = t('Lock when the phone moves away');
    const sw = UI.switch((v) => UI.api.setProximityLock({ away: v }), { label });
    const row = UI.row(label, '', [sw]);
    return {
      el: row,
      update(s, canLock = true) {
        const on = canLock && s.app.proximityLockAway === true;
        sw.disable(!canLock);
        sw.set(on);
        const known = phones(s).filter((p) => p.known);
        const old = known.filter((p) => !p.canNear);
        const l = on && known.map((p) => p.near && p.near.lock).find(Boolean);
        row.setHint(!canLock ? t('Automatic screen locking is unavailable on this desktop.')
          : old.length ? t('TwinDesk on {name} needs an update for this', { name: old.map((p) => p.name).join(', ') })
            : l && ['btoff', 'permission', 'pcbtoff', 'cant'].includes(l.why) ? t({ btoff: 'Turn on Bluetooth on the phone: without it this can’t tell.', permission: 'Allow Nearby devices for TwinDesk on the phone: without it this can’t tell.', pcbtoff: 'Turn on Bluetooth on this computer: without it this can’t tell.', cant: 'This computer can’t send the Bluetooth signal the phone measures.' }[l.why])
              : t('By its Bluetooth signal, while an Android phone stays connected. You have 15 seconds to cancel. It uses a little of the phone’s battery.'));
      },
    };
  };
})();
