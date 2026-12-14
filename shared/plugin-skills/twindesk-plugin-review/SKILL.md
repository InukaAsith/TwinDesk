---
name: twindesk-plugin-review
description: Check a TwinDesk plugin (a folder with twindesk-plugin.json and main.js) against TwinDesk's plugin standards before it's installed, shared or merged — manifest, capabilities, cleanup on stop, several devices, page words, accessibility, tests. Use when the user asks to review, audit, check or validate a TwinDesk plugin, or after writing one with the twindesk-plugin skill.
---

# Reviewing a TwinDesk plugin

Read the plugin's `twindesk-plugin.json`, its main and any window scripts, then go through every item below.
For each one, say **pass**, **fix** (what, where: file:line, and the change), or **n/a**. End with the fixes in
order of importance. The `twindesk-plugin` skill's reference files have the details behind each rule.

Work out first whether it's **added by hand** (any folder) or **bundled** (`shared/plugins/<id>/` in the TwinDesk
repo): the bundled-only items apply only to the second.

## Manifest

1. `id` is 2–40 lowercase letters/digits/dashes starting with a letter; `version` is `x.y.z`.
2. `engines` is `{ "api": 1, "twindesk": ">=3.3.0" }` (or `>=x.y.z <N`), nothing else.
3. `platforms` lists only systems it really works on (`mac`, `win`, `linux`); code that only works on one is
   guarded or the list says so.
4. `needs` has only what it can't work without; `wants` what it uses when there, each guarded in code
   (`if (ctx.notify)`). Nothing unused. `net` / `exec` declared if it uses the network or runs programs.
5. Added by hand: no first-party capability (`messages`, `app`, `hooks`, `settings`, `electron`, `helper`, `shell`,
   `screen`, `input`, `windows`, `accessibility`, `power`, `pairs`, `plugins`), no `ui`, `default`, `schemes`, `messages`.
6. `pair` matches what it needs on the other device (`none`, `one`, `both`, `{with}`, `{devices}`).
7. Settings have a `label`, a useful `hint` where needed, sane `default`, ranges; tokens are `secret`.
8. `tools`: each `op` exists as a `ctx.handle`; one-sentence description of what it does and returns; JSON Schema
   `input`; `remote: true` only where other devices should be able to call it here.

## Code

9. Everything registered through `ctx` (`handle`, `peer.on`, `every`, `after`, `page`), or undone in
   `ctx.onStop` / `dispose()` (servers, sockets, child processes, file watchers, listeners on anything long-lived).
10. No files written outside `ctx.dataDir()`.
11. Handlers validate their input and throw a sentence a person can act on; no unhandled promise rejections.
12. Peer messages are small JSON (≤ 256 KB); bytes go with `ctx.bin`; questions have a timeout.
13. Several devices: nothing assumes a single peer; messages go only to devices with `has: true`; devices coming
    and going refresh the page (`ctx.peer.onChange`); every value shown names its device.
14. Nothing heavy runs while nobody needs it (timers only while a setting asks; Deck `want` checked first).

## Page and words

15. Page cards use only the documented shapes (reference/page.md); buttons and toggles call existing ops.
16. Words are plain, sentence case, verbs on buttons, `{vars}` for names; no "the other computer" where there may
    be several; no note repeating that the picked device is off or not connected (the app shows it).
17. A colour (`kind`) is never the only way a state is shown.
18. Its own HTML (`page.html`), if it has one: loads `/_td/page.js` first; reaches its plugin only through
    `TwinDesk.call` and `TwinDesk.onState` (no `fetch`, no storage: data lives in the plugin); uses the `--td-*`
    colours; labelled, keyboard-reachable controls. No local web server or browser tab for its page.

## Bundled only

19. Nothing of the app requires a file under `shared/plugins/`; what the main gives is served through
    `Hooks.serve` and reached with `ctx.app.ready`.
20. Listeners on the app's long-lived objects go through `plugin-gate.js` (`gate()`, `g.stop()` first in onStop).
21. It says where it shows in the sidebar (own page, `places`, or `TdPlugin(id).places`); no animation of its own.
22. Window scripts draw nothing while it's off (`TdPlugin(id).state(s)` null), use `UI` parts, and pass
    reference/ui.md (names, keyboard, status read out, focus kept, colour plus words, reduced motion).
23. Every shown string is in all eight `shared/lang/*.js` files.
24. `shared/test/plugin-<id>.js` exists with positive, negative and manifest checks; `plugins-off.js`,
    `plugins-freed.js`, `ui-plugin-moves.js` and the i18n tests pass.

## Tests and trial

25. Tests exist and pass (templates/test.js pattern for hand-added plugins).
26. It was installed, enabled, switched on, used, switched off and on again in TwinDesk, on each platform it claims,
    and TwinDesk's log has no errors from `[plugin <id>]`.
