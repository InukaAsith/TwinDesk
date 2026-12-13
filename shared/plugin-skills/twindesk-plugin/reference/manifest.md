# twindesk-plugin.json

```json
{
  "id": "ping",
  "name": "Ping",
  "version": "1.0.0",
  "description": "How long a message takes to reach each of your devices and come back.",
  "author": "You",
  "homepage": "https://example.com/ping",
  "engines": { "api": 1, "twindesk": ">=3.3.0" },
  "platforms": ["mac", "win", "linux"],
  "main": "main.js",
  "pair": "both",
  "needs": ["peer", "localApi"],
  "wants": ["notify"],
  "page": { "title": "Ping", "icon": "link", "desc": "One line under the page's title." },
  "settings": [
    { "key": "every", "type": "number", "label": "Ping every (seconds)", "hint": "0: only when you press Ping now", "default": 0, "min": 0, "max": 3600 },
    { "key": "alert", "type": "bool", "label": "Tell me when a device stops answering", "default": false }
  ]
}
```

| Field | What TwinDesk checks |
|---|---|
| `id` | 2–40 lowercase letters, digits, dashes; starts with a letter. Refused otherwise |
| `name`, `description` | shown on the Plugins page; plain words |
| `version` | `1.2.3` (a pre-release suffix allowed). Refused otherwise |
| `engines.api` | the plugin API it was written for: `1` today. Another one is refused |
| `engines.twindesk` | `>=3.3.0` or `>=3.3.0 <4`. Other forms (`^3`) are refused |
| `platforms` | `mac`, `win`, `linux` (default: all three). `android`/`ios` are refused: phones don't run plugins |
| `main` | a `.js` inside the folder (default `main.js`); `../` or absolute paths are refused |
| `needs` | capabilities it can't work without. A system that lacks one can't switch it on |
| `wants` | capabilities it uses when there (`ctx.can(cap)` tells). Unknown names are dropped; a need is not also a want |
| `page` | `title`, `desc`, `icon` (one of the window's icons, else `apps`). Adds `page` to `needs` |
| `settings` | `bool`, `text` (`max`, `secret`), `number` (`min`, `max`), `choice` (`options: [{value, label}]`); each with `key`, `label`, `hint`, `default`. Unknown types dropped; two settings with one key refused. Values are clamped to the definition every time they're read or saved |
| `tools` | `[{op, description, input, remote}]`: tools for AI agents (MCP). `op` is one of its `ctx.handle` ops; `input` a JSON Schema object; `remote: true` lets other devices call it here (only those the person allowed). Adds `localApi` to `needs` |
| `shortcuts` | `[{op, label, keys?, device?}]`: keys that run a `ctx.handle` op from anywhere (Plugins › Keyboard shortcuts). `keys`: a default accelerator (`Control+Alt+D`), held only for bundled plugins; one added by hand gets a key when the person sets it. `device: true`: the person picks the device; the op gets `{device, by: 'shortcut'}` (`device` is `''` when none is picked). Answer `{ok: false, why}` to say why it didn't run |
| `pair` | `"both"` (itself needed on the other device: Clipboard), `"one"` (this side is enough), `"none"` (no other device; default), or `{ "mode"?, "with"?, "devices"? }`: `with` another plugin needed there instead (Share screen needs Receive screen), `devices` `"phones"`, `"computers"` or `"all"` |
| `places` | page ids it adds to or takes from (`["deck"]`): they light up in the sidebar when it's turned on or off |
| `default` | bundled only: on until switched off |
| `messages` | bundled only: prefixes of TwinDesk's own messages it owns (`["lock"]` = `lock.*`); adds `messages` to `needs`; two plugins may not own one |
| `helper` | bundled only: the native helper's ops it calls; adds `helper` to `needs` |
| `ui` | bundled only: its window scripts and styles (`["ui.js", "ui.css"]`) |
| `schemes` | bundled only: link schemes `ctx.open` may open besides web pages and files (`["spotify"]`) |

## Choosing capabilities

- Start from nothing and add what the code calls. If `ctx.notify` is used only when present, put
  `notify` in `wants` and guard it: `if (ctx.notify) ctx.notify(...)`.
- `page` comes with a `page` block; don't list it by hand.
- `tools` brings `localApi`.
- A plugin added by hand never gets a first-party capability, whatever it asks: the Plugins page says
  "Only plugins that come with TwinDesk can use: …". Don't design one that depends on them.

## Settings

- `secret: true` on a text setting (a token): kept sealed in plugins.json by the system's keychain where
  there is one; the plugin reads it in the clear, the window never sees it.
- The app draws settings: on the plugin's page where the page doesn't place them itself (`{ setting: key }`
  rows), else under Settings; for a plugin without a page, on the Plugins page.
- React to changes with `ctx.onSettings(fn(values))`; read with `ctx.settings()`; save with
  `ctx.save({key: value})`.
