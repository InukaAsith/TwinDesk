# Plugins

A plugin is a feature in a folder: a `twindesk-plugin.json` saying what it is and what it needs, and a
`.js` file that TwinDesk runs on the computer. New features can be written this way without touching
the apps' `main.js`, `settings.js`, `ipc.js` or window pages. The same plugin runs on the Mac, Windows
and Linux, alone or in Multi-device, and talks to the same plugin on your other computers.

The design and the road from here are in [plugins-proposal.md](plugins-proposal.md). This page is the
part that's built.

| Part | File |
|---|---|
| What a plugin may ask for, which systems give it, the checks on a manifest, its settings and its page | `shared/plugin-model.js` |
| Finding, running and stopping plugins; their messages; the Plugins page's actions; the Local API | `shared/plugin-host.js` |
| The Plugins page and each plugin's page | `shared/ui-plugins.js` |
| The plugins that come with TwinDesk | `shared/plugins/<id>/` (today: `ping`, the example; `computer-use`, [computer-use-plugin.md](computer-use-plugin.md); `agent`, an AI agent inside TwinDesk, [agent-plugin.md](agent-plugin.md)) |
| Tests | `shared/test/plugins.js` |

## Where they live

- **Bundled:** `shared/plugins/<id>/` in the app. Off unless its manifest says `"default": true`.
- **Added by the person:** `<TwinDesk's folder>/plugins/<id>/` (Plugins › Add plugins › Install a
  plugin copies a folder there; Open shows it). Always off until switched on. A bundled plugin's id
  can't be taken by an added one.
- **What's on, and the settings:** `<TwinDesk's folder>/plugins.json`. A plugin's own files go in
  `ctx.dataDir()` (`<TwinDesk's folder>/plugin-data/<id>/`).

A plugin has two switches. **Enabled**, on the Plugins page, puts its page in the sidebar; disabled, the
page goes and the plugin stops. **On**, the switch on its own page, runs it, and only works while it's
enabled. A plugin without a page has only the first, which then switches it on as well. (A plugin that
was on before there were two counts as enabled.) `act({do: 'enable'})` is the Plugins page's switch;
`act({do: 'set'})` is the page's, and on enables it too.

Switching a plugin on or off takes effect at once. Pages are registered when the window loads, like every
page, so when the set of plugin pages changes (a plugin with a page installed, received through the mesh,
loaded by the Agent, or removed) the window loads again with the new list (`onPages` in
`shared/plugin-host.js`). A folder copied in by hand shows after a restart.

## Capabilities, and which systems give them

A plugin lists what it can't work without in `needs`, and what it uses when it's there in `wants`. It
gets exactly those in its `ctx`: anything it didn't ask for isn't there (`ctx.notify` is `undefined`
unless it asked for `notify`). The Plugins page shows the list in plain words.

