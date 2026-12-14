# ctx: what a plugin gets

`exports.activate = (ctx) => { … }` (may be `async`; may return `{ dispose() {} }`). Optional
`exports.deactivate = () => {}`. Switched off (or TwinDesk quits), the host runs `dispose()`, `deactivate()`
and every `ctx.onStop` function, clears its timers and forgets its handlers.

## Always there

| | |
|---|---|
| `ctx.id`, `ctx.version`, `ctx.dir` | its id, version, folder |
| `ctx.system` | `{os: 'mac' \| 'win' \| 'linux', mesh, version, api, id(), name(), language()}` |
| `ctx.can(cap)` | whether a capability is there (for `wants`) |
| `ctx.log(...)` | into TwinDesk's log as `[plugin <id>]` |
| `ctx.dataDir()` | its own folder for files (`<TwinDesk's folder>/plugin-data/<id>/`), made on first use |
| `ctx.settings()`, `ctx.save({k: v})`, `ctx.onSettings(fn)` | its settings |
| `ctx.handle(op, fn(args, fromDevice?) → value)` | an action: page buttons and switches, the Local API, tools |
| `ctx.page(fn() → cards)`, `ctx.refresh()` | its page (read again on every state push); refresh pushes now |
| `ctx.state(fn() → value)` | its part of the window's state (`state.plugins.state[id]`), for bundled window scripts |
| `ctx.t(text, vars)` | in the app's language (bundled: from shared/lang; others: only `{vars}` filled) |
| `ctx.every(ms, fn)`, `ctx.after(ms, fn)` → cancel | timers stopped with it (`every`: at least 250 ms) |
| `ctx.onStop(fn)` | run when it's switched off or TwinDesk quits |
| `ctx.bin(data, buffer, mime)` | an answer with bytes (a picture), from `ctx.handle` or `peer.on`; at most 16 MB |
| `ctx.onRevoke(fn(device?))` | the person took a device's permission back, or pressed Stop: let go |
| `ctx.deviceName(id)` | a device's name |

`op` names: a letter, then letters, digits, `_`, `.`, `-` (up to 64). A message's data is JSON, ≤ 256 KB.

## Common capabilities (any plugin)

| Capability | In ctx | Mac | Windows | Linux |
|---|---|---|---|---|
| `peer` | `ctx.peer`: `devices()` → `[{id, name, os, has, version}]`; `send(to \| '*', op, data)` → count; `ask(to, op, data, ms?)` → Promise (10 s default); `on(op, fn(data, from))`; `onChange(fn)` | ✓ | ✓ | ✓ |
| `page` | a sidebar page (from the manifest's `page`) | ✓ | ✓ | ✓ |
| `notify` | `ctx.notify(title, body)` | ✓ | ✓ | ✓ |
| `open` | `ctx.open(url or absolute path)` (web pages and files) | ✓ | ✓ | ✓ |
| `files` | `ctx.pickFiles()` → paths | ✓ | ✓ | ✓ |
| `clipboard` | `ctx.clipboard.read()`, `.write(text)` | ✓ | ✓ | ✓ |
| `localApi` | its `ctx.handle` ops answer `POST /v1/plugins/<id>/<op>` | ✓ | ✓ | ✓ |
| `net` | declared only: the network through Node | ✓ | ✓ | ✓ |
| `exec` | declared only: running programs through Node | ✓ | ✓ | ✓ |
| `devices` | `ctx.devices`: `list()`, `known()`, `onChange`, `onUp(id)`, `onDown(id)`, `actions(fn)` (buttons on devices' rows in Overview), `retry()`, `peer(id)`, `pair(id)` → `{mode, here, there, ok, fix}` | ✓ | ✓ | ✓ |
| `network` | `ctx.network`: `interfaces()`, `address()`, `macs()` | ✓ | ✓ | ✓ |
| `deck` | `ctx.deck`: `kind(k, {run, after})`, `state(key, {want, get})`, `widget(what, {run})`, `caps(fn)`, `refresh()` | ✓ | ✓ | ✓ |
| `tray` | `ctx.tray.items(fn() → [{label, click}])`: items in TwinDesk's tray menu | ✓ | ✓ | ✓ |

## First-party capabilities (bundled plugins only)

`messages` (`ctx.wire`: TwinDesk's own messages of its prefixes), `app` (`ctx.app.service(name)` /
`ready(name)`: what only the app's main has), `hooks` (`ctx.hooks.provide(name, fn)`), `settings`
(`ctx.appSettings(section)`: a section of the app's own settings), `pairs` (Multi-device's per-pair
switches), `electron`, `helper` (`ctx.helper.request(op, args, ms)`), `shell` (`run`, `admin`, `ps`),
`screen`, `input`, `windows`, `accessibility`, `power`, `plugins` (`ctx.plugins`: the person's own plugins
checked, loaded afresh and switched, for the Agent making them). Never given to a plugin added by hand.
See reference/bundled.md.

## Patterns

```js
exports.activate = (ctx) => {
  const last = new Map();
  ctx.peer.on('ping', (d) => ({ pong: Date.now() }));              // the other side answers
  ctx.handle('now', async () => {                                    // a button, the Local API, a tool
    const d = ctx.peer.devices().find((x) => x.has);
    if (!d) throw new Error('No connected device has this plugin on');
    const t0 = Date.now();
    await ctx.peer.ask(d.id, 'ping', {}, 5000);
    last.set(d.id, Date.now() - t0);
    ctx.refresh();
    return last.get(d.id);
  });
  ctx.peer.onChange(() => ctx.refresh());                            // devices came or went
  ctx.page(() => [{ title: 'Devices', rows: ctx.peer.devices().map((d) => ({
    label: d.name, hint: d.os, value: last.has(d.id) ? `${last.get(d.id)} ms` : '—' })) }]);
  const server = startSomething();                                   // not a ctx thing:
  ctx.onStop(() => server.close());                                  // undone when it's switched off
};
```
