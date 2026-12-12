// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Debug (docs/plugins-proposal.md, 2.1, Wave 4): the Debug page (shared/ui-debug.js, the app's) as a plugin. The work
// stays the app's (shared/meshdebug.js, the permission asks), and so does whether other devices may debug this one:
// turned off, only the page (and General's Debug card) goes, as General › Modules' Debug did; asks still come as
// notifications. It runs so the page shows (TdPlugin('debug').running); this side holds nothing.
'use strict';

// General › Modules' Debug switched off before it was a plugin: it stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('debug') ? { $enabled: false } : {});

exports.activate = () => {};
