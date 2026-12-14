# Local API

General › Local API lets your own scripts and tools on the same computer use TwinDesk: send files
to the connected device and put text on the clipboard. It's off until you switch it on, on the
Mac, Windows and Linux, one-to-one and Multi-device.

## Where it is

While it's on, TwinDesk writes `local-api.json` in its own folder (the path is shown under the
switch), readable only by you:

```json
{ "url": "http://127.0.0.1:52817/v1/", "port": 52817, "key": "…48 hex characters…" }
```

The port and the key change every time it starts, so read the file each time. Switching it off
removes the file and closes the port.

## Calls

Every call needs `Authorization: Bearer <key>`. Bodies are JSON (`Content-Type: application/json`).

| Call | Body | Answer |
|---|---|---|
| `GET /v1/status` | | `{"connected": true, "device": "Pixel"}` |
| `POST /v1/send` | `{"paths": ["/full/path/a.pdf", …]}` | `{"ok": true, "status": "sent"}`, or `"queued"` when the device isn't connected and Keep files to send is on |
| `POST /v1/clipboard` | `{"text": "…"}` | `{"ok": true}`; it then goes to the other device by Clipboard's own rules |
| `GET /v1/plugins` | | `[{"id", "version", "on", "ops"}]`: the plugins ([plugins.md](plugins.md)) and the actions each answers here |
| `POST /v1/plugins/<id>/<op>` | the plugin's own | what the plugin's action returns; 404 when it's off or has no such action, 403 when it didn't ask for `localApi` |
| `POST /v1/plugins/<id>/tools/<op>` | `{"device": "Ryzen9", "args": {…}}` | a plugin's tool for agents, here (`self`) or on that device if it allowed this computer: `{"data"}`, or `{"data", "bin" (base64), "mime"}` |
| `POST /v1/task-alert/start` | `{"title": "Build"}` | `{"ok": true, "id": "…32 hex characters…"}` when a connected phone has Task alerts on |
| `POST /v1/task-alert/finish` | `{"id": "…", "ok": true}` | `{"ok": true}` when the completion was submitted to that same connection |
| `POST /v1/task-alert/cancel` | `{"id": "…"}` | `{"ok": true}`; drops a pending watch without alerting the phone |

### Multi-device layout (live)

With **Multi-device** on and **General › Local API** enabled, scripts on this computer can read and
change the shared screen grid without restarting TwinDesk or dropping active keyboard and mouse
control. Changes go through the same layout sync as the Multi-device tab (a higher `rev` wins on
every device).

| Call | Body | Answer |
|---|---|---|
| `GET /v1/layout` | | `{"rev":2,"by":"…","cells":[{"id":"…","x":0,"y":0},…],"grid":{…},"cursor":{"deviceId":true,…}}` |
| `POST /v1/layout` | `{"cells":[{"id":"…","x":0,"y":0},…],"cursor":{"deviceId":true,…}}` | the new layout (same shape as GET). `cursor` is optional; each boolean turns pointer sharing both ways for that device |

Every `id` in `cells` must already be on the layout (a device the mesh knows). Coordinates must keep
all devices in one connected piece. Unknown ids, overlapping edits from a web page, or a missing key
are refused the same way as other Local API calls.

### Pairs, sound and keyboard (live)

One-to-one and Multi-device: the switches between this computer and the other devices, this
computer's sound and microphone, and where the keyboard and mouse are, for scripts that follow a USB
switch or a dock. One-to-one has one other device, whose `id` is always `"peer"`:

