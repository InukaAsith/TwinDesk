// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An ask for a permission (shared/perm-asks.js) in TwinDesk's own notification window (shared/notifpop.js):
// who asks, for what, why in their words, and where it's switched off again; For an hour, Always,
// Don't allow. It stays until it's answered (sticky); × puts it away, still waiting in Debug › Requests;
// a click on it opens that list.
//   const pop = permPop({ answer(id, choice), open(), getLanguage() })   -> {show(ask), gone(id)}
// Main process only (Electron); without it (tests) nothing shows.
'use strict';

const CHOICES = ['hour', 'always', 'no'];

function permPop({ answer, open, getLanguage }) {
  let pop = null;
  const t = (k, v) => {
    try { return require('./i18n.js').create(getLanguage ? getLanguage() : 'en').t(k, v); } catch (_) {
      return String(k).replace(/\{(\w+)\}/g, (m, n) => (v && n in v ? v[n] : m));
    }
  };
  const ensure = () => {
    if (pop) return pop;
    let electron = null;
    try { electron = require('electron'); } catch (_) { return null; }
    if (!electron || !electron.BrowserWindow) return null;
    const { NotifPop } = require('./notifpop.js');
    pop = new NotifPop({
      corner: process.platform === 'win32' ? 'bottom' : 'top',
      getLanguage: () => (getLanguage ? getLanguage() : 'en'),
      act: (id, i) => answer(id.replace(/^perm:/, ''), CHOICES[i] || 'no'),
      open: () => { if (open) open(); },
    });
    return pop;
  };
  return {
    show(ask) {
      const p = ensure();
      if (!p) return;
      // The title is one line: who asks; what for, in full, leads the text.
      const what = String(ask.label || '');
      const body = [
        what.charAt(0).toUpperCase() + what.slice(1) + '.',
        ask.why ? `“${ask.why}”` : '',
        t('You can turn it off at any time in {where}.', { where: ask.where }),
      ].filter(Boolean).join('\n');
      p.show({
        id: `perm:${ask.id}`, appName: 'TwinDesk', sticky: true, at: ask.at,
        title: t('{name} asks to:', { name: ask.name }),
        body,
        actions: [t('For an hour'), t('Always'), t('Don’t allow')],
      });
    },
    gone(id) { if (pop) pop.gone(`perm:${id}`); },
  };
}

module.exports = { permPop, CHOICES };
