---
name: twindesk-plugin
description: Create or change a TwinDesk plugin (a feature in a folder with twindesk-plugin.json and a main.js that TwinDesk runs on Mac, Windows and Linux, alone or in Multi-device). Use when the user asks to write, scaffold, extend or fix a TwinDesk plugin, add a page, settings, buttons, messages between devices, tools for agents, or Deck actions to one, or to move a TwinDesk feature into a plugin.
---

# Making a TwinDesk plugin

A TwinDesk plugin is a folder: `twindesk-plugin.json` (what it is and what it may use) and a `.js` file
(`main.js`) whose `activate(ctx)` TwinDesk calls when the plugin is switched on. The same plugin runs on the
Mac, Windows and Linux, one-to-one or in Multi-device, and talks to the same plugin on the other devices.
Phones, TVs and TwinDesk Web don't run plugins.

These rules come from how TwinDesk's own plugins are built and checked. Follow them; when one seems to be in
the way, say so instead of working around it.

## 1. Which kind of plugin

Ask (or work out from the request) which one it is. It changes what's allowed:

| | Added by the person (most plugins) | Bundled with TwinDesk (a contribution to the app) |
|---|---|---|
| Where | any folder, installed with Plugins › Add plugins › Install a plugin | `shared/plugins/<id>/` in the TwinDesk repo |
| Starts | off, always, until switched on | off unless the manifest says `"default": true` |
| Capabilities | the common ones only (table in reference/ctx.md) | also the first-party ones (`messages`, `app`, `hooks`, `settings`, `electron`, `helper`, `shell`, `screen`, `input`, `windows`, `accessibility`, `power`, `pairs`, `plugins`) |
| Its page | cards (data), and optionally its own HTML in a sandboxed frame (`page.html`) | the same, or window scripts (`ui`) using the window's own parts |
| Text | shown as written | translated: every string in all of `shared/lang/*.js` |
| Tests | a smoke test of `activate` with a fake ctx (templates/test.js) | `shared/test/plugin-<id>.js` plus the shared checks (reference/bundled.md) |

For a bundled plugin, also read **reference/bundled.md** before writing anything: it has the rules the
repo's tests enforce (off means out of memory, the sidebar animation, window scripts).

## 2. The steps

1. **Pick the id**: 2–40 lowercase letters, digits and dashes, starting with a letter. Messages, settings,
   its page and its data folder are keyed by it. A bundled plugin's id can't be taken by an added one.
2. **Write the manifest** (reference/manifest.md). Ask only for what it can't work without (`needs`) and
   what it uses when it's there (`wants`): anything it didn't ask for is `undefined` in `ctx`. Set `pair`
   (does it need itself, or another plugin, on the other device?) and `platforms` honestly.
3. **Write `main.js`**: `exports.activate = (ctx) => { … }` (may be async). Register handlers, the page,
   peer messages and timers through `ctx` only (reference/ctx.md), so switching it off undoes everything.
   Return `{ dispose() {} }` or use `ctx.onStop(fn)` for anything that isn't a ctx timer or handler
   (sockets, child processes, watchers).
4. **Its page** is cards (reference/page.md): rows with values, buttons (`op` → `ctx.handle`), switches,
   its settings, notes; or a chat. The app draws it, translates it (bundled) and adds the device line on
   top (whether it works with the device picked in the device bar). Don't draw that again yourself.
   When cards can't do it (an editor, a board, a canvas), give it its own HTML: `page.html` (reference/page.md,
   Its own HTML), drawn inside TwinDesk in a sandboxed frame that talks to the plugin through `TwinDesk.call`
   and `TwinDesk.onState`. Never a local web server or a browser tab for its page.
5. **Other devices**: `ctx.peer` for its own messages to the same plugin elsewhere, `ctx.devices` for who
   is there and whether the plugin works with each (reference/devices.md). Name the device you act on.
6. **Tools for agents** (optional): `tools` in the manifest, each one an `op` of `ctx.handle`, with a JSON
   Schema `input`; `remote: true` only if other devices should call it here (the person there allows it).
7. **Test it** (reference/testing.md): positive cases (it does its job), negative ones (bad input refused,
   nothing done while what it needs is off or missing, everything gone once it's off), and its manifest.
8. **Try it in TwinDesk**: install the folder (Plugins › Add plugins › Install a plugin, or copy it into
   `<TwinDesk's folder>/plugins/<id>/`), enable it on the Plugins page (installed through TwinDesk, its page
   shows at once: the window loads again; copied in by hand, after a restart), switch it on, and check TwinDesk's log for
   `[plugin <id>]` lines. Turn it off and on again: nothing may be left behind.

## 3. Rules that always apply

- **Everything through ctx.** Timers: `ctx.every` / `ctx.after`. Handlers: `ctx.handle`, `ctx.peer.on`.
  Cleanup: `ctx.onStop`. A plugin that keeps a listener on something long-lived after it's switched off
  stays in memory and keeps running.
- **Ask for little.** No capability "just in case". `net` and `exec` are declared, not enforced (plugins
  run in TwinDesk's process today), so a plugin that uses the network or runs programs must say so.
- **Data is JSON, small.** A `peer` message is at most 256 KB; bytes (a picture) go with `ctx.bin()`.
- **Its files** go in `ctx.dataDir()`, never next to its code or in TwinDesk's own folder.
- **Words**: short, plain, sentence case, no jargon; buttons are verbs ("Ping now"); a status says what's
  true and what to do ("Off on Ryzen9: turn it on there"). Use `{names}` with `vars` for names, so the
  sentence can be translated around them.
- **Several devices.** Never assume one other computer. Say which device a value is about, act on the one
  picked in the device bar or the one asked for, and handle devices coming and going (`ctx.peer.onChange`).
- **Accessible.** A bundled plugin's window script follows reference/ui.md (labels, keyboard, status
  that's read out, focus kept, reduced motion). A data page gets this from the app.
- **Errors**: `activate` throwing stops the plugin and shows the error on its page. Throw with a sentence
  a person can act on. `ctx.handle` errors come back to the button or the Local API as that sentence.

## 4. Before you say it's done

Run the checklist in the `twindesk-plugin-review` skill (or go through reference/testing.md's list):
manifest valid, capabilities minimal, everything undone on stop, page words and device names right, tests
passing, tried on and off in TwinDesk.

## Reference

- reference/manifest.md: every manifest field, with the checks TwinDesk applies
- reference/ctx.md: `ctx`, capability by capability, and which systems give each
- reference/page.md: page cards, rows, buttons, switches, settings, chat
- reference/devices.md: peers, devices, pairs (`pair`), tools and permissions, the Local API
- reference/bundled.md: only for plugins shipped in TwinDesk (first-party rules the repo's tests check)
- reference/ui.md: window scripts' look and accessibility (bundled)
- reference/testing.md: how to test, with and without the TwinDesk repo
- templates/: a working starter (manifest, main.js, test.js) to copy and rename
