# Bundled plugins: the rules TwinDesk's repo checks

Only for a plugin shipped in the TwinDesk repo (`shared/plugins/<id>/`). Read the repo's `CLAUDE.md` and
`docs/plugins.md` too; these are the parts its tests enforce.

## Off means out of memory

- The plugin host (`shared/plugin-host.js`) is the only thing that loads a plugin's files: it requires its main
  when it's turned on and, when it's turned off (or fails to start), drops every file of its folder from
  require's cache. Turned on again, it loads afresh.
- Nothing of the app's own (the mains, `shared/*.js`, the platforms' files) may `require` a file under
  `shared/plugins/`. Something only a main can give a plugin is served with `Hooks.serve(name, …)`
  (shared/app-hooks.js) and reached with `ctx.app.ready(name)`; require it inside that service's function so it
  loads only when asked.
- Anything of the app's that still holds one of the plugin's functions keeps all its code. A listener on the
  app's long-lived objects (a link, the hub, its bus, Electron's `app`, `ipcMain`) goes through
  `shared/plugin-gate.js`, made right where the plugin starts:

  ```js
  const { gate } = require('../../plugin-gate.js');
  const g = gate();
  ctx.onStop(() => g.stop());          // first thing in onStop, before anything that could throw
  const link = g.link(rawLink);        // its on/once gated
  const hub = g.hub(rawHub);           // the hub, and its bus's on/onPeer
  const fn = g.wrap(listener);         // one listener
  ```

  Engines written for the app get the gated link, never the raw one.
- The window loads every bundled plugin's window scripts on or off, so a window script draws nothing while its
  plugin is off: `TdPlugin(id).state(s)` is null then, and its tabs' `hidden(s)` and cards check it.
- `shared/test/plugins-off.js` (off at start, on, off, on again, on every system) and
  `shared/test/plugins-freed.js` (garbage collected once off) check every bundled plugin.

## The sidebar animation (where it lights up)

Every plugin looks the same in the sidebar when it's turned on or off; `shared/ui-plugin-moves.js` draws it. A
plugin never animates the sidebar itself: it only says which tabs are its own. It must say where it shows, at
least one of:

1. its own page (a manifest `page` gives a `plugin-<id>` tab);
2. its window script: `TdPlugin('<id>').places(['media'])` for the app pages it adds to or takes from;
3. its manifest: `"places": ["deck"]` (plugins without a window script);
4. a core page that draws it calls `TdPlugin('<id>').places([...])`.

Place ids are page ids (the `id` of `UI.tab({ id })`). A hidden tab still counts: name it anyway. Don't add
animation classes or per-plugin special cases. Two plugins that are really one feature are one plugin.
`shared/test/ui-plugin-moves.js` checks every bundled plugin.

## Window scripts

`"ui": ["ui.js", "ui.css"]` in the manifest; loaded into every window right after shared/ui-plugins.js. They use
the window's own parts (`UI.el`, `UI.row`, `UI.switch`, `UI.select`, `UI.button`, `UI.card`, `UI.tab`) and talk to
their plugin only through `TdPlugin(id)`:

```js
const P = TdPlugin('my-plugin');
P.places(['my-page']);
UI.tab({ id: 'my-page', title: 'My page', icon: 'apps', hidden: (s) => !P.state(s),
  build(body) { /* … */ return (s) => { const v = P.state(s); if (!v) return; /* draw */ }; } });
P.call('set', { on: true });      // its ctx.handle('set')
P.on('thing.new', (m) => {});     // ctx.toWindow({t: 'thing.new', …})
```

Follow reference/ui.md for accessibility.

## Words in every language

Every string the plugin shows (name, description, labels, hints, card titles, notes, window script text) is a
key in all of `shared/lang/*.js` (en, de, es, he, pt-BR, ru, tr, zh-CN), in the same style as the rest. Use
`{vars}` for names.

## A feature moved out of the app

Export `migrate(old, {dataDir, appDir})` next to `activate`: the first time it runs with no settings of its own, it
gets the app's `settings.json` and returns its values (data that isn't a setting goes in `dataDir`);
`$enabled: false` keeps it off when it was a module switched off before. Keep the feature's wire format: its
messages go through `messages` / `ctx.wire`, never through the `plugin` envelope.

## Its test

Every bundled plugin comes with `shared/test/plugin-<id>.js` (run with `node`): positive cases (messages,
hooks, page actions, settings), negative ones (bad or unknown input refused, nothing done while what it needs is
off or missing, its hooks gone and the app told when it's turned off) and a manifest check (it fits each system
it says, and its `places`). Then run `plugins-off.js`, `plugins-freed.js`, `ui-plugin-moves.js` and the i18n
tests.
