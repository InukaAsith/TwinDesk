// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The main window's loading picture (shared/ui/boot.css) goes: the page has drawn itself, or couldn't.
// eslint-disable-next-line no-unused-vars
const Boot = {
  done() {
    'use strict';
    const el = document.getElementById('boot');
    if (el) el.remove();
  },
};
setTimeout(Boot.done, 15000); // whatever happens
