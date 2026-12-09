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

Switching a plugin on or off takes effect at once. A plugin installed while the window is open gets
its sidebar page after a restart: pages are registered when the window loads, like every page.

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

A capability marked first-party (`screen`, `input`, `windows`, `accessibility`) is never given to a plugin added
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
| `ctx.system` | `{os: 'mac' \| 'win' \| 'linux', mesh, version, api}` |
| `ctx.can(cap)` | whether it has a capability here (for `wants`) |
| `ctx.log(...)` | into TwinDesk's log, as `[plugin <id>]` |
| `ctx.dataDir()` | its own folder for files, made on first use |
| `ctx.settings()`, `ctx.save({key: value})`, `ctx.onSettings(fn(values))` | its settings |
| `ctx.handle(op, fn(args) → value)` | an action: the page's buttons, `/v1/plugins/<id>/<op>` with `localApi` |
| `ctx.page(fn() → cards)`, `ctx.refresh()` | its page, read again with every state push; refresh() pushes now |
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
to these shapes, text only):

```js
[
  { title: 'Devices', note: { kind: 'info' | 'good' | 'warn' | 'bad', text: '…' }, rows: [
    { label: 'Gaming PC', hint: 'win', value: '2 ms', kind: 'good' },        // a value on the right
    { label: 'Ping all', button: { label: 'Ping now', op: 'now', args: {}, primary: true } }, // calls ctx.handle('now')
    { setting: 'every' },                                                    // one of its settings, here
  ], hide: ['key'] },             // settings that don't apply now: not drawn, not even under Settings
]
```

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

## On the wire

Two message types, carried on the session or the mesh like any other (an app without plugins ignores
them):

| Message | | |
|---|---|---|
| `plugin.hi` | `{v: 1, pl: {id: version}}` | the plugins on here that use `peer`; sent when a device connects and whenever one is switched on or off |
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
5. Enable it in Plugins (its page appears in the sidebar; after a restart if it was installed while the window was open), then switch it on there.

What a plugin can't do yet: use the rest of the native helper (Bluetooth, sound), add Deck tiles,
or run code on phones. Those are the next extension points (proposal, 4.5 and 4.6); until then, a
feature that needs them is built in the usual way. [computer-use-plugin.md](computer-use-plugin.md)
works out the screen, input and windows capabilities for a computer-use plugin.
