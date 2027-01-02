// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One module page script, loaded only when a module it serves is on (shared/modules.js):
//   <script src="../shared/ui/modload.js" data-src="ui-terminal.js"></script>
// in place of <script src="ui-terminal.js">. document.write keeps the scripts' order: the page
// script runs right here, before the parser goes on (a script added with createElement would run
// after ui-start.js / app.js).
'use strict';

(function () {
  const me = document.currentScript;
  const src = me && me.dataset.src;
  if (!src || !window.TdModules) return;
  if (me.dataset.if && !new URLSearchParams(location.search).has(me.dataset.if)) return; // plugins' part of the window, only while one adds to it
  const list = src.split(' '), on = list.filter((x) => TdModules.scriptOn(TdModules.off || [], x));
  if (me.dataset.else && on.length < list.length) return void document.write(me.dataset.else); // the whole window in one file (tools/join-scripts.js), but not with a module off
  for (const x of list) if (!on.includes(x)) for (const m of TdModules.SCRIPTS[x.split("/").pop()] || []) if (!TdModules.skipped.includes(m)) TdModules.skipped.push(m); // General › Modules still lists them
  // A package has those that follow each other in one file too (tools/join-scripts.js): for when none of them is off.
  const load = me.dataset.joined && on.length === list.length ? [me.dataset.joined] : on;
  document.write(load.map((x) => `<script src="${x.replace(/[^\w./-]/g, '')}"></` + 'script>').join(''));
})();
