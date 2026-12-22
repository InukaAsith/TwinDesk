# Plugins

General › Plugins & Modules › Open, or a right click on the sidebar, on Windows, Mac and Linux, one-to-one and in Multi-device:

- **Installed**: the features that come with TwinDesk and the plugins you added, each with a switch and Uninstall.
- **Updates**: newer versions of your plugins. Nothing updates by itself.
- **Browse**: the store, and the features you uninstalled.

**The features that come with TwinDesk** are all installed at first. Uninstalling one switches its module off (the
same as its switch) and takes it out of the lists after a restart. Its files and settings stay, and
Install in Browse brings it back. Mouse, keyboard and the main pages can't be uninstalled. Login & UAC and Phone
unlock can, except in Professional, where they're built in.

**The store** is [twindesk-plugins](https://github.com/InukaAsith/twindesk-plugins): plugins come in by pull request
and are listed once accepted. The list is signed with a key only that repo's publishing has (Ed25519), and each
download has to match its SHA-256 in it. An older list than the last one seen is refused.

**By hand**: switch on *Allow plugins loaded by hand* at the bottom of Installed, then *Load a plugin*. Off at
first; switching it off stops those plugins.

**What a plugin can do.** It runs inside TwinDesk, not in a sandbox. What it asks for is shown before it's installed,
and TwinDesk's own functions are given to it only for that, but its code could do more. That's why the store's
are read first, and why loading by hand is off.

**With no plugins**, TwinDesk loads one small file at start and nothing else: no timers of plugins, no network, and the
window exists only while it's open.

## Making one

A folder with `twindesk-plugin.json` and `main.js`; `plugins/ping` in twindesk-plugins is a complete example.

```json
{
  "id": "ping", "name": "Ping", "version": "1.0.0",
  "description": "…", "author": "…", "license": "GPL-3.0",
  "engines": { "api": 1, "twindesk": ">=3.4.0" },
  "platforms": ["mac", "win", "linux"],
  "main": "main.js",
  "needs": ["peer"], "wants": ["notify"],
  "page": { "title": "Ping", "html": "ui/index.html" },
  "settings": [{ "key": "every", "type": "number", "label": "Every (seconds)", "default": 0, "min": 0, "max": 3600 }]
}
```

`needs` are required, `wants` are used if there. `page.html` is optional: without it the plugin's page is the rows of
`ctx.page()`, inside the Plugins window.

```js
exports.activate = (ctx) => {
  ctx.peer.on('ping', () => ({ at: Date.now() }));                       // another computer's plugin asks
  ctx.handle('now', () => ctx.peer.ask(ctx.peer.devices()[0].id, 'ping')); // the page's button
  ctx.page(() => [{ title: 'Ping', rows: [{ label: 'Now', button: { label: 'Ping', op: 'now' } }] }]);
};
```

| Always there | |
|---|---|
| `id` `version` `dir` `can` `log()` | `can.notify` is true when that was given |
| `system` | `os` `arch` `mesh` `version` `api` `name()` `id()` `language()` |
| `dataDir()` | a folder of its own, deleted with it |
| `settings()` `save()` `onSettings()` | what `settings` in the manifest declares |
| `secret.get()` `secret.set()` | kept encrypted by the system where it can |
| `handle(op, fn)` `page(fn)` `state(fn)` `refresh()` | its page |
| `every(ms, fn)` `after(ms, fn)` `onStop(fn)` | stopped with the plugin |

| Asked for | Gives |
|---|---|
| `peer` | `peer.devices()` `send()` `ask()` `on()` `onChange()`: the same plugin on the other computers |
| `remote` (with `peer`) | `remote.on(op, fn)` `allowed(device)` `onRevoke(fn(device))`: what only the devices allowed here may ask for |
| `notify` | `notify(title, body, onClick)` |
| `open` `files` `clipboard` `devices` | `open(link or path)`, `pickFiles()`, `clipboard.read()/write()`, `devices.list()` |
| `net` `exec` | nothing given: it says the plugin uses the internet, or runs a program |

An HTML page has `TwinDesk.call(op, args)` and `TwinDesk.onState(fn)`. It loads only files of its own folder, with no
network; that goes through `main.js`. The same plugin works one-to-one and in Multi-device: `peer.devices()` has
one computer or several. A message is at most 256 KB.

**What other computers may do here.** `peer.on(op, fn)` answers the same plugin on every connected computer. For what
the person should decide first (showing the screen, running something), ask for `remote` and use
`remote.on(op, fn)`: only the devices they allowed, in the plugin's rows in the Plugins window on this computer,
get through, for an hour or until switched off. The others' `peer.ask()` fails with `not allowed`. Nobody is allowed at
first, a plugin can't allow a device itself, and an answer isn't sent once the device isn't allowed any more.
`remote.onRevoke(fn)` is called then too, so the plugin lets go of what it was doing. An older TwinDesk refuses a
plugin that needs `remote`.

The format and the runner come from [icariantk](https://github.com/icariantk)'s plugin system (#497).
