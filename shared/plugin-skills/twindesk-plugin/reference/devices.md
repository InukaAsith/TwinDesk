# Other devices, pairs, tools and the Local API

## Several devices, always

TwinDesk runs one-to-one or in Multi-device (a mesh of computers and phones). A plugin must work in both:

- `ctx.peer.devices()` lists every connected device with `has` (the plugin is on there). Send to one
  (`send(id, …)`, `ask(id, …)`) or to all that have it (`send('*', …)`).
- `ctx.peer.onChange(fn)`: devices or their plugins changed; refresh the page.
- With `devices`: `ctx.devices.list()` (connected, phones too), `known()` (also offline / through another),
  `onUp(id)` / `onDown(id)`, `peer(id)` (what it said of its plugins), `pair(id)`.
- Name the device in what you show and log (`ctx.deviceName(id)`). A handler's second argument is the calling
  device's id (none when it's this computer).
- The window has a device bar at the top; the person picks the device they're managing. A page about one
  device should be about that one; a page for every device lists each.

## pair: what it needs on the other side

The manifest's `pair` tells TwinDesk (and the person) whether the plugin works with each device:

| `pair` | Means | Example |
|---|---|---|
| `"none"` (default) | no other device needed | a local tool |
| `"one"` | this side is enough | a feature that only sends |
| `"both"` | itself on the other device too | Ping, Clipboard |
| `{ "with": "other-id" }` | another plugin there instead | Share screen needs Receive screen |
| `{ "devices": "phones" \| "computers" }` | who it's for | Calls (phones) |

From it the host works out, per device, `there`: `on`, `off` (fix: ask that device to turn it on), `missing`
(an older TwinDesk: update it), `error` (failed there: its log), `offline` (wake it / connect the phone),
`builtin`, `older`, `n/a`, and `ok`. The app shows that line under the page's title and marks the sidebar. The
plugin can read it with `ctx.devices.pair(id)`. Don't duplicate it; act on it (do nothing toward a device that
isn't `ok`, and say why if the person asked for it).

## Tools for AI agents

```json
"tools": [{ "op": "now", "description": "Ping every connected device that has Ping on, and return the round trips.",
            "input": { "type": "object", "properties": {} }, "remote": true }]
```

- Each tool is a `ctx.handle` op; `input` is a JSON Schema; describe what it does and returns in one sentence.
- `remote: true` lets other devices of the mesh call it **here**, only if the person here allowed that device
  (the plugin's page › Other devices: for an hour, or until switched off; Stop takes it all back and the
  plugin hears `ctx.onRevoke`). The first use shows a notification.
- TwinDesk's MCP server (`tools/twindesk-mcp`) lists them as `<plugin>_<op>`, with a `device` argument for
  remote ones; `ctx.bin` answers become images.

## The Local API

With General › Local API on: `GET /v1/plugins` lists plugins and their ops; `POST /v1/plugins/<id>/<op>`
with a JSON body returns what `ctx.handle(op)` returns (500 with its error). Needs `localApi`.

```sh
curl -s -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{}' \
  http://127.0.0.1:$PORT/v1/plugins/ping/now
```

## On the wire (for reference)

`plugin.hi` `{v: 1, pl: {id: version}, ps: {id: [version, state]}}` says which plugins a device has;
`plugin` `{p: id, op, d, q?}` carries a message (with `q`, a question) and `{p, r: q, d | e}` its answer. A
message reaches only the plugin of that id, only while it's on with `peer`; a question to one that's off is
answered with an error at once.
