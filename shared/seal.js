// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A secret at rest (a password, a token): sealed by the system where Electron has a way (safeStorage:
// the Keychain on a Mac, DPAPI on Windows, the Secret Service on Linux), else kept as is.
//   seal(text)   → 'enc:<base64>' | 'plain:<text>' | '' (nothing to keep)
//   unseal(v)    → the text; '' when it can't be opened (another user's or computer's). A value without
//                  either prefix is taken as it was written before sealing (plugins' secrets in plugins.json).
// What the Deck's OBS password and GitHub token used (settings.deckObs.pass, settings.deckGitHub), so those
// open here too; plugins' secret settings are kept this way (shared/plugin-host.js).
'use strict';

let SAFE;
function safe() {
  if (SAFE !== undefined) return SAFE;
  try {
    const { safeStorage } = require('electron');
    SAFE = safeStorage && typeof safeStorage.isEncryptionAvailable === 'function' ? safeStorage : null;
  } catch (_) { SAFE = null; }
  return SAFE;
}

function seal(text) {
  if (!text) return '';
  const s = safe();
  try { if (s && s.isEncryptionAvailable()) return 'enc:' + s.encryptString(String(text)).toString('base64'); } catch (_) { /* as is */ }
  return 'plain:' + String(text);
}

function unseal(v) {
  if (typeof v !== 'string' || !v) return '';
  if (v.startsWith('plain:')) return v.slice(6);
  if (v.startsWith('enc:')) {
    const s = safe();
    try { return s ? s.decryptString(Buffer.from(v.slice(4), 'base64')) : ''; } catch (_) { return ''; }
  }
  return v;
}

const sealed = (v) => typeof v === 'string' && (v.startsWith('enc:') || v.startsWith('plain:'));

module.exports = { seal, unseal, sealed, _use: (s) => { SAFE = s; } };
