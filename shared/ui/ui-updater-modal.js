// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Quotio/Sparkle-style in-app updater notification:
// Presents a rich update modal with release notes, version comparison, asset details,
// "Skip this version", "Remind me later", and "Download & Install" actions.
// Also provides a sleek in-app banner at the top of content.
(function () {
  'use strict';

  const t = (key, vars) => window.I18n ? window.I18n.t(key, vars)
    : String(key).replace(/\{(\w+)\}/g, (match, name) => vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match);

  // Drawn here, not emoji: those look different (or are missing) on each system.
  const svg = (d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const UPDATE_ICON = svg('<path d="M20.5 11A8.6 8.6 0 0 0 5.2 6.6L3 9"/><path d="M3 4v5h5"/><path d="M3.5 13a8.6 8.6 0 0 0 15.3 4.4L21 15"/><path d="M21 20v-5h-5"/>');
  const PACKAGE_ICON = svg('<path d="M21 8v8l-9 5-9-5V8l9-5z"/><path d="M3 8l9 5 9-5M12 13v8M7.5 5.5l9 5"/>');

  let overlay = null;
  let banner = null;
  let lastUpdates = null;
  let wanted = false; // asked for before the first state came (a window just made)
  let dismissedPromptFor = '';
  let bannerDismissedFor = '';

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  }

  function formatDate(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleDateString(window.I18n ? window.I18n.locale : undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (_) {
      return '';
    }
  }

  function createElements() {
    if (overlay) return;

    // --- Modal Overlay ---
    overlay = document.createElement('div');
    overlay.className = 'updater-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', t('Software Update'));

    const modal = document.createElement('div');
    modal.className = 'updater-pop';

    // Head
    const head = document.createElement('div');
    head.className = 'updater-head';

    const icon = document.createElement('div');
    icon.className = 'updater-icon app-mark'; // the app's own icon, as in the sidebar
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', t('TwinDesk icon'));

    const titleBox = document.createElement('div');
    titleBox.className = 'updater-title-box';

    const title = document.createElement('h2');
    title.className = 'updater-title';
    title.textContent = t('A new version of TwinDesk is available!');

    const subtitle = document.createElement('p');
    subtitle.className = 'updater-subtitle';

    const badges = document.createElement('div');
    badges.className = 'updater-badges';

    const pillNew = document.createElement('span');
    pillNew.className = 'updater-pill';

    const pillDate = document.createElement('span');
    pillDate.className = 'updater-pill-subtle';

    const pillCur = document.createElement('span');
    pillCur.className = 'updater-pill-current';

    badges.append(pillNew, pillCur, pillDate);
    titleBox.append(title, subtitle, badges);
    head.append(icon, titleBox);

    // Asset Info Bar
    const assetBar = document.createElement('div');
    assetBar.className = 'updater-asset';
    const assetName = document.createElement('span');
    assetName.className = 'updater-asset-name';
    assetName.setAttribute('data-literal', '');
    const assetSize = document.createElement('span');
    assetSize.className = 'updater-asset-size';
    assetBar.append(assetName, assetSize);

    // Release Notes
    const notesWrap = document.createElement('div');
    notesWrap.className = 'updater-notes-wrap';
    const notesLabel = document.createElement('div');
    notesLabel.className = 'updater-notes-label';
    notesLabel.textContent = t('Release Notes');
    const notesBox = document.createElement('div');
    notesBox.className = 'updater-notes selectable';
    notesBox.setAttribute('data-literal', '');
    notesWrap.append(notesLabel, notesBox);

    // Actions Footer
    const actions = document.createElement('div');
    actions.className = 'updater-actions';

    const leftActions = document.createElement('div');
    leftActions.className = 'updater-actions-left';

    const skipBtn = document.createElement('button');
    skipBtn.className = 'btn updater-btn-skip';
    skipBtn.textContent = t('Skip This Version');

    const linkBtn = document.createElement('button');
    linkBtn.className = 'btn updater-btn-link';
    linkBtn.textContent = t('View on GitHub ↗');

    leftActions.append(skipBtn, linkBtn);

    const rightActions = document.createElement('div');
    rightActions.className = 'updater-actions-right';

    const laterBtn = document.createElement('button');
    laterBtn.className = 'btn updater-btn-later';
    laterBtn.textContent = t('Remind Me Later');

    const updateBtn = document.createElement('button');
    updateBtn.className = 'btn primary updater-btn-update';
    updateBtn.textContent = t('Update Now');

    rightActions.append(laterBtn, updateBtn);
    actions.append(leftActions, rightActions);

    modal.append(head, assetBar, notesWrap, actions);
    overlay.append(modal);
    document.body.append(overlay);

    // Event Listeners
    laterBtn.onclick = () => hide();
    skipBtn.onclick = () => {
      const u = lastUpdates;
      if (u && u.latest && window.macshare && window.macshare.skipUpdate) {
        window.macshare.skipUpdate(u.latest);
      }
      hide();
      if (banner) banner.hidden = true;
    };
    linkBtn.onclick = () => {
      const u = lastUpdates;
      const url = (u && u.releaseUrl) || 'https://github.com/InukaAsith/TwinDesk/releases';
      if (window.macshare && window.macshare.openLink) {
        window.macshare.openLink('releases');
      } else {
        window.open(url, '_blank');
      }
    };
    updateBtn.onclick = () => {
      if (window.macshare && window.macshare.openUpdate) {
        window.macshare.openUpdate();
      }
      hide();
    };

    overlay.onclick = (e) => {
      if (e.target === overlay) hide();
    };

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !overlay.hidden) {
        e.preventDefault();
        hide();
      }
    });

    // Save references on overlay for easy populating
    overlay._refs = {
      title,
      subtitle,
      pillNew,
      pillCur,
      pillDate,
      assetBar,
      assetName,
      assetSize,
      notesBox,
      updateBtn,
      linkBtn,
    };

    // --- Top In-App Banner ---
    createBanner();
  }

  function createBanner() {
    if (banner) return;
    const content = document.getElementById('content');
    if (!content) return;

    banner = document.createElement('section');
    banner.className = 'updater-banner';
    banner.hidden = true;
    banner.setAttribute('role', 'region');
    banner.setAttribute('aria-label', t('Software update notification'));

    const text = document.createElement('div');
    text.className = 'updater-banner-text';

    const icon = document.createElement('span');
    icon.className = 'updater-banner-icon app-mark'; // the app's own icon, as in the sidebar
    icon.setAttribute('aria-hidden', 'true');

    const glyph = document.createElement('span');
    glyph.className = 'updater-banner-glyph';
    glyph.innerHTML = UPDATE_ICON;

    const lead = document.createElement('span');
    lead.className = 'updater-banner-lead';

    const sub = document.createElement('span');
    sub.className = 'updater-banner-sub';

    text.append(icon, glyph, lead, sub);

    const bannerActions = document.createElement('div');
    bannerActions.className = 'updater-banner-actions';

    const viewBtn = document.createElement('button');
    viewBtn.className = 'btn small';
    viewBtn.textContent = t('Release notes');
    viewBtn.onclick = () => show();

    const getBtn = document.createElement('button');
    getBtn.className = 'btn small primary';
    getBtn.textContent = t('Download');
    getBtn.onclick = () => {
      if (window.macshare && window.macshare.openUpdate) {
        window.macshare.openUpdate();
      }
    };

    const closeBtn = document.createElement('button');
    closeBtn.className = 'updater-banner-close';
    closeBtn.textContent = '✕';
    closeBtn.title = t('Dismiss banner');
    closeBtn.setAttribute('aria-label', t('Dismiss banner'));
    closeBtn.onclick = () => {
      banner.hidden = true;
      if (lastUpdates && lastUpdates.latest) {
        bannerDismissedFor = lastUpdates.latest;
      }
    };

    bannerActions.append(viewBtn, getBtn, closeBtn);
    banner.append(text, bannerActions);

    banner._refs = { lead, sub, getBtn };

    const firstChild = content.firstElementChild;
    content.insertBefore(banner, firstChild);
  }

  function show(updatesState) {
    createElements();
    const u = updatesState || lastUpdates;
    wanted = !u;
    if (!u) return;

    const {
      title, subtitle, pillNew, pillCur, pillDate,
      assetBar, assetName, assetSize, notesBox, updateBtn,
    } = overlay._refs;

    const latest = u.latest ? `v${u.latest}` : t('New Version');
    const current = u.current ? `v${u.current}` : '';

    title.textContent = t('TwinDesk {version} is available', { version: u.latest || '' });
    subtitle.textContent = current ? t('A new version of TwinDesk is ready to download and install (you have {version}).', { version: current })
      : t('A new version of TwinDesk is ready to download and install.');

    pillNew.textContent = latest;
    pillCur.textContent = current ? t('Current: {version}', { version: current }) : '';
    pillCur.hidden = !current;

    const dateStr = formatDate(u.publishedAt);
    pillDate.textContent = dateStr ? t('Released: {date}', { date: dateStr }) : '';
    pillDate.hidden = !dateStr;

    // Asset
    if (u.download && u.download.name) {
      assetBar.hidden = false;
      assetName.innerHTML = `${PACKAGE_ICON}<span>${escapeHtml(u.download.name)}</span>`;
      assetSize.textContent = formatBytes(u.download.size);
      updateBtn.textContent = u.canInstall ? t('Install now') : t('Download & Install');
    } else {
      assetBar.hidden = true;
      updateBtn.textContent = t('Update Now');
    }

    // In place: Install now, and the release on GitHub to download by hand.
    overlay._refs.linkBtn.textContent = u.canInstall ? t('Download from GitHub ↗') : t('View on GitHub ↗');

    // Release Notes
    notesBox.innerHTML = window.ReleaseNotes.html(u.releaseNotes, t);

    overlay.hidden = false;
    updateBtn.focus();
  }

  function hide() {
    if (overlay) overlay.hidden = true;
  }

  function syncState(state) {
    if (!state || !state.updates) return;
    const u = state.updates;
    lastUpdates = u;

    createElements();

    // Check banner visibility
    if (banner && banner._refs) {
      const showBanner = u.available && u.remind !== false && !u.skipped && bannerDismissedFor !== u.latest;
      banner.hidden = !showBanner;
      if (showBanner) {
        banner._refs.lead.textContent = t('TwinDesk {version} is available.', { version: u.latest });
        banner._refs.sub.textContent = u.current ? t('(current: v{version})', { version: u.current }) : '';
        banner._refs.getBtn.textContent = u.canInstall ? t('Install now') : u.download ? t('Download') : t('Update');
        banner._refs.getBtn.disabled = u.stage === 'downloading' || u.stage === 'installing';
      }
    }

    if (wanted) return show(u);
    // Auto-prompt modal if newly available and not dismissed yet
    if (u.available && !u.skipped && u.promptUpdate && dismissedPromptFor !== u.latest) {
      dismissedPromptFor = u.latest;
      show(u);
    }
  }

  // Listen to IPC event 'show-update'
  if (window.macshare && window.macshare.onShowUpdate) {
    window.macshare.onShowUpdate(() => {
      show();
    });
  }

  window.addEventListener('macshare-show-update', () => show());

  // Hook state changes
  if (window.macshare && window.macshare.onState) {
    window.macshare.onState((s) => syncState(s));
  }

  // Public API
  window.UpdaterModal = {
    show,
    hide,
    sync: syncState,
  };

  // Ensure DOM is ready before creating banner/modal
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', createElements);
  } else {
    createElements();
  }
})();