| Call | Body | Answer |
|---|---|---|
| `GET /v1/pair` | | `{"deviceId":{"audio":{"out":true,"in":false},"cursor":{…},…},…}` every other device's switches (clipboard, notifs, audio, files, cursor, terminal, apps) |
| `POST /v1/pair` | `{"id":"…","feature":"audio","dir":"out","on":true}` or `{"id":"…","feature":"audio","out":true,"in":false}` | that device's switches after the change |
| `GET /v1/audio` | | `{"send":false,"receive":true,"muteLocal":false,"micSend":true,"micReceive":false,"volume":1,"peers":{"deviceId":{"out":false,"in":true},…}}` |
| `POST /v1/audio` | any of `send`, `receive`, `muteLocal`, `micSend`, `micReceive` (booleans), `volume` (0–1), `peers` (`{"deviceId":{"out"?:bool,"in"?:bool}}`) | the same as GET, after the change |
| `GET /v1/kvm` | | `{"mode":"home","partner":null,"selected":"…"}`; `mode` is `home`, `driving` (this computer's keyboard and mouse are on `partner`) or `driven` |

A switch changes as it does in the app's own tabs: one-to-one and Multi-device's selected device
through the settings (pair sync tells the other computer), another Multi-device device's pair through
its own consent, told to that device. A sound switch takes effect at
once. What this computer plays its sound or a received microphone on stays Audio's own choice.

Most switches belong to a plugin (clipboard → Clipboard, notifs → Notifications, audio → Audio,
files → Files, terminal → Terminal, apps → Apps; cursor is the app's own). While that plugin is off,
`GET /v1/pair` shows the feature's switches as they are kept with `"plugin": false` beside them
(`GET /v1/audio` too, at its top), and `POST /v1/pair`, `POST /v1/audio` and `POST /v1/send` answer
`409 {"error":"plugin off: <id>"}` without changing anything. `GET /v1/plugins` lists which run.

TwinDesk also watches `multi.json` (debounced): if another program writes a **newer** `layout` there,
this app adopts it and publishes to the mesh, ignoring its own writes.

```sh
f="$HOME/Library/Application Support/TwinDesk/local-api.json"   # the path under the switch
url=$(jq -r .url "$f"); key=$(jq -r .key "$f")
curl -s -H "Authorization: Bearer $key" "${url}status"
curl -s -H "Authorization: Bearer $key" -H 'Content-Type: application/json' \
  -d '{"paths":["/Users/me/Desktop/report.pdf"]}' "${url}send"
```

## Terminal task alerts

On the computer (Mac, Windows or Linux, one-to-one or Multi-device), turn on **General › Local API**.
On the phone, turn on **Notifications › Task alerts** for that computer and allow TwinDesk to post
notifications. Then put `twindesk-notify` before a command, and the phone tells you when it
finishes or fails:

```sh
twindesk-notify make                          # the label is "Terminal task"
twindesk-notify --title "Build" -- npm run build
```

General › Local API shows the launcher's full path with a Copy button. It is in TwinDesk's own folder
(`bin/twindesk-notify`, or `bin\twindesk-notify.cmd` on Windows) and runs with TwinDesk's own
runtime, so no Node.js is needed. Add that `bin` folder to your `PATH` to type just `twindesk-notify`.
TwinDesk writes the launcher again each time the API starts, so it follows the app when it moves or updates.

The label can have up to 80 characters. The command runs here with its normal input, output,
exit code and signal. On Windows anything but an `.exe` runs through `cmd`, so `npm` and `gradlew` work
as they do in a terminal. Only the label and success or failure go to the phone, never the command or
its output. The address and key are read from `local-api.json` on each call.

Every connected phone that turned Task alerts on gets the alert, on the session it asked on. A watch
expires after 24 hours, and the computer holds up to 32 at once. With no phone left, pending watches are
dropped. The command still runs when the API is off or the alert is refused, and the wrapper prints the
reason. Interrupting the wrapper cancels its alert. The phone decides whether to show it (at most 8 a minute).

## What it refuses

- Anything not from this computer: it listens on 127.0.0.1 only, and the `Host` must be
  `127.0.0.1:<port>` or `localhost:<port>`.
- Anything a browser sends (an `Origin`, `Referer` or `Sec-Fetch-*` header), so a web page can't
  reach it even if it guesses the port.
- A missing or wrong key, a body that isn't JSON, more than 256 KB, paths that aren't absolute or
  don't exist.
