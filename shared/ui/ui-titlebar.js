// TwinDesk — Custom Electron titlebar controls (shared/ui/ui-titlebar.js).
'use strict';

(() => {
  const api = window.macshare || window.api;
  const minBtn = document.getElementById('tb-min');
  const maxBtn = document.getElementById('tb-max');
  const closeBtn = document.getElementById('tb-close');
  if (!api || !minBtn || !maxBtn || !closeBtn) return;

  const t = (s) => (window.I18n && window.I18n.t ? window.I18n.t(s) : s);

  const iconMax = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9" rx="1"/></svg>';
  const iconRestore = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="1.5" y="3.5" width="7" height="7" rx="1"/><path d="M3.5 3.5V2.2c0-.4.3-.7.7-.7h5.6c.4 0 .7.3.7.7v5.6c0 .4-.3.7-.7.7H8.5"/></svg>';

  const setMaximized = (isMax) => {
    maxBtn.innerHTML = isMax ? iconRestore : iconMax;
    const label = t(isMax ? 'Restore' : 'Maximize');
    maxBtn.setAttribute('aria-label', label);
    maxBtn.title = label;
  };

  minBtn.addEventListener('click', () => api.winMinimize && api.winMinimize());
  maxBtn.addEventListener('click', () => api.winMaximize && api.winMaximize());
  closeBtn.addEventListener('click', () => api.winClose && api.winClose());

  if (api.winIsMaximized) {
    api.winIsMaximized().then(setMaximized).catch(() => {});
  }
  if (api.onWinMaximized) {
    api.onWinMaximized(setMaximized);
  }
})();