| Capability | In ctx | Mac | Windows | Linux | Android, iPhone, TV, Web |
|---|---|---|---|---|---|
| `peer` | `ctx.peer` — the same plugin on the other devices | ✓ | ✓ | ✓ | — |
| `page` | a sidebar page (set by `page` in the manifest) | ✓ | ✓ | ✓ | — |
| `notify` | `ctx.notify(title, body)` | ✓ | ✓ | ✓ | — |
| `open` | `ctx.open(url or absolute path)` | ✓ | ✓ | ✓ | — |
| `files` | `ctx.pickFiles()` → paths | ✓ | ✓ | ✓ | — |
| `clipboard` | `ctx.clipboard.read()`, `.write(text)` | ✓ | ✓ | ✓ | — |
| `localApi` | its `ctx.handle()` ops answer `POST /v1/plugins/<id>/<op>` | ✓ | ✓ | ✓ | — |
| `net` | declared only: the network through Node | ✓ | ✓ | ✓ | — |
| `exec` | declared only: running programs through Node | ✓ | ✓ | ✓ | — |
| `input` | `ctx.input`: `move`, `click`, `drag`, `wheel`, `keys`, `type`, `releaseAll` (desktop points) — **only plugins that come with TwinDesk**; refused while mouse and keyboard sharing drives or is driven here, or someone used this computer's own mouse or keyboard in the last second | — (not yet) | ✓ | ✓ (Wayland: no `type`) | — |
| `windows` | `ctx.windows`: `list`, `front`, `focus`, `place`, `close`, `launch` — **only plugins that come with TwinDesk** | — (not yet) | ✓ | ✓ (X11) | — |
| `accessibility` | `ctx.ui`: `tree(windowId)`, `at(x, y)`, `act(rid, action, value)`, `status()` / `enable(on)` (Linux) — the controls of apps (UI Automation, the Mac's accessibility, AT-SPI) — **only plugins that come with TwinDesk**; `act` refused as input is | ✓ | ✓ | ✓ (AT-SPI with python3 and PyGObject; no positions on Wayland) | — |
| `screen` | `ctx.screen.displays()`, `.capture({display, rect, maxSide, format})`; `ctx.image.size()`, `.diff()` — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ (Wayland: an installed tool, every display in one picture) | — |
| `power` | `ctx.power.awake(on)` (the display stays on while any plugin holds it; let go when it stops), `.onLock(fn(how))` (this computer locked: powerMonitor, and logind's LockedHint on Linux), `.lock()` → Promise — **only plugins that come with TwinDesk** (shared/plugin-power.js) | ✓ | ✓ | ✓ | — |
| `messages` | `ctx.wire`: TwinDesk's own messages of the prefixes in the manifest's `messages`, to and from every connected device, of any version: `on(type, fn(msg, from))`, `send(to \| '*', {t, …})` → count — **only plugins that come with TwinDesk** (features moved out of the app keep their wire format) | ✓ | ✓ | ✓ | — |
| `devices` | `ctx.devices`: `list()` → `[{id, name, os}]` every connected device, of any TwinDesk (phones too); `known()` → `[{id, name, os, online}]` every device known here (Multi-device: through another one, or not there now); `onChange(fn)` (one came or went), `onUp(fn(id))`, `onDown(fn(id))` (devices already connected when the plugin starts come as `onUp` too); `actions(fn() → {deviceId: [action]})`: buttons on devices' rows in Overview › Paired (below); `retry()`: reach paired devices again now (one just woke up); `peer(id)` → `{id, name, os, online, app, plugins: {id: {v, state}}}` (app: `plugins`, `older`, `phone` or `unknown`: what that device said of its plugins); `pair(id)` → `{mode, here, there, ok, fix}`: whether this plugin works with that device now and what would fix it (below, Devices and pairs) | ✓ | ✓ | ✓ | — |
| `network` | `ctx.network`: `interfaces()` → `[{name, address, netmask, broadcast, mac}]` (IPv4, not internal), `address()` (the one TwinDesk gives out first), `macs()` (shared/plugin-network.js) | ✓ | ✓ | ✓ | — |
| `deck` | `ctx.deck`: actions and widgets on the Deck (below): `kind(k, {run, after})`, `state(key, {want, get})`, `widget(what, {run})`, `caps(fn)`, `refresh()` (shared/deck-ext.js) | ✓ | ✓ | ✓ | — |
| `electron` | `ctx.electron`: Electron itself, for windows of its own (the AirPlay receiver's) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `hooks` | `ctx.hooks.provide(name, fn)`: answers a named place in TwinDesk's own code (shared/app-hooks.js: `airplayTarget`, `fileReceived`, `cameraFrom`, `terminalUnit`, `hubBackup`, `callSound`, `callMute`, `callSoundView`, `callSoundDo`) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `app` | `ctx.app.service(name)`, `ctx.app.ready(name)` → Promise: what only the app's main has, served by name (shared/app-hooks.js: `iphones`, `hud` {show(kind, {key, vars})}, `rezume`, `phones` {link(), set?(), a2dp?()}, `gamepad` {loadPad?(), lane?(id)}, `camera` {on(), link?, peerName?(), hub?}, `phoneLink` {link(), adb(), cableSerial(id), winHelper? (Windows), receiver(), hubState(), policy(), folders(), callSound(), unasked()}, `terminal` {link | server (the Mac), hub?, names?, ps? (Windows), scopedPeer? (the Mac, Multi-device)}) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `settings` | `ctx.appSettings(section)`: a section of the app's own settings, kept there (pairs sync them): `get()` the live section, `set(partial)` through the app's own checks (saved, pushed), `save()` as it is, `onChange(fn)` when something else changed it (a pair, or the app's own page whose switch the plugin's feature hangs on) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `pairs` | `ctx.pairs`: Multi-device's two-way switches, one per pair of devices (shared/consent.js): `get(id, feature, dir)` that pair's switch (out: this computer's feature there, in: that device's here), `onChange(fn(id))`. One-to-one it's null: the one pair's switches are the app's settings (`ctx.appSettings`) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `plugins` | `ctx.plugins`: the person's own plugins, for the Agent making them (docs/agent-plugin.md, Making plugins): `dir()`, `list()`, `get(id)` (state, error, ops, last log lines), `check(id)` (the folder as it would load), `reload(id, on)` (loaded afresh, on or off) — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `tray` | `ctx.tray.items(fn() → [{label, click}])`: items in TwinDesk's tray (the menu bar's on the Mac), read each time the menu is made | ✓ | ✓ | ✓ | — |
| `helper` | `ctx.helper.request(op, args, ms)`: one of TwinDesk's native helper's ops, only those the manifest's `helper` names — **only plugins that come with TwinDesk** | ✓ | ✓ | ✓ | — |
| `shell` | `ctx.shell`: `run(file, args)` → stdout (no shell); `admin(script)` → `sh -c` as root after the system's password prompt (Linux: pkexec, Mac: osascript), rejects `cancelled` when declined; `ps(file.ps1, params, {admin})` (Windows: a script of its own folder, elevated with one UAC prompt) — **only plugins that come with TwinDesk** (shared/plugin-shell.js) | ✓ | ✓ | ✓ | — |

A capability marked first-party (`screen`, `input`, `windows`, `accessibility`, `power`, `messages`, `shell`, `helper`, `electron`, `hooks`, `app`, `settings`) is never given to a plugin added
by hand, whatever it asks: the Plugins page says "Only plugins that come with TwinDesk can use: screen".

The systems and their capabilities are `SYSTEMS` in `shared/plugin-model.js`. A plugin that needs
something a system doesn't give says so on the Plugins page and can't be switched on there. Phones,
TVs and TwinDesk Web don't run plugins (iOS can't load code at all); a plugin's
`ctx.peer.devices()` lists them with `has: false`.

**Not a sandbox yet.** A plugin runs in TwinDesk's own process, so `net` and `exec` are declared, not
enforced, and a plugin could `require()` anything. That's why added plugins stay off until switched
on, and why the Plugins page warns. Running each added plugin in its own process is the next step
(proposal, step 6); the `ctx` API is shaped so that plugins won't need to change for it.

## The manifest

```json
{
  "id": "ping",
  "name": "Ping",
  "version": "1.0.0",
  "description": "How long a message takes to reach each of your devices and come back.",
  "author": "TwinDesk",
  "homepage": "https://github.com/…",
  "engines": { "api": 1, "twindesk": ">=3.3.0" },
  "platforms": ["mac", "win", "linux"],
  "main": "main.js",
  "needs": ["peer", "localApi"],
  "wants": ["notify"],
  "page": { "title": "Ping", "icon": "link", "desc": "One line under the page's title." },
  "settings": [
    { "key": "every", "type": "number", "label": "Ping every (seconds)", "hint": "0: only when you press Ping now", "default": 0, "min": 0, "max": 3600 },
    { "key": "alert", "type": "bool", "label": "Tell me when a device stops answering", "default": false }
  ]
}
```

| Field | |
|---|---|
| `id` | 2–40 lowercase letters, digits and dashes, starting with a letter. Its messages, settings and page are keyed by it |
| `version` | `1.2.3` (a pre-release suffix is allowed) |
| `engines.api` | the plugin API it was written for; a TwinDesk with another one refuses it (now `1`) |
| `engines.twindesk` | `>=3.3.0`, or `>=3.3.0 <4`; anything else is refused |
| `platforms` | `mac`, `win`, `linux` (default all three) |
| `main` | a `.js` file inside the folder (default `main.js`) |
| `needs`, `wants` | capabilities, above. A `page` adds `page` to `needs` |
| `page` | `title`, `desc`, `icon` (one of `ICONS` in `plugin-model.js`; else `apps`) |
| `tools` | tools for AI agents (MCP): `[{op, description, input, remote}]`. `op` is one of its `ctx.handle()` ops, `input` a JSON Schema object of its arguments, `remote: true` lets other devices of the mesh call it here (only those the person allowed, below). Adds `localApi` to `needs` |
| `settings` | `bool`, `text` (`max`, `secret`), `number` (`min`, `max`), `choice` (`options: [{value, label}]`); each with `key`, `label`, `hint`, `default` |
| `default` | bundled plugins only: on until the person switches it off |
| `messages` | bundled plugins only: the prefixes of TwinDesk's own messages it owns (`["lock"]`: `lock.*`). Adds `messages` to `needs`; no two plugins may own the same one |
| `helper` | the native helper's ops it calls (`["deckMediaCtl"]`). Adds `helper` to `needs` (first-party) |
| `ui` | bundled plugins only: its window scripts and styles (`["ui.js", "ui.css"]`), loaded while it's enabled (below) |
| `pair` | what it needs on another device to work with it: `"both"` (itself there too: Clipboard), `"one"` (this side is enough), `"none"` (no other device; the default), or `{mode?, with?, devices?}`: `with` another plugin there instead (Share screen needs Receive screen), `devices` `"phones"` or `"computers"` (who it's for; `"all"` by default). The device bar, plugin pages and `device_plugins` read it (below, Devices and pairs) |
| `places` | the app's pages it adds to or takes from (`["deck"]`): they light up in the sidebar when it's turned on or off (a window script can say so too: `TdPlugin(id).places([...])`). Its own page lights up anyway. A bundled plugin must have one of the three (shared/test/ui-plugin-moves.js) |
| `schemes` | bundled plugins only: links of these kinds `ctx.open` opens too (`["spotify"]`); otherwise web pages and files only |

A bundled plugin's text (name, description, labels, hints, card titles) is translated like the rest of
TwinDesk: add its strings to `shared/lang`. A plugin added by hand is shown as written.

**A feature moved out of TwinDesk** (proposal, 2.1) exports `migrate(old, {dataDir})` next to `activate`:
the first time it runs, with no settings of its own yet, it gets TwinDesk's own settings (`settings.json`)
and returns its values; data that isn't a setting goes in its `dataDir()` (the app's folder is `appDir`), and
`$enabled: false` keeps it off when it was a module switched off in General › Modules (`shared/plugins/power`:
`app.keepAwake` → `awake`, `wake.peers` → `wake.json`).

A `secret` text setting (a password, a token) is kept sealed in plugins.json by the system's keychain
where Electron has one (shared/seal.js); the plugin reads it in the clear, the window never sees it.

Settings are drawn for you: on the plugin's page (where its page doesn't place them itself), or on the
Plugins page for a plugin without one. Values are checked against the definition every time they're
saved or read; a `secret` text is never sent to the window.

## The code

```js
exports.activate = (ctx) => {
  ctx.peer.on('ping', (d, from) => ({ pong: Date.now() }));          // a question from another device: the answer
  ctx.handle('now', async (args) => {                                   // a page button, or POST /v1/plugins/ping/now
    const d = ctx.peer.devices().find((x) => x.has);
    return d ? ctx.peer.ask(d.id, 'ping', {}) : null;
  });
  ctx.page(() => [{ title: 'Devices', rows: ctx.peer.devices().map((d) => ({ label: d.name, value: d.has ? 'on' : 'off' })) }]);
  const stop = ctx.every(60000, () => ctx.refresh());
  return { dispose() { /* close what isn't a ctx timer or handler */ } };
};
exports.deactivate = () => {}; // optional, as is dispose
```

`activate` may be `async`. If it throws, or its promise fails, the plugin is stopped and the error is
shown on its page. Switched off, the host runs `dispose()`, `deactivate()` and `ctx.onStop()`
functions, clears its timers and forgets its handlers.

### ctx

| | |
|---|---|
| `ctx.id`, `ctx.version`, `ctx.dir` | its id, version and folder |
| `ctx.system` | `{os: 'mac' \| 'win' \| 'linux', mesh, version, api, id(), name(), language()}`: `id()` and `name()` are this device's, `language()` the app's |
| `ctx.can(cap)` | whether it has a capability here (for `wants`) |
| `ctx.log(...)` | into TwinDesk's log, as `[plugin <id>]` |
| `ctx.dataDir()` | its own folder for files, made on first use |
| `ctx.settings()`, `ctx.save({key: value})`, `ctx.onSettings(fn(values))` | its settings |
| `ctx.handle(op, fn(args) → value)` | an action: the page's buttons, `/v1/plugins/<id>/<op>` with `localApi` |
| `ctx.page(fn() → cards)`, `ctx.refresh()` | its page, read again with every state push; refresh() pushes now |
| `ctx.state(fn() → value)` | its part of the window's state, `state.plugins.state[id]`, read with every push: what its window scripts draw |
| `ctx.toWindow(m)` | a bundled plugin with window scripts: a message (`{t, …}`) to them, heard with `TdPlugin(id).on(t, fn)`; for answers that stream in (the phone's texts), not state |
| `ctx.t(text, vars)` | in the app's language (a bundled plugin's words are in shared/lang; another's are only filled in) |
| `ctx.every(ms, fn)`, `ctx.after(ms, fn)` → cancel | timers stopped with it (every: at least 250 ms) |
| `ctx.onStop(fn)` | run when it's switched off or TwinDesk quits |
| `ctx.bin(data, buffer, mime)` | an answer with bytes (a picture): from `ctx.handle()` or `peer.on()`; arrives as `{data, bin, mime}`, in MCP as an image. At most 16 MB, in 128 KB pieces; through Bluetooth at most 64 KB |
| `ctx.onRevoke(fn(device?))` | the person here took back a device's permission, or pressed Stop: let go of what it was doing |
| `ctx.deviceName(id)` | a device's name (a handler's second argument is the calling device's id; none on this computer) |
| `ctx.peer.devices()` | `[{id, name, os, has, version}]` every connected device; `has`: the plugin is on there |
| `ctx.peer.send(to, op, data)` → count | to a device id, or `'*'` (every device that has it) |
| `ctx.peer.ask(to, op, data, ms?)` → Promise | the other side's `peer.on(op)` return value, or its error; 10 s by default |
| `ctx.peer.on(op, fn(data, from))`, `ctx.peer.onChange(fn)` | its messages; devices or their plugins changed |
| `ctx.notify`, `ctx.open`, `ctx.pickFiles`, `ctx.clipboard` | with their capabilities |

`op` names: a letter, then letters, digits, `_`, `.`, `-` (up to 64). A message's `data` is JSON, at most
256 KB.

### The page

A plugin's page is data, not code: the window draws it with its own parts (`TdPlugins.page()` keeps it
to these shapes, text only). Tabs: a card may name its `tab`; cards with tabs are shown one tab at a time
under a tab bar (the window's own Other devices and Settings cards in the last). A row may have up to three
`buttons` instead of one; a button may ask first (`confirm: 'Delete it?'`, Cancel runs nothing) and switch to
a tab once it ran (`tab: 'Chat'`). Tested in `shared/test/plugin-page-tabs-window.js`.

```js
[
  { title: 'Devices', note: { kind: 'info' | 'good' | 'warn' | 'bad', text: '…' }, rows: [
    { label: 'Gaming PC', hint: 'win', value: '2 ms', kind: 'good' },        // a value on the right
    { label: 'Ping all', button: { label: 'Ping now', op: 'now', args: {}, primary: true } }, // calls ctx.handle('now')
    { setting: 'every' },                                                    // one of its settings, here
    { label: 'Let the other computer wake {me}', vars: { me: 'nitro' },      // a switch: ctx.handle('wakeOn') gets {on}
      toggle: { on: true, op: 'wakeOn', disabled: false } },
  ], hide: ['key'] },             // settings that don't apply now: not drawn, not even under Settings
]
```

`vars` fill `{names}` in a row's label, hint and value. A bundled plugin's text is translated first, so
`{me}` stays a name, not part of the sentence to translate.

A card may be a chat instead (the Agent plugin's page): the window keeps it while the page is open and
changes it in place, so what's being written, the scroll and the opened steps stay.

```js
{ chat: {
  status: { text: 'Claude · ready', kind: 'good' },          // a line on top
  messages: [
    { from: 'you', text: 'What’s on my mesh?', at },         // you | agent | step | error | note
    { from: 'step', label: 'Mesh devices', sub: 'nitro', state: 'ok', detail: '{…}', result: '…', at },
    { from: 'agent', text: 'Two computers:\n- nitro\n- Ryzen9', at }, // **bold**, `code`, lists, ``` blocks
  ],
  send: { op: 'run', arg: 'prompt', placeholder: '…' },     // the box: ctx.handle('run') gets {prompt}
  busy: { text: 'Working · 12 s' }, stop: { op: 'stop', label: 'Stop' }, // while busy, Send is Stop
  disabled: 'Install it first.',                              // the box is off, and says why
  actions: [{ label: 'New conversation', op: 'reset' }], suggestions: ['…'], empty: { title, text },
  link: { op: 'open' },                                       // a link clicked in a message: ctx.handle('open') gets {url}
} }
```

So a plugin can't put HTML or script in the window, and the same page could later be drawn by a phone.

### Its own HTML page (`page.html`)

`"page": { "title": …, "html": "ui/index.html" }` draws that file of the plugin's folder on its page, above its
cards and settings, for what cards can't do (an editor, a board). Any plugin may have one, added by hand too:

- **Served** from `tdplugin://<id>/…` (`shared/plugin-frame.js`, registered in each `main.js` before ready,
  handled by the host's `start()`): files of its folder only, never through a link out of it, only file types
  a page uses, only while it runs. The windows' own policy allows frames from `tdplugin:` and nothing else.
- **Its policy is TwinDesk's**, on every file: `default-src 'none'`; scripts, styles, pictures, fonts and media
  from `tdplugin://<id>` (inline too); `connect-src 'none'` (no `fetch`, XHR or WebSockets), no frames,
  workers, objects, forms sent anywhere or `<base>`.
- **The frame**: `sandbox="allow-scripts allow-forms"`, no same-origin (an opaque origin: no storage, no access
  to the window or Node), no popups, no navigating the window.
- **The bridge** (`shared/ui-plugins.js` `pluginFrame`, and the helper `tdplugin://<id>/_td/page.js`):
  `TwinDesk.call(op, args)` runs one of its own plugin's ops as its buttons do (an op name, at most 256 KB
  of arguments), `TwinDesk.onState(fn)` gets its `ctx.state()`, `TwinDesk.theme` the app's colours as
  `--td-*` variables; the frame's height follows its content. Messages are taken from its own frame only.
