# Testing a plugin

## A plugin added by hand (no TwinDesk repo needed)

Copy templates/test.js next to the plugin and run `node test.js`. It calls `activate` with a fake `ctx` that
records handlers, pages, peer messages, timers and `onStop`, then checks:

- **positive**: each `ctx.handle` op does its job and returns what the page or a tool expects; the page's cards
  have the shape in reference/page.md; peer questions get their answers;
- **negative**: bad or unknown input is refused with a sentence (not a crash); nothing is sent to a device that
  doesn't have the plugin (`has: false`); missing optional capabilities (`wants`) are handled (`ctx.notify`
  undefined);
- **stop**: after the fake's stop, no timer is left, every `onStop` ran, nothing it started is still running;
- **manifest**: the id, version, engines, platforms and capabilities follow reference/manifest.md, and every
  `button.op` / `toggle.op` / tool `op` the plugin uses has a `ctx.handle`.

## In the TwinDesk repo

Use the real host, without Electron, as `shared/test/plugins.js` does:

```js
const { PluginHost } = require('../plugin-host.js');
const h = new PluginHost({ system: 'linux', version: '3.3.4', bundledDir, userDir, dataDir,
  services: {}, push: () => {}, log: () => {} });
h.start();
h.attach({ hub: fakeHub });                       // the mesh (see fakeMesh() in shared/test/plugins.js)
await h.act({ do: 'set', id: 'my-plugin', on: true });
const r = await h.act({ do: 'call', id: 'my-plugin', op: 'now' });   // {ok, value | error}
h.view().list.find((p) => p.id === 'my-plugin').cards;               // its page
await h.act({ do: 'set', id: 'my-plugin', on: false });              // and everything gone
```

Two hosts on a fake mesh test messages between devices. A bundled plugin also needs
`shared/test/plugin-<id>.js` and the shared checks (reference/bundled.md).

## Then in TwinDesk itself

1. Install the folder (Plugins › Add plugins › Install a plugin), enable it on the Plugins page, switch it on.
2. Watch TwinDesk's log for `[plugin <id>]` lines and errors.
3. Use every button, setting and tool once; with two devices, check both sides.
4. Switch it off and on again twice: the page and its effects go and come back, nothing stays running.
5. Try it on each system it says it runs on.

## Checklist before calling it done

- [ ] Manifest valid; `needs` / `wants` minimal and honest (`net`, `exec` declared if used); `pair` and `platforms` right
- [ ] Every timer, handler and listener through `ctx`, or undone in `ctx.onStop`
- [ ] Its files only in `ctx.dataDir()`
- [ ] Page words plain, devices named, no duplicate "off / not connected" note
- [ ] Tools described in one sentence each, `remote` only where it should be
- [ ] Positive, negative, stop and manifest tests passing
- [ ] Tried on and off in TwinDesk, on each platform it claims
- [ ] Bundled: reference/bundled.md's rules, every string in shared/lang, the repo's shared checks green
