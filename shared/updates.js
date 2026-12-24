// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Update check for all three apps: asks GitHub for the latest release of TwinDesk, compares its
// tag with this app's version and picks the download for this platform and CPU. Where this copy
// can update itself (shared/selfupdate.js: the Mac app, the Windows installer, an AppImage or a
// .deb) Update downloads the file and installs it in place; elsewhere it opens the download.
//
// new Updates({ current, platform: 'mac'|'win'|'linux', getSettings, save, notify, onChange, getLanguage, isBusy })
//   settings.updates = { auto, notified, skipped, install }: check on start and every 6 hours when
//   auto is on; install: a new version is downloaded by itself and installed once nothing is going
//   on (no session, isBusy() false, and no one at this computer for a few minutes).
//   notify(title, body, onClick) once per new version; open() installs (or shows the download).
'use strict';

const I18n = require('./i18n.js');
const REPO = 'InukaAsith/TwinDesk';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES = `https://github.com/${REPO}/releases`;
const FIRST_DELAY = 15 * 1000;
const EVERY = 6 * 60 * 60 * 1000;
const CHECK_MS = 15000;

// Escape HTML entities to prevent any injection in release notes.
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Convert GitHub markdown release notes into clean, safe HTML for the in-app updater.
function formatReleaseNotes(raw) {
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    return '<p class="updater-empty-notes">No release notes provided for this version.</p>';
  }

  const lines = raw.split(/\r?\n/);
  const html = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };

  const formatInline = (text) => {
    let s = escapeHtml(text);
    // Inline code `...`
    s = s.replace(/`([^`]+)`/g, '<code class="mono">$1</code>');
    // Bold **...**
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // Italic *...*
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    // PR / issue references #123
    s = s.replace(/(^|[\s(])#(\d+)([\s),.]|$)/g, '$1<span class="updater-issue">#$2</span>$3');
    // User mentions @username
    s = s.replace(/(^|[\s(])@([a-zA-Z0-9_-]+)([\s),.]|$)/g, '$1<span class="updater-mention">@$2</span>$3');
    // Links stay text: this window doesn't open new windows, so a click would open a bare one
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
    return s;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) {
      closeList();
      continue;
    }

    // Headings: #, ##, ###, ####
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      closeList();
      const level = Math.min(hMatch[1].length + 2, 5); // ### -> h5, ## -> h4
      html.push(`<h${level} class="updater-heading">${formatInline(hMatch[2])}</h${level}>`);
      continue;
    }

    // List item: - or *
    const liMatch = line.match(/^[-*]\s+(.+)$/);
    if (liMatch) {
      if (!inList) {
        html.push('<ul class="updater-list">');
        inList = true;
      }
      html.push(`<li>${formatInline(liMatch[1])}</li>`);
      continue;
    }

    // Paragraph
    closeList();
    html.push(`<p class="updater-p">${formatInline(line)}</p>`);
  }

  closeList();
  return html.join('\n');
}

// "v1.2.3" / "1.2" / "1.2.3-beta.1" -> {nums: [1,2,3], pre: 'beta.1'}; null when it isn't a version.
function parse(v) {
  const m = /^v?(\d+(?:\.\d+){0,3})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/i.exec(String(v || '').trim());
  if (!m) return null;
  const nums = m[1].split('.').map(Number);
  if (!nums.every(Number.isSafeInteger) || (m[2] || '').split('.').some((p) => /^0\d+$/.test(p))) return null;
  return { nums, pre: m[2] || '' };
}

// > 0 when a is newer than b. A pre-release is older than the same version without one.
function compare(a, b) {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  const aParts = x.pre.split('.');
  const bParts = y.pre.split('.');
  for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
    const a = aParts[i], b = bParts[i];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    if (a === b) continue;
    const an = /^\d+$/.test(a), bn = /^\d+$/.test(b);
    if (an && bn) return BigInt(a) < BigInt(b) ? -1 : 1;
    if (an !== bn) return an ? -1 : 1;
    return a < b ? -1 : 1;
  }
  return 0;
}

const ARCH_WORDS = {
  arm64: /arm64|aarch64|apple|silicon|universal/i,
  x64: /x64|x86_64|amd64|intel|universal/i,
  ia32: /ia32|x86(?!_64)|i386|i686/i,
};
const OTHER_ARCH = {
  arm64: /x64|x86_64|amd64|intel|ia32|i386|i686/i,
  x64: /arm64|aarch64|armv7|ia32|i386|i686/i,
  ia32: /arm64|aarch64|x64|x86_64|amd64/i,
};

// The best download for this computer from a release's assets, or null. One release carries every
// edition: the Full KVM build (full) takes only TwinDesk-FullKVM-* files, the normal one never does,
// and TwinDesk Portable's .exe goes only to TwinDesk Portable (prefer 'portable').
function pickAsset(assets, platform, arch, prefer, full = false) {
  const kinds = {
    mac: [/\.dmg$/i, /(mac|darwin|osx).*\.zip$/i],
    win: prefer === 'portable' ? [/portable.*\.exe$/i, /setup.*\.exe$/i, /\.exe$/i] : [/setup.*\.exe$/i, /\.exe$/i, /\.msi$/i], // portable: TwinDesk Portable (windows/portable.js)
    linux: prefer === 'deb' ? [/\.deb$/i, /\.AppImage$/i] : [/\.AppImage$/i, /\.deb$/i],
  }[platform] || [];
  const list = (assets || []).filter((a) => a && a.name && a.browser_download_url)
    .filter((a) => /fullkvm/i.test(a.name) === !!full)
    .filter((a) => prefer === 'portable' || !/portable/i.test(a.name));
  for (const kind of kinds) {
    const fit = list.filter((a) => kind.test(a.name));
    if (!fit.length) continue;
    const mine = fit.find((a) => ARCH_WORDS[arch] && ARCH_WORDS[arch].test(a.name));
    const neutral = fit.find((a) => !(OTHER_ARCH[arch] || /$^/).test(a.name));
    const a = mine || neutral;
    if (a) return { name: a.name, url: a.browser_download_url, size: a.size || 0, digest: typeof a.digest === 'string' ? a.digest : '' };
  }
  return null;
}

function defaultFetch() {
  try {
    const { net } = require('electron');
    if (net && typeof net.fetch === 'function') return (url, opts) => net.fetch(url, opts); // system proxy
  } catch (_) { /* not in Electron */ }
  return (url, opts) => fetch(url, opts);
}

class Updates {
  constructor(opts) {
    this.current = opts.current;
    this.platform = opts.platform;
    this.arch = opts.arch || process.arch;
    this.prefer = opts.prefer || '';
    // The Full KVM build is the one that carries shared/fullkvm (shared/edition.js), even with its module off.
    this.full = opts.full != null ? !!opts.full : require('fs').existsSync(require('path').join(__dirname, 'fullkvm', 'svc-link.js'));
    this.getSettings = opts.getSettings;
    this.save = opts.save || (() => {});
    this.notify = opts.notify || (() => {});
    this.getLanguage = opts.getLanguage || (() => 'en');
    this.onChange = opts.onChange || (() => {});
    this.fetch = opts.fetch || defaultFetch();
    this.timeoutMs = opts.timeoutMs || CHECK_MS;
    this.openUrl = opts.openUrl || ((url) => require('electron').shell.openExternal(url));
    this.onShowModal = opts.onShowModal || (() => this.open());
    this.isBusy = opts.isBusy || (() => false);
    this.idle = opts.idle || idleSeconds;
    // The Microsoft Store's copy (windows/storepkg.js): the Store updates it. Nothing is checked,
    // downloaded or installed here.
    this.store = opts.store === true;
    this.self = this.store ? null : opts.selfUpdate === undefined ? makeSelf(opts.platform, this.fetch) : opts.selfUpdate;
    // This version is up: an update waiting to know keeps it (the Mac's swap, #204); one that didn't start is logged.
    if (this.self && typeof this.self.markStarted === 'function') this.self.markStarted();
    this.idleTimer = null;
    this.status = {
      checking: false,
      latest: null,
      name: '',
      available: false,
      error: '',
      checkedAt: 0,
      releaseUrl: RELEASES,
      releaseNotes: '',
      publishedAt: '',
      download: null,
      noReleases: false,
      skipped: false,
      promptUpdate: false,
      // In place: stage '' | 'downloading' | 'ready' (downloaded, waiting to install) | 'installing'.
      canInstall: !!(this.self && this.self.kind),
      stage: '',
      progress: 0,
      installError: '',
      store: this.store,
    };
    this.file = '';
    this.timer = null;
    this.first = null;
  }

  get cfg() {
    const s = this.getSettings();
    if (!s.updates || typeof s.updates !== 'object') s.updates = { auto: true, notified: '', skipped: '', install: false };
    if (typeof s.updates.skipped !== 'string') s.updates.skipped = '';
    if (typeof s.updates.install !== 'boolean') s.updates.install = false;
    return s.updates;
  }

  // Start (or stop) the automatic checks after the setting changed.
  start() {
    if (this.store) return;
    clearTimeout(this.first);
    clearInterval(this.timer);
    this.first = null;
    this.timer = null;
    if (this.self && this.self.check) this.self.check().then(() => this._set({ canInstall: !!this.self.kind }), () => {});
    if (this.cfg.auto === false) return;
    this.first = setTimeout(() => this.check(false), FIRST_DELAY);
    this.timer = setInterval(() => this.check(false), EVERY);
    if (this.timer.unref) this.timer.unref();
  }

  // Skip a specific release so automatic updates don't nag the user again for it.
  skip(version) {
    const v = String(version || this.status.latest || '').replace(/^v/i, '');
    if (!v) return;
    this.cfg.skipped = v;
    this.save();
    if (this.status.latest === v) clearInterval(this.idleTimer); // nor installed by itself, downloaded or not (#595)
    this._set({ skipped: this.status.latest === v, promptUpdate: false });
  }

  // Restore skipped updates.
  unskip() {
    this.cfg.skipped = '';
    this.save();
    this._set({ skipped: false });
    if (this.cfg.install === true && this.status.stage === 'ready') this._whenIdle();
  }

  // Trigger modal display (from tray, menu, notification, or manual action).
  showModal() {
    this.onShowModal();
  }

  async check(manual = true) {
    if (this.store || this.status.checking) return;
    this._set({ checking: true, error: '', promptUpdate: false });
    try {
      const url = `${API}?_=${Date.now()}`;
      const res = await this.fetch(url, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `TwinDesk/${this.current}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (res.status === 404) {
        return this._set({
          checking: false, latest: null, name: '', available: false, download: null,
          releaseUrl: RELEASES, releaseNotes: '', publishedAt: '', noReleases: true,
          checkedAt: Date.now(), skipped: false, promptUpdate: false,
        });
      }
      if (!res.ok) throw new Error(res.status === 403 ? 'GitHub is busy, try again later' : `GitHub answered ${res.status}`);
      const r = await res.json();
      const latest = String(r.tag_name || r.name || '').replace(/^v/i, '');
      if (!parse(latest)) throw new Error('The latest release has no version number');
      const available = compare(latest, this.current) > 0;
      const download = pickAsset(r.assets, this.platform, this.arch, this.prefer, this.full);
      const skipped = this.cfg.skipped === latest;
      const isNewVersion = this.cfg.notified !== latest;
      const promptUpdate = available && !skipped && (manual || (isNewVersion && this.cfg.remind !== false)); // General › Appearance › Update reminders
      if (latest !== this.status.latest && this.status.stage === 'ready') { this.file = ''; this.status.stage = ''; } // a newer one than the download

      this._set({
        checking: false,
        latest,
        name: String(r.name || `TwinDesk ${latest}`),
        available,
        download,
        releaseUrl: r.html_url || RELEASES,
        releaseNotes: String(r.body || ''),
        publishedAt: r.published_at || '',
        noReleases: false,
        checkedAt: Date.now(),
        skipped,
        promptUpdate,
      });

      if (available && !skipped && this.cfg.install === true) this._autoInstall();
      if (available && isNewVersion && (manual || this.cfg.remind !== false)) { // off: not announced; on again: at the next check
        this.cfg.notified = latest;
        this.save();
        if (!skipped) {
          const i18n = I18n.create(this.getLanguage());
          this.notify(
            i18n.t('TwinDesk {version} is available', { version: latest }),
            manual ? i18n.t('Click to view update details.') : i18n.t('You have {version}. Click to view update details and release notes.', { version: this.current }),
            () => this.onShowModal(),
          );
        }
      }
    } catch (e) {
      this._set({
        checking: false,
        error: manual ? (e && e.message) || 'Couldn’t reach GitHub' : '',
        checkedAt: this.status.checkedAt,
        promptUpdate: false,
      });
    }
  }

  // The URL to open for "Download": this platform's file, else the release page.
  get url() {
    return this.status.available && this.status.download ? this.status.download.url : this.status.releaseUrl;
  }

  // Update: installed in place where this copy can be, else the download (or release page) opened.
  open() {
    if (this.store) return this.openUrl('ms-windows-store://pdp/?ProductId=9NXNB01FXJ5N');
    if (this._installable()) return this.install();
    this.openUrl(this.url);
  }

  _installable() {
    const s = this.status;
    return !!(this.self && this.self.kind && s.available && s.download && this.self.fits(s.download));
  }

  // Download (or reuse the download) and install now.
  async install() {
    if (!this._installable() || this.status.stage === 'downloading' || this.status.stage === 'installing') return;
    try {
      await this._fetchFile();
      this._set({ stage: 'installing', installError: '' });
      await this.self.install(this.file, this.status.latest);
      // Windows: the installer closes this app; if its UAC prompt is declined, this one carries on.
      if (this.platform === 'win') setTimeout(() => { if (this.status.stage === 'installing') this._set({ stage: 'ready' }); }, 120000);
    } catch (e) {
      this._set({ stage: this.file ? 'ready' : '', installError: (e && e.message) || 'The update didn’t install' });
    }
  }

  async _fetchFile() {
    const d = this.status.download;
    if (this.file && this.status.stage === 'ready' && this.fileFor === d.url) return;
    this._set({ stage: 'downloading', progress: 0, installError: '' });
    this.file = await this.self.download(d, (f) => this._set({ progress: f }));
    this.fileFor = d.url;
    this._set({ stage: 'ready', progress: 1 });
  }

  // Install updates by itself: downloaded now, installed once the computer is idle and no session runs.
  async _autoInstall() {
    if (!this._installable() || this.status.stage) return;
    try { await this._fetchFile(); } catch (e) { this._set({ stage: '', installError: (e && e.message) || '' }); return; }
    this._whenIdle();
  }

  _whenIdle() {
    clearInterval(this.idleTimer);
    if (this.status.skipped) return; // skipped while it downloaded: unskip() goes on
    const tryNow = () => {
      if (this.cfg.install !== true || this.status.stage !== 'ready') return clearInterval(this.idleTimer);
      if (this.isBusy() || this.idle() < IDLE_S) return;
      clearInterval(this.idleTimer);
      this.install();
    };
    this.idleTimer = setInterval(tryNow, 60 * 1000);
    if (this.idleTimer.unref) this.idleTimer.unref();
    tryNow();
  }

  // Install updates automatically switched on: a version already found is fetched now.
  setInstall(on) {
    this.cfg.install = !!on;
    this.save();
    if (on && this.status.available && !this.status.skipped) this._autoInstall();
    this.onChange();
  }

  _set(fields) {
    Object.assign(this.status, fields);
    this.onChange();
  }

  get view() {
    return {
      current: this.current,
      auto: this.cfg.auto !== false,
      install: this.cfg.install === true,
      remind: this.cfg.remind !== false,
      skippedVersion: this.cfg.skipped || '',
      ...this.status,
    };
  }
}

// How long no one has used this computer, in seconds (0 when unknown: never idle then).
const IDLE_S = 5 * 60;
function idleSeconds() {
  try { return require('electron').powerMonitor.getSystemIdleTime(); } catch { return 0; }
}

function makeSelf(platform, fetchFn) {
  try {
    const { app } = require('electron');
    if (!app || !app.getPath) return null;
    const { SelfUpdate } = require('./selfupdate.js');
    const path = require('path');
    return new SelfUpdate({ platform, app, fetch: fetchFn, dir: path.join(app.getPath('userData'), 'updates') });
  } catch { return null; }
}

module.exports = { Updates, compare, pickAsset, parse, formatReleaseNotes, REPO };
