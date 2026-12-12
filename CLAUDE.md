# TwinDesk: notes for Claude

## Plugins: the sidebar animation

Every plugin, bundled or not, looks the same in the sidebar when it's turned on or off. `shared/ui-plugin-moves.js`
and `.css` draw it in every window (Mac, PC, Linux, both modes). A plugin never animates the sidebar itself: it only
says which tabs are its own, and the script does the rest.

**The look:**

| Turned | Its tab is in the sidebar | Its tab is not in the sidebar (a phone's tab while a computer is picked, the Deck without tiles) |
|---|---|---|
| on | the tab slides in and glows in the accent colour (`td-move-in`), whether or not it was there before | a copy slides in where it would be, glows, and fades away (`td-move-peek`) |
| off, the tab stays (another's or the app's: OBS Studio on the Deck) | the tab turns red with a line through its name (`td-move-strike`), with no copy | a red, struck copy shows where it would be and fades (`td-move-peek` + `td-move-strike`), never folding |
| off, the tab goes (its own) | a red, struck copy folds away where it was (`td-move-out`) | the same, where it would be |

- Each tab has at most one copy at a time. If a plugin is turned on and off quickly, the newer copy replaces the
  older one.
- A tab belongs to the plugin whose window script made it (`TdPlugin.owners`, recorded by `shared/plugin-ui.js`
  from `UI.tab`). While that plugin is off, its tab isn't there for a plugin that only adds to it (OBS, Spotify
  and Coding agents and builds with the Deck, Photo backup with Photos, Phone folders with Phone Files): that one lights up Plugins
  instead, with no copy of the tab.
- Two plugins that are really one feature (Calls and its call sound) are one plugin with one tab, not one plugin adding
  to another's tab: Call sound was merged into Calls (shared/plugins/calls/sound.js) for that, Phone battery alerts into
  Notifications, and Camera sharing into Camera.
- Plugins that change together (one switch turning several, or quick toggles) light each tab once, with one note:
  those with a place first ("Deck turned off: Deck · OBS Studio turned off"); Plugins glows only if nothing else
  lit. A newer look on a tab isn't cut short by an older one's end. A plugin turned on is shown at the next state (or 300 ms later), once it has said its state.
- If a tab isn't in the sidebar, a note at the sidebar's foot also says "{name} turned on/off: {tabs}".
- If none of a plugin's tabs is in the window at all, the Plugins tab glows instead, and the note appears.
- When the person asks for less motion, the glow and the red stay, but nothing slides or folds.

**How a plugin says where it shows** (a new or moved plugin must do at least one; `shared/test/ui-plugin-moves.js`
checks every bundled plugin):

1. **Its own page:** a manifest `page` gives a `plugin-<id>` tab, which counts automatically.
2. **Its window script:** `TdPlugin('<id>').places(['media'])` (shared/plugin-ui.js), for the app's pages it adds to
   or takes from.
3. **Its manifest:** `"places": ["deck"]`, for plugins without a window script (the Deck's: OBS, Spotify, Coding
   agents and builds).
4. **A core page that draws it:** that page calls `TdPlugin('<id>').places([...])` (as `shared/ui-camera.js` does
   for Camera).

**Rules:**
- Place ids are page ids: the `id` of `UI.tab({ id })`, which becomes the button's `aria-controls="page-<id>"`.
- Don't add new animation classes or per-plugin special cases. If a plugin seems to need one, change the shared
  script for every plugin and update its test.
- A tab that's hidden (`[hidden]` on it or on a group around it) still exists in the DOM, so name it in `places`
  even when it's usually hidden. The copy shows where it would be.
- To check the result in the real app, start TwinDesk with `--remote-debugging-port=9229`, toggle the plugin with
  `window.macshare.plugin({do: 'set', id, on})` over the DevTools protocol, and watch for the `td-move-*` classes.

## Plugins: off means not in memory

- The host (`shared/plugin-host.js`) is the only thing that loads a plugin's files: it requires its main when the
  plugin turns on and, when it turns off (or fails to start), drops every file of its folder from require's cache
  and from the modules that required them. Turned on again, the plugin loads afresh.
- Nothing of the app's own (the mains, `shared/*.js`, the platforms' files) may `require` a file under
  `shared/plugins/`. Something only a main can give a plugin (a native driver, `callaudio.js`) is served through
  `Hooks.serve(...)` and required inside that service's function, so it loads only when the plugin asks.
- The window loads every bundled plugin's window scripts (manifest `ui`), on or off: they're small, and reloading the
  window to drop them cost the animation and turning several on in a row. So a plugin's window part draws nothing
  while it's off: its `TdPlugin(id).state(s)` is null then, and its tabs' `hidden(s)` and its cards check it.
- Out of require's cache isn't out of memory: anything of the app's that still holds one of the plugin's functions
  keeps all of its code. A plugin hands a listener to the app's long-lived objects (a link, the hub, its bus,
  Electron's `app`, `ipcMain`) only through `shared/plugin-gate.js` (`const g = gate(); ctx.onStop(() => g.stop());`
  right where it's made, then `g.link(link)` / `g.hub(hub)` / `g.wrap(fn)`), or takes it off itself in `ctx.onStop`,
  before anything else there that could throw. Engines written for the app get the gated link, not the raw one.
- `shared/test/plugins-off.js` checks all of this for every bundled plugin on every system: off at start, on,
  off again, on again; `shared/test/plugins-freed.js` that each one is garbage collected once off (with stand-ins
  of the app that keep every listener for good).

## Plugins: tests

Every plugin moved out of the app (or written new) comes with `shared/test/plugin-<id>.js`. It needs positive cases
(it does its job: messages, hooks, page actions, settings) and negative ones (bad or unknown input refused, nothing
done while what it needs is off or missing, its hooks gone and the app told when it's turned off). It also needs a
manifest check (it fits each system it says it runs on, and its `places`). `plugins-off.js` covers loading for all
of them.
