// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Activity (docs/plugins-proposal.md, 2.1, Wave 4): clipboard, notifications, files and calls on one page, newest
// first. It is its window scripts only (./timeline.js, ./ui.js): they read what the window's state already has and
// fetch nothing, so this side holds nothing; it runs so the page shows (TdPlugin('activity').running), and turned off
// the page goes. General › Modules' Activity became its on and off.
'use strict';

// A module switched off in General › Modules: the plugin stays off.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('activity') ? { $enabled: false } : {});

exports.activate = () => {};