- It's loaded again when the plugin is (`since`, the time it started, in its URL), and gone while it's off.
- Its colour scheme is the window's, on the frame and on the page (`scheme=` in its URL, set by the helper
  before it draws, then with each theme): when they differ, Chromium paints the page's canvas opaque, white
  under a dark window's light text (seen on Ryzen9's Shared notepad 2.0.0).

Tests: `shared/test/plugin-frame.js` (the manifest, what's served and refused, the window's policy) and
`shared/test/plugin-frame-window.js` (a real sandboxed window: the bridge, and what the page can't reach).

### Window scripts (bundled plugins)

A plugin that comes with TwinDesk may bring window code of its own, when a page made of cards isn't
enough (pictures, a now-playing card, a part of another page). Its manifest's `ui` lists the files;
shared/plugin-ui.js writes them into every app window right after shared/ui-plugins.js, while the plugin is
enabled (a change shows after the window restarts, as pages do). They use the window's own parts (`UI`),
fill the app's slots (`UI.airplayCard`, `UI.airplayPlaying` …: the pages draw without them otherwise), and
talk to their plugin through `TdPlugin(id)`:

```js
const P = TdPlugin('airplay');
const a = P.state(s);              // ctx.state()'s value, in the window's state
P.call('set', { on: true });       // ctx.handle('set')
P.on('sms.new', (m) => {});        // each ctx.toWindow({t: 'sms.new', …})
```

A plugin added by hand never has window code: its page is data (above).

### The Deck

With `deck`, a plugin runs tiles, fills the Deck's state and answers widgets' taps, on every Deck of this
computer (the phones', TwinDesk Web's, Multi-device's). The phones draw tiles from catalogs they carry, so
a plugin takes over a kind or a state key they already know (OBS Studio: `obs`; Spotify: `spotify`;
Coding agents and builds: the `agents` and `builds` state and the `build` widget's tap):

```js
ctx.deck.kind('obs', { run: (action) => obs.run(action.what, action.name), after: 400 }); // its state again 400 ms later
ctx.deck.state('obs', { want: ({ widgets, uses, req }) => req.obs || uses('obs'), get: () => obs.state() });
ctx.deck.widget('build', { run: (action) => ctx.open(urlOf(action)) });
ctx.deck.caps(() => ({ spotify: true, spotifyModes: true }));
```

`want` is asked first, so nothing is tried while no tile, widget or editor needs it. A kind no plugin
runs isn't offered (`obs`, `spotify`), and its tile says "Not on this computer". Switched off, all of it
goes, and the devices are told at once.

### Buttons on devices (Overview)

With `devices`, `ctx.devices.actions(fn)` puts buttons on devices' rows in Overview › Paired, on all six
apps. `fn` is read again with every state push and returns, per device id:

```js
{ 'device-id': [{ op: 'wake', args: { id }, label: 'Wake', when: 'offline',   // offline | online | any
  busy: false, hint: 'Waking {name}…', vars: { name: 'Ryzen9' } }] }        // hint: the row's line while busy
```

A press calls `ctx.handle(op, args)`. The apps' own code reaches them too: `host.deviceRun(id, op)` and
`host.deviceIds(op)` (Multi-device's manager wakes a computer through the Power plugin's `wake`).

## Devices and pairs

Every device tells the others what plugins it has and their state (`plugin.hi`'s `ps`, below). From that and a
plugin's `pair` (the manifest), the host works out whether the plugin works with each device and what would fix it
(`shared/plugin-pairs.js`), for the plugin (`ctx.devices.pair(id)`), the app's pages and Debug (`device_plugins`):

| `there` | | `fix` |
|---|---|---|
| `on` | on there (or, with `with`, the plugin it needs) | |
| `off` | installed there, off | `askThere`: ask that device to turn it on (`perm.ask` `plugin.on`; MCP `device_request what=plugin.on`) |
| `missing` | not there: an older build without it | `updateThere` |
| `error` | it failed to start there | `checkThere` |
| `offline` | the device isn't connected: nothing works with it now | `wake` (a computer), `connect` (a phone: open its app) |
| `builtin` | a phone: its app has its side built in | |
| `older` | a TwinDesk that sends no states: its features are built in | |
| `n/a` | `pair` `none`: no other device needed | |

`ok` is true when it's on here, the device is connected and, for `both` and `with`, the other side is `on`, `builtin`
or `older`; off here,
`fix` is `turnOnHere`. A plugin for phones only (`devices: "phones"`) isn't listed against a computer, and the other
way round, and nor is one that doesn't fit this system.

The window shows it (`shared/ui-pairbar.js`, from `state.plugins.pairs`): under each page's title, whether that page's
plugins work with the device picked in the device bar (`shared/ui-devbar.js`), or, on a page for every device
(Clipboard, Notifications, a plugin's own page), with which ones; what's wrong with each other one, with its fix as a
button where the app can do it (Turn on here; Ask {device} to turn it on, through `perm.ask` `plugin.on`, in
Multi-device; Wake {device}, through the Power plugin's Wake-on-LAN, or saying it never told how; Connect a phone
that's nearby; Update it from Debug and Show its log, opening Debug on that device: no device can make another
update itself, and Debug's Update sends it an installer); and a mark in the sidebar on the features that don't work with the picked device (not for one that's
only off-line). A page belongs to the plugins whose own page it is or whose `places` name it.

## On the wire

Two message types, carried on the session or the mesh like any other (an app without plugins ignores
them):

| Message | | |
|---|---|---|
| `plugin.hi` | `{v: 1, pl: {id: version}, ps: {id: [version, state]}}` | `pl`: the plugins on here that use `peer` (messages go only to those); `ps`: every plugin here, on or not (state `on`, `off`, `error`, `unfit`), for the pair status. Sent when a device connects and whenever one is switched on or off; an older app sends no `ps` |
| `plugin` | `{p: id, op, d, q?}` | a message for plugin `p`; with `q`, a question |
| `plugin` | `{p: id, r: q, d \| e}` | the answer to question `q`, or its error |
| `plugin` | `{p: id, r: q, x: 1, part, more, d?, m?, b}` | an answer with bytes (`ctx.bin()`): part 0 has `d` and the type `m`; `b` is a base64 piece of 128 KB at most; the next piece goes only while the socket has under 512 KB queued |
| `plugin` | `{p: id, tool: op, d: args, q}` | an agent's call of a remote tool, from another device; refused (`not allowed`) unless the person here allowed that device |

A message goes only to the plugin of that id, and only while it's on with `peer`. A question to a
plugin that's off is answered with an error at once.

## The Local API

With General › Local API on (docs/local-api.md):

- `GET /v1/plugins` → `[{id, version, on, ops}]` (`ops`: the actions it answers, with `localApi`)
- `POST /v1/plugins/<id>/<op>` with a JSON body → what `ctx.handle(op)` returns (500 with its error)

```sh
curl -s -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:$PORT/v1/plugins/ping/now
```

## Tools for agents, and other devices

A plugin's `tools` are what an AI agent (Claude Code, any MCP client) can call:

- `POST /v1/plugins/<id>/tools/<op>` with `{device, args}` → `{data}`, or `{data, bin, mime}` for `ctx.bin()`.
  `device`: `self` (or nothing) for this computer, or a connected device's name or id.
- `tools/twindesk-mcp` lists every tool of the plugins on here as `<plugin>_<op>`, with a `device`
  argument for remote ones, and returns pictures as MCP images.

A tool marked `remote` runs on another computer only if **the person there** allowed this computer, on the
plugin's page (or the Plugins page) under **Other devices**. They choose **for an hour** or **until I switch it off**,
see who's using it now and the last thing it did, and **Stop** takes every permission back at once
(the plugin hears `ctx.onRevoke`). A device that asks and isn't allowed is shown there too. It can also
**ask** for it (`device_request what=plugin.grant`, docs/debug.md, Asking): the person here answers For an
hour or Always in a notification, and Debug › Permissions lists it with Revoke. The first use
by a device (and again after 5 minutes without one) shows a notification on that computer.

## Writing a new feature as a plugin

1. Make `shared/plugins/<id>/` (to ship it with TwinDesk) or any folder (to install it on your own).
2. Write the manifest: ask only for what it needs.
3. `exports.activate = (ctx) => { … }`: handlers, page, peer messages.
4. Test it like `shared/test/plugins.js` does: a `PluginHost` with a fake mesh or session, no Electron.
5. Enable it in Plugins (its page appears in the sidebar), then switch it on there.

**With Claude:** Plugins › Add plugins › **Download skills for plugins** saves `twindesk-plugin-skills.zip`
(`shared/plugin-skills`, made by `shared/zipstore.js`): two Claude Code skills, `twindesk-plugin` (make or change a
plugin, with a working starter and its test in `templates/`) and `twindesk-plugin-review` (check one against these
rules), and the guide for people, `docs/plugin-guide.pdf` (from `docs/plugin-guide.html`:
`electron tools/plugin-guide-pdf.js`). Change them with the plugin system: `shared/test/plugin-skills.js` runs the
starter in a real host.

What a plugin can't do yet: run code on phones, or add actions the phones' own Deck catalogs don't have
(a new kind shows in this computer's Deck editor only). The proposal's 2.1 lists what each of today's features is waiting for. Those are the next extension points (proposal, 4.5 and 4.6); until then, a
feature that needs them is built in the usual way. [computer-use-plugin.md](computer-use-plugin.md)
works out the screen, input and windows capabilities for a computer-use plugin.
