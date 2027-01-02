# Plugins

General › Plugins & Modules › Open, or a right click on the sidebar, on Windows, Mac and Linux, one-to-one and in Multi-device:

- **Browse**: the store, and the features you uninstalled.
- **Installed**: the features that come with TwinDesk and the plugins you added, each with a switch and Uninstall.
- **Updates**: newer versions of your plugins. Nothing updates by itself.

A press on a plugin opens its page: who made it, pictures, its README, when it was last updated, its permissions and its source.
In the store these come from the plugin's `README.md` (with its pictures) and `media/<id>/icon.svg`, in the signed list; a picture is
loaded when the page is open, and has to match its SHA-256 there. A plugin you load yourself shows the `README.md` and the
`icon.svg` or `icon.png` in its folder.

**The features that come with TwinDesk** are all installed at first. Uninstalling one switches its module off (the
same as its switch) and takes it out of the lists after a restart. Its files and settings stay, and
Install in Browse brings it back. Mouse, keyboard and the main pages can't be uninstalled. Login & UAC and Phone
unlock can, except in Professional, where they're built in.

**The store** is [twindesk-plugins](https://github.com/InukaAsith/twindesk-plugins): plugins come in by pull request
and are listed once accepted. The list is signed with a key only that repo's publishing has (Ed25519), and each
download has to match its SHA-256 in it. An older list than the last one seen is refused.
Download counts come from GitHub's list of the store's releases, asked when the Plugins window opens or on Refresh.

**Developer mode**: switch it on at the bottom of Installed, then *Load plugin*. Off at
first; switching it off stops those plugins.

**What a plugin can do.** It runs inside TwinDesk, not in a sandbox. What it asks for is shown before it's installed,
and TwinDesk's own functions are given to it only for that, but its code could do more. That's why the store's
are read first, and why developer mode is off at first.

**With no plugin on**, TwinDesk loads one small file at start and nothing else: no timer, no message, no network, and
nothing in its window. The Plugins window exists only while it's open.

**Restart needed.** What a plugin adds to TwinDesk's window (below) is fixed when the window loads. After installing,
updating, switching or uninstalling a plugin that adds something there, the Plugins window and General say *Restart
needed*, with a Restart button. The plugin itself starts and stops at once.

# Making one

A folder with `twindesk-plugin.json` and `main.js`. `plugins/ping` in twindesk-plugins is a small complete example;
`shared/test/fixtures/plugins/full` in this repo uses every place and every capability.

```json
{
  "id": "ping", "name": "Ping", "version": "1.0.0",
  "description": "…", "author": "…", "license": "GPL-3.0",
  "engines": { "api": 1, "twindesk": ">=3.4.0" },
  "platforms": ["mac", "win", "linux"],
  "main": "main.js",
  "needs": ["peer"], "wants": ["notify"],
  "page": { "title": "Ping", "html": "ui/index.html" },
  "contributes": { "general": [{ "id": "main", "title": "Ping" }] },
  "settings": [{ "key": "every", "type": "number", "label": "Every (seconds)", "default": 0, "min": 0, "max": 3600 }]
}
```

- `engines.api` stays 1: everything here was added to it. A plugin that uses `contributes` or a capability from
  *The newer capabilities* needs the TwinDesk that brought them, so say so in `engines.twindesk`. An older one refuses
  an unknown name in `needs`, and leaves out one in `wants`.
- `needs` are required, `wants` are used if there: check `ctx.can('notify')`, or whether `ctx.notify` exists.
- `settings` types: `bool`, `text` (`max`), `number` (`min`, `max`), `choice` (`options: [{value, label}]`), `color` (round swatches: up to 12 `options: [{value, label, color}]`, then one for any
  colour; the value is an option's or `#rrggbb`).
- `page.html` is optional: without it the plugin's page is the rows of `ctx.page()`, inside the Plugins window.
- A plugin with a page of its own should have it in the sidebar: `contributes.pages`. *Open* in the Plugins window then
  goes there, and it needs no `page.html`.

```js
exports.activate = (ctx) => {
  ctx.peer.on('ping', () => ({ at: Date.now() }));                       // another computer's plugin asks
  ctx.handle('now', () => ctx.peer.ask(ctx.peer.devices()[0].id, 'ping')); // the page's button
  ctx.page(() => [{ title: 'Ping', rows: [{ label: 'Now', button: { label: 'Ping', op: 'now' } }] }]);
};
```

`activate` may be async, and may return `{ dispose() }`. One that throws is stopped, and its error shown in the Plugins
window; nothing else is touched. An error in anything called later is logged and the plugin runs on.

## TwinDesk 4

TwinDesk 4 has no Electron and no Node.js. Each plugin runs in a program of its own, in TwinDesk's script engine, and the same plugin runs in 3 and 4:

- Node's modules are there as before, `node:sqlite` only to read a file (`readOnly: true`).
- `ctx.look()` (new in 4; look whether it exists) → how TwinDesk's window looks now, for a page of yours to look the same:
  `{vars: {'--text': …}, font, dark, card, as: {card, btn, main, sel, field, opt}}`, each of `as` with `{bg, border, r, sh, fg}`. null while the window is closed.
- New in 4, so look whether it exists (`ctx.window.materials` is there only in 4):

  | | |
  |---|---|
  | `window.open({desktop: true})` | one that floats on the desktop: under every window, above the wallpaper and its icons |
  | `window.materials()` | `['mica', 'acrylic']` on Windows 11 22H2 and later, else `[]` |
  | `win.material(kind, {x, y, width, height})` | Windows' own material behind that part of one that floats; `null` for the place: not now, `''`: none. False where there is none |
  | `win.taskbar(on)` | Windows: it stays over the taskbar, also while Start is open |
  | `window.pill()` `window.pill(fn)` | is TwinDesk's own pill (Notifications › Pop-ups) on the screen; `fn(on)` as it comes and goes, and it returns the function that stops it |
  | `window.pid()` | Linux: the program the windows belong to, for a desktop that is asked by it; 0 elsewhere |
  | `computer.onDevices(fn)` | Windows: some device came or went. It doesn't say which |
- **Drawn windows** (new in 4: `ctx.window.draws` is true). `window.open({draw: true, …})` without `html` has no page and so no web view, which
  saves its memory. It is see-through where nothing is drawn. The same things as on others work on it (`place`, `shape`, `material`, `on('drop')`…), and:
  - `win.draw(list)`: all it shows from now on, back to front. Call it only when something looks different; at rest it costs nothing. In points, from the left top:

    | | |
    |---|---|
    | `{path: 'M0 0h9v9z'}` `{box: [x, y, w, h], round: 8}` `{circle: [x, y, r, ry]}` | a shape with `fill`, `stroke`, `width`, `dash: [on, off]`, `ends: 'flat'`. `path` is an SVG path's; `round` one radius or four, from the left top |
    | `{text, box, size, weight, fill, align, even}` | one line in the middle of the box's height, cut with … `align`: `left`, `middle`, `right`. `even: true`: digits all as wide, for what counts |
    | `{image: name, box, round}` | a picture that `win.image` gave, stretched over the box |
    | `{lens: name, box, of: [x, y, w, h], round, …}` | that picture seen through thick glass, as over a picture of what is behind the window (`ctx.window.lens` is true where it is known); see below |
    | `{in: [...], clip: shape}` | several, cut to a shape |
    | `{reel: [[...], [...]], ms, name}` | turns from one list to the next every `ms`, by itself: for what goes on while the plugin rests. Drawn again with the same name it goes on |

    On each: `at: [a, b, c, d, e, f]` (as SVG's `matrix`), `seen` (0 to 1). A colour is `#rrggbb` or `#rrggbbaa`, or `{line: [x, y, x2, y2], stops: [[0, '#…'], [1, '#…']]}`, or
    `{round: [x, y, r], stops}`. What can't be read is left out.
    A lens fills its box (clip it to its own shape). `of`: where the picture is. `round`: its corners; `flat: [left, top, right, bottom]`: true where it goes on past the
    edge of the screen. `tint: '#rrggbbaa'`, `frost` (0 clear to 1 blurred, by `blur` points, 9), `light` along its rim (0 to 2), `bright` (1), `melt: ['top', from, to]`: out of
    black from that side, `mend: [x, y, w, h]`: this part of the picture is drawn over with what is beside it (the window itself was in it), `rough: true` while it moves.
    It is drawn by the processor, and only again when something of it changes.
  - `win.image(name, 'data:image/png;base64,…')`: a picture for `{image: name}`; `null`: it's done with. At most 32, 8 MB each.
  - `await win.measure([{text, size, weight, even}])`: how wide each would be, in points; 64 at most. `[]` when the window has gone.
  - `on('pointer', (e) => …)`: `e.type` is `enter`, `move`, `leave`, `down`, `up` (`button`: 0 left, 1 middle, 2 right), `wheel` (`dx`, `dy`), `files` (held over it) or
    `nofiles`; with `x`, `y`. Which part of the drawing that is, the plugin knows.
- `require('electron')` gives only `screen`, `nativeTheme`, `nativeImage`, `clipboard`, `desktopCapturer` (once the person allows the screen),
  `powerMonitor`, `systemPreferences` and `app.getFileIcon`, for plugins made for 3. TwinDesk's windows and pages can't be reached: `BrowserWindow.getAllWindows()`
  is empty and there is no `BaseWindow`. A new plugin does without `electron`.

## Cost

A plugin that is on and idle must cost nothing you could measure. TwinDesk's own part follows that, so use it: listen
to events instead of looking every few seconds, listen only while you need to (each `on()` returns the function that
stops it), draw only when asked, and call `ctx.ui.refresh()` only when something changed. Don't start a program, a
server or a socket until the person switched on what needs it, and end it in `ctx.onStop()`.

## Always there

| `ctx.` | |
|---|---|
| `id` `version` `dir` `can(cap)` `log()` | |
| `system` | `os` ('mac', 'win', 'linux') `arch` `mesh` (Multi-device) `version` `api` `name()` `id()` `language()` |
| `dataDir()` | a folder of its own, deleted with it |
| `settings()` `save(partial)` `onSettings(fn)` | what `settings` in the manifest declares |
| `secret.get(key)` `secret.set(key, text)` | kept encrypted by the system where it can |
| `handle(op, fn)` | what a button, a control or an HTML page runs: `fn(args)`, may be async |
| `page(fn)` | its page in the Plugins window: cards, as below |
| `ui.page()` `ui.card()` `ui.general()` `ui.refresh()` | what it adds to TwinDesk's window, below |
| `state(fn)` `refresh()` | what its HTML pages get, now and at each `refresh()` |
| `stream(fn)` | a song, a film or a picture for its HTML pages, as they ask for it: [streams](#streams) |
| `every(ms, fn)` `after(ms, fn)` `onStop(fn)` | stopped with the plugin. `every` and `after` return the function that ends them |
| `deviceName(id)` | |

## In TwinDesk's window: contributes

```json
"contributes": {
  "pages":   [{ "id": "main", "title": "LocalSend", "desc": "", "icon": "files", "color": "#30b0c7", "html": "ui/x.html" }],
  "cards":   [{ "id": "keys", "page": "camera", "tab": "controller", "title": "Key mapping" }],
  "general": [{ "id": "main", "title": "Rules" }],
  "themes":  [{ "id": "night", "name": "Night", "light": {}, "dark": {} }]
}
```

Up to 8 pages, 20 cards and 8 sections; an `id` is 1 to 20 lowercase letters, digits and dashes.

- **pages**: an entry in the sidebar. Its page id is `p-<plugin>-<id>`, and it takes part in Arrange, groups, search
  and the layout kept per device like any other. It is there with every kind of device and with none. `icon` is one of
  folder, apps, deck, explore, overview, display, phone, multi, link, globe, cursor, keyboard, remote, message, call,
  bell, photo, camera, audio, files, doc, clipboard, activity, terminal, rezume, pin, general, or your own: `{ "line": "M8 33h11…", "fill": "M…" }`, SVG path data on
  64 × 64 (one of them is enough), drawn in the sidebar's style and the theme's colours. With `html` the page is
  your own file, in a view of its own (*HTML pages*); without it, the cards of `ctx.ui.page()`.
- **cards**: a card at the end of one of TwinDesk's pages, or of a tab in it. Pages: home, connection, overview, messages,
  calls, media, papps, mirror, share, receive (Mac), mac-pc and pc-mac (Windows, Linux), apps, cursor, keyboard, remote,
  deck, activity, clipboard, notifications, files, pfiles, mount, audio, camera, rezume, terminal, drop, web, airplay, multi, general,
  about. Tabs: `camera` and `controller` in camera; `share`, `shelf`, `drive`, `folders` and `settings` in files; `sharing`,
  `screen`, `feel` and `more` in cursor. A page this app or device doesn't have is
  simply not shown. A page with a plugin's card shows its settings at once, without its introduction. An unknown tab: at the end of the page.
- **general**: a section of General, in its list.
- **themes**: a look for TwinDesk's window, up to 8: the person picks it in General › Appearance › Style, or with *Use* in the
  Plugins window's Themes tab. It's used at once, without a restart. See *Themes* below.

Each is filled by a function, asked only while the place can be seen: when it comes into view, after something in it
was used, and after `ctx.ui.refresh()`.

```js
ctx.ui.page('main', () => [{ title: 'Devices', rows: [...] }, ...]);  // cards
ctx.ui.card('keys', () => [{ label: 'Jump', keys: { op: 'key', args: { id: 1 }, value: 'Space', any: true } }]); // rows
ctx.ui.general('main', () => ({ note: { kind: 'warn', text: '…' }, rows: [...], list: [...] }));  // rows, or one card
```

Return what you have at once (these aren't async): load in the background, then `ctx.ui.refresh()`. A function that
throws leaves its place empty.

### Themes

```json
{ "id": "night", "name": "Night", "radius": 14, "colors": ["#b5ead7", "#ffcdb2", "#cdb4f6"],
  "light": { "background": "#f6f6f4", "card": "#ffffff", "text": "#1d1d1f", "accent": "#1f7a55" },
  "dark":  { "background": "#151517", "card": "#202023", "text": "#f4f4f5", "accent": "#b5ead7" } }
```

Only data: a plugin with nothing but themes has no `main`, and nothing of it runs. Colours are `#rrggbb`. Both `light` and `dark`
are needed, as Theme (System, Light, Dark) stays the person's.

- `background`, `card`, `text` and `accent` are needed; `sidebar`, `control`, `muted`, `good`, `warn` and `bad` are optional, and
  the rest (lines, hover, faint text) comes from `text`.
- `colors`: three, one after the other on the sidebar's icons and the tiles that are on. Without it, the accent.
- `accents`: up to 12 more accent colours, `{ "id": "peach", "name": "Peach", "light": "#b0561f", "dark": "#ffccab" }`. General ›
  Appearance › Accent colour then has your `accent` first and these after it. Without `accents` that setting isn't shown.
- `radius`: the cards' corners, 0 to 24. 10 without it.
- `base`: a look TwinDesk had until 3.4.2, in the person's own accent: `"glass"`, frosted panes over a gradient, or `"simple"`, flat. The colours are then
  only its picture in Style, and `accents`, `colors` and `radius` aren't used. After 3.4.2: say so in `engines.twindesk`.
- A theme that can't be read is refused: `text` needs a contrast of 4.5 on `background`, `card`, `sidebar` and `control`, `muted`
  4.5 on `card`, `accent` and each of `accents` 3 on `card`. What stands on the accent and on `colors` is black or white, whichever reads better.

A theme may be dark in both, or light in both. What `good`, `warn` and `bad` leave out is chosen to suit `card`. Its picture in
Style is drawn from its colours. `shared/test/theme-contrast-window.js` measures the contrast of every text on every page: put
yours in its `THEMES` to try it.

A theme is for TwinDesk's main window; other windows take its accent.

### Cards and rows

The same for `ctx.page()` and `ctx.ui`. Everything is text: HTML shows as it's written.

A card: `{ title, note: { kind, text }, rows, list }`. Up to 20 cards of 50 rows; `list` is for long lists (1000 rows,
in a box that scrolls). `kind` is '', 'good', 'warn' or 'bad'.

A row: `label`, `hint`, `icon` (a `data:image/png` or `webp` of up to 32 KB), and any of:

| | |
|---|---|
| `value`, `kind` | text at the right |
| `button` `buttons` | `{label, op, args, primary, danger, confirm: 'text to ask first'}`, up to 6 |
| `menu` | `[{label, op, args, danger, confirm}]`: More, up to 20 |
| `switch` | `{op, args, value, disabled}` |
| `select` | `{op, args, value, options: ['a', {value, label}]}`, up to 200 |
| `pick` | `{op, args, value, options: [{value, label, image}]}`: pictures to pick from, up to 40, 8 to 5. `image` is a `data:` URL of a `png`, `webp` or `svg+xml` in base64, up to 32 KB |
| `slider` | `{op, args, value, min, max, step}` |
| `input` | `{op, args, value, placeholder, max, password}`: when the person leaves it or presses Enter |
| `color` | `{op, args, value, options: [{value, label, color}]}`: round swatches, the last one for any `#rrggbb`. An option without a `color` shows the accent; `colors` (2 to 6) shows them all in one |
| `keys` | `{op, args, value}` records a shortcut as `Control+Shift+K` (Command or Super for that key), '' when cleared. With `any: true`, one key on its own by its code (`KeyW`, `ShiftLeft`, `Space`) or a mouse button (`Mouse1` middle, `Mouse2` right) |
| `setting` | the key of one of the manifest's settings: its own control |

`op` is one of your `ctx.handle()` names. It gets `args`, and `value` in it from `switch` to `keys`. What it throws is shown to
the person under the card, so throw a sentence. The place is drawn again after each.

### HTML pages

`page.html`, a contributed page's `html` and `ctx.window` load only files of the plugin's folder: no network, no
permissions, no Node, a session of their own that keeps nothing. Reach the network from `main.js`. Scripts are files, not
inline, if you set a Content-Security-Policy (do). In the page:

| `TwinDesk.` | |
|---|---|
| `call(op, args)` | runs a `ctx.handle()` op → its value, or throws its error |
| `onState(fn)` | `ctx.state()`'s value, now and at each `ctx.refresh()` |
| `send(msg)` `onMessage(fn)` `drop(files)` `close()` | in a `ctx.window` window only |

`language` and `accent` (#rrggbb) are in the address; light or dark is `prefers-color-scheme`. A contributed page is out of the way while something of TwinDesk's is
drawn over it, and keeps running while another page is shown.

### A page on the phone

Since 3.6.0. The plugin still runs on the computer; its page shows in TwinDesk on an Android phone or an iPhone or iPad (Plugins there), over Wi-Fi.
It's there by itself; the person can remove it from a phone, and bring it back, in General › Plugins on that phone (its kept data goes with it).

```json
"phone": { "title": "Boards", "desc": "Draw here", "html": "ui/index.html", "uses": ["notify", "clipboard"] }
```

It's also in [TwinDesk Web](../README.md#twindesk-web), under Plugins, on any device with a browser. The page is the same; it loads its files from the
computer, at an address only that device has, in a frame that reaches nothing else.

The phone gets the files of the html's folder and of the folders in it, never `main.js` or anything beside it: 200 files and 8 MB at
most. Its icon and colour are those of the plugin's first `contributes.pages`. The page has `TwinDesk.call(op, args)` and
`TwinDesk.onState(fn)`, as on the computer, plus `TwinDesk.phone` (below; not there on a computer) and `TwinDesk.look` (`{dark, accent}`). It has no network and
no other page to go to. A script needs a file of its own: none in the html.

`ctx.phonePage` is there when the manifest has `phone` and TwinDesk can do it, so look first:

```js
if (ctx.phonePage) {
  ctx.phonePage.handle('add', async (args, device) => list.add(args.text)); // what a phone may ask for
  ctx.phonePage.state((device) => ({ items: list.all() }));                 // what its page shows
  list.onChange(() => ctx.phonePage.refresh());                             // sent only while the page is open there
}
```

What `ctx.handle` registers can't be reached from a phone. Treat what comes in as you would anything from another device. A message
is 256 KB at most, each way. The person can keep a phone out in the plugin's rows, as with a computer.

**The phone itself.** `TwinDesk.phone` in the page. What has a name in the last column works only when the manifest's `phone.uses`
lists it; `TwinDesk.phone.can(name)` says whether it is there. All of it works only while the page is on the screen.

| | | uses |
|---|---|---|
| `os` `name` | `'android'`, `'ios'` or `'web'` (TwinDesk Web); the model | |
| `onBack(fn)` | Back was pressed: return true if you went back inside the page, else it closes | |
| `close()` | closes the page | |
| `haptic(kind)` | `'tap'` `'heavy'` `'good'` `'bad'` | |
| `awake(on)` | the screen stays on | |
| `turn(how)` | `'portrait'` `'landscape'` `'any'` | |
| `store.get(key)` `store.set(key, value)` | kept on this phone for this plugin, 256 KB in all; null removes | |
| `copy(text)` `paste()` | the phone's clipboard; iOS asks the person before it gives it | `clipboard` |
| `keep(key, value)` `kept(key)` | what the page needs while the computer is away (below) | |
| `away` `onAway(fn)` | true: it opened without the computer; `fn(false)` once it's back | |
| `share({title, text})` | the phone's share sheet | `share` |
| `open(url)` | an https address, in the browser | `open` |
| `voice()` | one sentence, spoken; `''` if nothing was. Android only: the iPhone's keyboard has dictation | `voice` |
| `record(fn)` `stopRecord()` | the microphone, below. Android only | `record` |
| `motion(fn)` | `fn({rot, up, dt})` up to 80 times a second: the turn in radians since the last one, and which way is up, by the phone's x, y and z. null: no gyroscope. Returns a function that ends it | `motion` |

A picture or a photo: `<input type="file" accept="image/*">`.

**Recording.** With `"record"` in `phone.uses`, since TwinDesk 4. Ask `TwinDesk.phone.can('record')` first: false on an iPhone, in TwinDesk Web and in an
earlier TwinDesk. `record(fn)` starts only after a tap in the page, and the first time Android asks the person. It gives `{audio, type}` once
`stopRecord()` is called or 45 seconds are over: base64 of an .m4a (AAC), `'audio/mp4'`, 240000 characters at most, so it fits in one
`TwinDesk.call`. `fn`, when there is one, gets what there is so far about every 2 seconds, as `'audio/aac'`.

```js
talk.onclick = async () => {
  if (talking) return TwinDesk.phone.stopRecord();
  talking = true;
  try { const { audio, type } = await TwinDesk.phone.record(); await TwinDesk.call('heard', { audio, type }); }
  catch (e) { say.textContent = e.message; }   // not allowed, or a call has the microphone: a sentence to show
  talking = false;
};
```

TwinDesk shows over the page that it's recording; a tap there ends it too. Closing the page, leaving the app or losing the computer throws the
recording away. Nothing is kept on the phone or the computer. What was said may have been misheard: show it, and let a person start what it asks for.

TwinDesk Web has no `voice` and doesn't open without the computer (no `keep` or `away`). The rest is there when the browser has it, so ask
`TwinDesk.phone.can(name)`.

**Without the computer.** With `"away": true` in `phone`, the page also opens while the computer isn't connected, to read: `TwinDesk.phone.away`
is true, `onState` gets the last state it had, and every `TwinDesk.call` fails. Keep what else it needs as it comes, and read it back then:

```js
const phone = TwinDesk.phone, reads = phone && phone.keep;        // not in TwinDesk 3.5.1
async function note(id) {
  if (reads && phone.away) return phone.kept(`note.${id}`);       // null: never opened on this phone
  const n = await TwinDesk.call('get', { id });
  if (reads) phone.keep(`note.${id}`, n).catch(() => {});
  return n;
}
```

2 MB each and 8 MB for a plugin; past that, the ones kept longest ago go. The phone may clear it when it's short of space. Turn off what
changes things while `away` is true. TwinDesk says over the page that it's read-only. Once the computer is back, `onAway(fn)` gets false,
then the state comes and calls work. A page that was open when the computer went stays as it is. Removing the plugin from the phone or on
the computer, or forgetting the computer on the phone, removes the copy.

**When the page is closed**, with `"notify"` in `phone.uses`, also over Bluetooth:

```js
const ok = await ctx.phonePage.ask({ title: 'Send the mail?', text: 'To Ada: See you at 5', allow: 'Send', deny: 'Don’t', timeout: 300000 });
if (ok === true) send();              // false: they said no. null: nobody answered in time (5 minutes unless you say; 1 hour at most)
ctx.phonePage.notify({ title: 'Done', text: 'The mail is sent' }); // → how many phones were told; 20 a minute at most
```

`ask` shows a notification with two buttons on every phone the person lets the plugin use, or only on `device`; the first answer counts
and the others go. Allowing needs the phone unlocked. At most 8 questions wait at once. `ctx.phonePage.devices()` lists the phones there now.
Take only `true` as a yes. iOS stops an app that is out of sight after a while, so an iPhone may hear a question only once TwinDesk is
open again.

### Streams

Since TwinDesk 3.6.0, for a song or a film that isn't in the plugin's folder, or is on another computer: it plays, and jumps ahead,
without being there whole.

```js
ctx.stream((what) => {                              // 'song/abc': whatever comes after the plugin's id in the address
  const s = songs.get(what.slice(5));
  return s && { size: s.size, type: 'audio/mpeg', read: (at, length) => s.bytes(at, length) };   // a Buffer, or its Promise
});
```

A page of the plugin's plays it with `<audio src="td-stream://<plugin's id>/song/abc">` (also `<video>` and `<img>`). A page with
a policy of its own needs `media-src td-stream:` in it.

- It's asked for at most 256 KB at a time, and only as the page takes them. Jumping ahead (Range) works. `read` may give less than
  asked, never none.
- `type` is `audio/…`, `video/…` or `image/…`. null, or an error: the page gets an error.
- Only the plugin's own pages reach it, while it's on. An older TwinDesk has no `ctx.stream`: ask for `"twindesk": ">=3.6.0"`, or look
  before using it.
- From another computer, `read` can `peer.ask` for the piece: base64 of 180000 bytes fits an answer.

## Capabilities

Each asked for is shown to the person before installing.

| Asked for | Gives |
|---|---|
| `peer` | `peer.devices()` `send()` `ask()` `on()` `onChange()` `allowed(device)` `onRevoke(fn(device))`: the same plugin on the other computers. One-to-one there is one, in Multi-device several. A message is at most 256 KB; `peer.sendFile()` `peer.onFile()` for more: [files](#files-between-computers) |
| `notify` | `notify(title, body, onClick)`, `openPage()` |
| `open` `files` `clipboard` `devices` | `open(link or path)`, `pickFiles()` (`{folders: true}`: folders) `receivedFolder()` (where TwinDesk puts what arrives), `clipboard.read()/write()`, `devices.list()` |
| `net` `exec` | nothing given: it says the plugin uses the internet, or runs a program |

**Which computers may use it here.** Every connected computer may, until the person at this one changes it in the
plugin's rows in the Plugins window: *Always allowed*, *For an hour* or *Not allowed*, for each computer. From one that
isn't allowed nothing reaches `peer.on()`, and its `peer.ask()` fails with `not allowed`. A plugin can't change this
itself. `peer.onRevoke(fn)` is called when a computer is no longer allowed, so the plugin lets go of what it was doing
for it. A plugin that shows the screen or runs something for others should still ask first (`confirm`).

### Files between computers

With `peer`, since TwinDesk 3.6.0, for anything bigger than a message:

```js
const d = ctx.peer.devices().find((x) => x.files);  // it has the plugin on, and its TwinDesk takes files
const stop = new AbortController();
await ctx.peer.sendFile(d.id, 'photo', '/path/to/photo.jpg', {   // a path, or a Buffer
  name: 'photo.jpg', data: { note: 'abc' },         // JSON that goes with it
  onProgress: ({ sent, size }) => {}, signal: stop.signal,   // stop.abort() cancels
});

ctx.peer.onFile('photo', { max: 50e6, accept: ({ name, size, data }, from) => size > 0 }, async (file, from) => {
  await fs.promises.rename(file.path, path.join(ctx.dataDir(), 'photo.jpg'));   // keep it: move it
  return { saved: true };                           // what sendFile gives at the other end
});
```

- The file goes from disk to disk in small pieces, and the handler runs only once all of it is there and its SHA-256
  matches. `file` is `{path, name, size, data}`. It's deleted after the handler, unless the handler moved it.
- `max` is 100 MB unless said (4 GB at most). `accept` may ask the person first; false or an error refuses.
- `file.name` is safe to save under, but it's what the other computer said: don't overwrite by it.
- A plugin's files for one computer go one after another. Other messages get through meanwhile, a little slower.
- It ends with an error when the person sets either computer to *Not allowed*, the connection goes, the plugin is
  turned off, or nothing moves for 30 s. It doesn't resume: send it again. Through Bluetooth at most 64 KB.
- An older TwinDesk has no `ctx.peer.sendFile`: ask for `"twindesk": ">=3.6.0"`, or look before using it. Where only
  the other computer is older, its `files` in `devices()` is false, and `sendFile` fails with `not on there`.

## The newer capabilities

`actions` `events` `phone` `control` `confirm` `shortcuts` `window` `phonewindow` `crossing` `flick` `computer` `screen` `input` `trackpad`. The names in `ctx` are the same, but
for `ctx.phoneWindow`. Their code is loaded when the first plugin that asks for one starts. Devices are named by id
(`ctx.phone.devices()`, `ctx.devices.list()`); where a phone's id may be left out, it is the last one that connected.
Functions that ask a phone return promises, and throw a sentence you can show.

### actions

What the Deck can do, without the Deck module and without a phone, and a few things on a phone.

- `actions.catalog()` → `[{id, label, desc, group, fields, ok, why}]`, in the person's language. `ok` is false with `why`
  where this computer can't. `fields`: `[{key, type, label, min, max}]` with type text, number, switch, keys, path,
  paths, app, device or steps. `label` changes with the language: keep `id`.
- `actions.run({id, args})` → `{ok, why}`; never throws. `args` by the fields' keys.
- `actions.apps()` → `[{id, name}]`, for a field of type app.

```js
await ctx.actions.run({ id: 'volume.set', args: { level: 30 } });
await ctx.actions.run({ id: 'keys', args: { combo: 'Mod+Shift+KeyK' } });
await ctx.actions.run({ id: 'macro', args: { steps: [{ action: { id: 'url', args: { url: 'https://…' } } }, { wait: 500 }, { action: { id: 'sys.lock' } }] } });
await ctx.actions.run({ id: 'phone.torch', args: { device: id, on: true } });
```

The phone's: `phone.ring` `phone.ringstop` `phone.lock` `phone.dnd {on}` `phone.torch {on}` `phone.volume {level 0–100}`
`phone.sendfile {paths}` `phone.sendclip` `phone.notify {title, text}`, each with an optional `device`. `ok` means the
phone was told; whether it may (Do Not Disturb access, Lock) is the phone's.

### events

`events.on(name, fn, options)` → the function that stops it. `events.names` lists them; `events.why(name)` is '' or, where this
computer can't tell of it, a sentence to show. `on()` is then harmless, and nothing is polled in its place. A source is watched from its first
listener to its last, once for all plugins.

| Name | `fn` gets | How it is known |
|---|---|---|
| `device.connected` `device.disconnected` | `{device, name, os, phone}` | the connection |
| `device.near` `device.away` | `{device, name, os}` | TwinDesk's own search; away after 20 s without it |
| `call.ringing` `call.started` `call.ended` | `{device, number, name, dir: 'in' or 'out'}`, ended also `missed` | the phone (Calls on) |
| `sms` | `{device, thread, from, name, text, at}` | the phone (Messages on) |
| `notification` | `{device, id, app, appName, title, text, at, reply}` | the other device (Notifications on) |
| `battery` | `{device, level, charging}` | the device says |
| `computer.battery` | `{level, charging}` | Windows; `pmset -g pslog`; UPower |
| `computer.locked` `computer.unlocked` | `{}` | the system |
| `computer.idle` | `{idle, seconds}` | `options.seconds` (300 if not given): one timer, see below |
| `computer.awake` | `{}` | the system: it slept and is back |
| `wifi` | `{device, ssid, connected}`, device '' for this computer | Windows; `route monitor`; `nmcli monitor`. A phone's when it says |
| `app.front` | `{device, app, title}`, device '' for this computer | Windows and macOS say; `xprop -spy` on X11. Not on Wayland: only phones' own |
| `clipboard` | `{device: '', text}`: something copied here | Windows says; macOS and Linux: a look every 2 s |
| `file.received` | `{device, paths, count, complete}` | TwinDesk |
| `media` | `{device, app, title, artist, album, playing}` | Windows, macOS and MPRIS say; the phone too (Media controls on) |
| `kvm` | `{mode, device}`: 'home', or where the mouse and keyboard are | TwinDesk |
| `computer.fullscreen` (3.4.2) | `{on}`: an app covers the whole screen, or no longer | Windows says. Not on macOS and Linux: `why` says so |
| `computer.windowDrag` (3.4.2) | `{at, id, x, y}`: a window held by its title bar: `at` is `start`, `move` or `end` | Windows says, on a Mac TwinDesk's helper, and only while a plugin listens |
| `transfers` (3.4.2) | `{moving}`: a transfer of File Sharing started or ended; how many are going | How far each is: `control.transfers()`, asked while one moves |
| `rezume` (3.4.2) | `{offer}`: what the other device offers to go on with, as `control.rezume.offer()`, or null | TwinDesk (ReZume on) |

`events.now(name)` reads how something is at this moment, once, and watches nothing: a promise of what the event gives, or
null where this computer can't tell. For `wifi`, `app.front`, `computer.battery` (this computer's), `computer.locked`
→ `{locked}` (on Linux only where the desktop says) and `computer.idle` → `{seconds}`.

Where a look can't be avoided it's slow and only while you listen: the clipboard on macOS (its change number only) and
Linux, 2 s; idle, a timer set for when the time can be up at the soonest, and while idle a look every 15 s for the
return; a system program that isn't there (nmcli, xprop, dbus-monitor), 30 s.

`title` in `app.front` is the title when the app came to the front; on Windows and Linux a changed title alone isn't told.
What a password manager marks as concealed isn't told as `clipboard`.

### phone

Everything follows the person's switches: Calls, Messages, Photos, Files, Notifications and Media controls off in
TwinDesk is refused, with *Messages is off in TwinDesk*. The last argument is the phone's id.

| `phone.` | |
|---|---|
| `devices()` | `[{id, name, os, battery, charging}]`, connected ones |
| `notifications.list(id)` `.reply(nid, text, id)` `.act(nid, i, id)` `.dismiss(nid, id)` `.picture(nid, id)` | list: `[{id, app, appName, title, text, at, reply, picture, actions: [{i, label}]}]`. Since 3.6.0 `picture` says it came with one, and `.picture()` gives it: a data URL or ''. Phones send them while TwinDesk's own pop-ups are on |
| `messages.threads(id, n)` `.thread(threadId, {before, n}, id)` `.send(to, text, id)` | thread: `{items, more}` |
| `calls.log(id, n)` `.contacts(query, id)` `.dial(number, id)` `.answer(id)` `.hangup(id)` | |
| `photos.list({kind, before, n}, id)` `.thumb(photoId, id)` `.save(ids, id)` `.delete(ids, id)` | kind: all, photos, videos, screenshots. list: `{items, more, next}`; `next` is the `before` of the next page. thumb: base64 JPEG. save: they arrive as received files (`file.received`). delete: `{gone, failed, confirm}`; the phone asks the person |
| `files.list(path, id)` `.save(paths, id)` `.upload(folder, localPaths, id)` `.rename(path, name, id)` `.mkdir(folder, name, id)` `.delete(paths, id)` | paths are inside the phone's shared storage, '' its top. list: `{path, items, free, total}` |
| `media.state(id)` `.act('play', 'pause', 'toggle', 'next', 'prev' or 'seek', {pos}, id)` | state: `{app, appName, title, artist, album, playing, duration, position, art}` or null; `art` (3.4.2): the cover, a data URL or '' |
| `apps.list(id)` `.open(appId, id)` | open: the app in a window here, as from its page (needs wireless debugging or TwinDesk's own screen sharing) |
| `toggles.get(id)` `.set(name, value, id)` | wifi, bluetooth, data, hotspot, torch, dnd, rotate, saver: true or false; volume 0–1; ringer normal, vibrate, silent. What the phone can't change it refuses |
| `ring(on, id)` `lock(id)` | |
| `screen(id)` | the phone's screen in a window here, as from its page |

An iPhone has only what TwinDesk has there: no calls, messages or notifications of its own.

### control

- `control.list()` → `[{path, type: 'switch', 'number', 'select' or 'color', label, value, options, min, max, step, offOnly}]`:
  the settings this app has that a plugin may change. `control.get(path)`; `control.set(path, value)` → `{ok, value, why}`.
  They change through the same calls as TwinDesk's own window. Keys, tokens, passwords and pairings are not among them.
- `offOnly: true` marks the switches that let another device in, or a plugin at your phone's things. They can be switched
  off here, never on: *Only you can switch this on, in TwinDesk*.
- `control.layout.get()` and `.set()`: in Multi-device `{selfId, cells: [{id, x, y}]}`; one-to-one `{side}`, where the
  other computer is: left, right, top or bottom; `along` there is how far along that side, null when centred.
- `control.layout.move()`, one exact place: `{id, cell: {x, y}}` in the grid, `{id, x, y, snap}` on the monitor map (snap 0: right there), `{reset: true}`,
  `{skip}` (pass devices that are away); one-to-one `{side, along}`. `control.layout.map()`: where every monitor is (Multi-device, else null).
- `control.devices()` → `[{id, name, os, phone, paired, connected, selected, nearby, dial}]`: every device TwinDesk knows, not only the
  connected ones. `control.connect(id)` asks a paired one for its connection and `control.disconnect(id)` ends it. Pairing is the person's.
- `control.monitors()` → `[{device, id, name, x, y, width, height, scale, primary}]`; device '' is this computer, and one-to-one has the other's too.
- `control.share.get()` → `{on, mode, status, error, targets}`; `.start({mode: 'mirror' or 'extend', monitor, device})`, `.stop(device)`: this
  computer's screen on the other device, as Share Screen.
- `control.plugins.list()` and `.set(id, on)`: the switches of the Plugins window. A developer plugin goes on only in developer mode.
- `control.pairs.get()` and `.set(id, feature, {out, in})`, Multi-device's per-device switches. `in: true` and `terminal` are refused.
- `control.audio.get()` and `.set({send, …})`, as `/v1/audio` in docs/local-api.md; receiving and microphones can't be switched on.
- `control.kvm.get()` → `{mode, device}`; `.home()`; `.to(id)`, the keyboard and mouse straight to that device, or
  `.to(id, {display, side, offset})` to a place on an edge there (offset 0 to 1) → whether they went; `.displays(id)` →
  `[{id, name, x, y, w, h}]`, that computer's displays; `.locked()` and `.lock(on)`, the pointer kept where it is.
- `control.send(paths, id)` sends files. `control.clipboard.get()`, `.set(text)`, `.send(id, text)` (what's copied, without text).
  `.recent()` → `[{at, dir: 'in' or 'out', image, text}]`, Clipboard's Recent with the start of each text; `.copy(at)` puts one back.
- `control.pages.list()` → `[{id, title, page, words}]`: TwinDesk's pages (`page` is '') and what is on them, as its own search
  has it, without those of modules that are off. `control.pages.open(id)` opens its window there.
- `control.devices.list()` → `[{id, name, os, phone, connected, near, connect}]`: the devices paired with this computer.
  `control.devices.connect(id)` connects one that is near (`connect` is true). It never pairs a new one.
- Since 3.4.2 `list()` also has `battery` (0 to 100, or null) and `charging`, a computer's too, and:
  `control.devices.state(id)` → `{can, battery, charging, volume, bluetooth, dnd, ringing}` or null, what that phone or computer
  says of itself (null where it doesn't); `control.devices.do(id, what, value)`: `ring` `ringStop` `lock` `sleep`, `bluetooth` and
  `dnd` with true or false, `volume` with 0 to 1. `can` has the ones it takes. Any TwinDesk at the other end will do.

- `control.portals.get()` → `{supported, on, mine, peers: [{id, name, displays, rules}]}`, Mouse › Cursor portals; `.set(rules, device)` → `{ok, why}`.
- `control.shelf.open('shelf' or 'recent')`, `control.shelf.add(paths)`: File Shelf's window. `control.transfers()`: File Sharing ›
  Transfers. `control.apps()`: the other computer's apps, after `control.run('listApps')`.
- Since 3.4.2: `control.screen(id)`, another computer's screen in a window here, as Receive screen's button (a phone's: `phone.screen(id)`).
  `control.rezume.offer()` → `{id, kind: 'web', 'doc', 'app' or 'window', title, name, url, app, icon, at}` or null, what the other device
  offers to go on with; `.take()` opens it here, `.dismiss()` leaves it.
- `control.run(name, …args)`: more of what TwinDesk's window does, with the arguments its page gives (`*/ipc.js`). `control.can()`
  lists what this app has of: `pauseSend` `resumeSend` `forgetSend` `cancelDrop` `transfer` `pinHistory` `muteNotifApp`
  `openReceivedFolder` `openDrive` `listApps` `launchApp` `wakePeer` `refreshFound` `openMonitor` `remoteScreen` `iosScreen`
  `identifyDisplays` `addVirtual` `resizeVirtual` `removeVirtual` `checkUpdates`.
- Not for plugins: pairing, what other devices may do here, debugging, the terminal, shared folders, the camera and microphones.

### confirm

```js
const a = await ctx.confirm({ title: 'Delete 3 files?', body: 'From the phone.', detail: 'a.txt\nb.txt', allow: 'Delete', timeout: 60000 });
```

→ `'once'`, `'always'` or `'deny'`, in a window of TwinDesk's own that says which plugin asks. Deny is the default, Enter
never allows, and closing it or the timeout (60 s) is deny. Remembering `'always'` is the plugin's. At most 5 wait at
once; more are denied. `signal` (an AbortSignal) takes the question back: aborted, it closes and is `'deny'`.

### shortcuts

`shortcuts.set(id, accelerator, fn)` → `{ok, why}`: works in every app. `accelerator` as `row.keys` gives it, or
Electron's words; '' removes it. It needs Ctrl, Alt or Command (F1 to F24 and media keys don't). `why` says when TwinDesk or
another app has it. Not on Wayland, which lets no app have them.

`shortcuts.command(id, fn)` → a command that runs `fn` in the TwinDesk that is open, to show to the person for a shortcut of
the system's own (`twindesk --plugin=<plugin>/<id>`). Linux only, '' elsewhere. `id` is 1 to 20 lowercase letters, digits
and dashes. With TwinDesk not open it opens TwinDesk.

### window

`window.open({html, width, height, frame, onTop, center, corner, focus, hideOnBlur})` → `{send(msg), on(name, fn), show(), hide(), close(), visible}`.
`on`: message, closed, blur, shown, hidden. `html` is a file of the plugin. With `hideOnBlur` it hides when the person
clicks elsewhere: `show()` brings it back at once, so keep one that opens often. Up to 6. On Wayland the system places it.
It opens in the middle of the display the pointer is on, unless `center` is false; with `center: true` also at each `show()`.
Without a frame and with `onTop` it is a panel on the Mac: it takes the keys while the app in front stays in front.
`corner: true` puts it at the bottom right instead of the middle, and with `focus: false` it never takes the keyboard.
Since 3.6.0 a page in a window with a frame may fill the screen (`requestFullscreen()`, on a click); Esc and F11 leave it.

**One that floats** over other apps: at an edge, round a Mac's notch, a strip that catches the pointer. Any of these makes one; it
has no frame and may be of any size.

| Option | |
|---|---|
| `at` | `'top'` `'bottom'` `'left'` `'right'`: the middle of that edge of the display, kept as displays change; or `{x, y}`. Since 3.4.2 also `'top-left'` `'top-right'` `'bottom-left'` `'bottom-right'` |
| `display` | the id of the display for `at`; without it, the one the pointer is on |
| `over: true` | over the menu bar, the taskbar and full-screen apps |
| `transparent: true` | only what the page draws is seen |
| `clickThrough: true` | clicks go to what is under it |
| `focusable: false` | it never takes the keyboard |

- `win.place({at, display, width, height})`: another size or place, growing from its edge. `win.clickThrough(on)`.
- `win.shape({x, y, width, height})` (3.4.2): only this part of it is there, and what is under the rest gets the clicks; `null`: all of it. `win.keyboard(on)` (3.4.2): one with `focusable: false` takes the keyboard while something is typed in it, and gives it back.
  Nothing moves or is sized, so an animation inside doesn't jump. On a Mac it returns false: `place` it.
- Files dropped on it (`files` capability): in the page `TwinDesk.drop([...event.dataTransfer.files])`, and `win.on('drop', paths)`
  in the plugin gets their paths. The page never does.
- Files out of it (`files`): `win.drag(paths)`, asked for by its page's `dragstart`.
- `window.displays()` → a promise of `[{id, name, x, y, width, height, work, scale, primary, notch}]`; `notch` is `{width, height}` at the middle
  of its top, or null. `window.pointer()` → `{x, y}`.

It goes away while TwinDesk asks something (`confirm`) and comes back after. Windows draws none smaller than 32 × 39: what is
beyond your size is cut off, so give the page's parts sizes in px. A page that isn't moving costs next to nothing: use CSS
transitions, and no timers while it is idle.

A portal of your own is a thin strip that asks for the crossing. At rest it runs nothing:

```js
const [to] = ctx.devices.list();
const strip = ctx.window.open({ html: 'strip.html', at: 'left', width: 2, height: 300, transparent: true, focusable: false, focus: false });
strip.on('message', () => ctx.control.kvm.to(to.id, { display: ctx.control.kvm.displays(to.id)[0].id, side: 'top', offset: 0.5 })); // sent on mouseenter
```

### computer

Since TwinDesk 3.4.2; an older one refuses a plugin that has it in `needs`, and gives no `ctx.computer` to one that has it in
`wants`. This computer, as the Deck and TwinDesk's helper already read and change it. Each call is one question or one
command, a promise; nothing is watched for it. Levels are 0 to 1. For changes, listen to `events`: a volume changed
elsewhere has none.

| `computer.` | |
|---|---|
| `can()` | `{sound, mixer, media, brightness, keyboard, bluetooth, windows, apps, share}`, at once: false where this computer hasn't it |
| `share(paths)` | the system's own Share for files, at the pointer: the Mac's menu (AirDrop is in it), Windows' Share. None on Linux |
| `sound.get()` | `{level, muted, mic: {level, muted}, outputs, inputs}`, the last two `[{id, name, on}]` |
| `sound.set({level, muted})` `.mic({level, muted})` `.output(id)` `.input(id)` | either of the two may be left out |
| `mixer.list()` `.set(name, {level, muted})` | each app's volume, `[{name, level, muted}]`. Not on a Mac |
| `media.now({art})` | `{app, title, artist, album, playing, position, duration}` or null. Seconds; null where the app doesn't say. With `art: true` also the cover, a data URL or '' (on Linux only one that is a file) |
| `media.act('play', 'pause', 'toggle', 'next', 'prev' or 'seek', {pos})` | |
| `brightness.list()` `.set(level, id)` | `[{id, name, level, internal}]` |
| `keyboard.get()` `.set(level)` | the light under the keys: `{level}`, or null where there's none. Since 4.0.0. A Mac's, and a Linux laptop's with brightnessctl |
| `bluetooth.get()` `.set(on)` `.connect(id, on)` | `{on, devices: [{id, name, connected, audio}]}` |
| `windows.list()` `.act(id, 'front', 'minimize', 'restore' or 'close')` `.place(id, {x, y, width, height})` `.snap(id, {x, y, width, height}, {display, next})`: a part of its display, 0 to 1, or of another. `.board()` → `{apps: [{name, icon, windows: [{id, title, minimized, front, display, x, y, width, height}]}], displays}`, places 0 to 1; also `desktops: [{id, name, current, windows}]` and `can: {add, move}`. `.desktop(id)` goes to a virtual desktop (`'new'`: a new one), `.desktop(id, window)` moves a window there. Desktops: Windows and macOS, moving: Windows | `[{id, app, title, minimized, front, x, y, width, height}]`. Not on Wayland |
| `apps.list({icons})` `.open(id)` | `[{id, name, icon}]` |
| `state()` | `{dark, cpu, memory, temp}`: cpu since the last ask |

Position moves on by itself while something plays: ask once and count, don't ask each second.

### crossing

The animation where the pointer leaves or arrives, in place of TwinDesk's own. You give its frames once; TwinDesk draws them, and
nothing of yours runs at a crossing. Off on the Mouse page is off for yours too.

- `crossing.set({leave, arrive, leaveSpot, arriveSpot})`, or null for TwinDesk's own; it throws what's wrong. The last plugin to set one
  has it, until it stops. `crossing.preview({arriving})` plays it at the nearest edge. `crossing.why()` is '' or why nothing shows.
- Each is `{ms, frames}`: 100 to 1500 ms, up to 90 frames of up to 80 shapes, 200 KB in all.
- A shape is `[kind, colour, alpha, width, …numbers]`. Kind 0 is a circle (x, y, r), 1 a closed shape (x, y, …), 2 a line (x, y, …), 3 a soft
  spot of light (x, y, r). Colour is 0xRRGGBB, or -1 for the system's accent. Width 0 is filled.
- x is how far in from the edge and y along it from the pointer, both up to 200; TwinDesk turns it to the edge crossed. `leaveSpot`
  and `arriveSpot` are for a jump with no edge, around the pointer.

### flick

Since 3.6.0. The [animation of files](flick.md) dragged or flicked to another device, in place of TwinDesk's own.

- `flick.set({html, data, light})`, or null for TwinDesk's own; it throws what's wrong. `html` is a page of your plugin, `data` anything JSON for it.
  With `light`, a colour as `#ff3b2f`, TwinDesk makes the edge glow and bend under your page in it. Your page never gets the screen.
  The last plugin to set one has it, until it stops. With Animation on None yours isn't shown either.
- `flick.preview({leaving})` plays it at the side nearest to the pointer. `flick.why()` is '' or why nothing can show.
- The page lies over the whole screen, see-through, and no click reaches it. It's made for a flick and closed after it: call
  `TwinDesk.close()` as soon as yours has ended. Load no network content, and stop drawing when nothing moves.
- `TwinDesk.onMessage(fn)` gets `{do: 'hold'|'go', side, at, x, y, dx, dy, land, width, height, count, files, drag, leaving, data}`: files
  held at the point x, y of the border (dx, dy points into the screen), then let go. `land` is where they end, `leaving` says they go away
  from here, and `files` are the first three, as `{name, dir, thumb}`. Then `at` (they moved along the edge), `pics` (their pictures, a
  moment later), `off` (taken back), and with `drag`, `follow {x, y}` with the pointer until `drop`.
- **On the phones** connected to this computer the scene you set plays too, with the same data and light, as soon as it's set (TwinDesk 3.6.2).
  They get the files beside its page: html, js, css, json, pictures and fonts, without `main.js`, the manifest, `test/` and `pictures/` at the
  plugin's top; keep them under 200 files and 8 MB. For a scene of their own: `"phone": {"scene": true, "html": "scene/scene.html"}` in the manifest, and the phones connected to this computer draw
  flicks with that page. The folder it's in goes to them, so keep only the scene there. Say how it looks with
  `ctx.phonePage.state(() => ({data, light}))`, or null for TwinDesk's own, and `ctx.phonePage.refresh()` when that changes. The page gets
  the same messages.
- `flick.setDrag({html, data, light})`: the same for files dragged across and not flicked. Without it they get the light at the edge.

### screen

Since TwinDesk 3.5.0. A picture of this computer's screen, **only after the person at it allows it**. TwinDesk asks, in its own words and window: *Allow
once*, *For an hour*, *Always allow* or *Deny*. The answer is kept by TwinDesk, shown in the plugin's rows in the Plugins window
with when it was last used, and changed or taken back there at any time. A plugin can't answer or change it.

```js
const p = await ctx.screen.capture({ why: 'To read the error on it', format: 'jpeg', maxSide: 1600 });
// { data: Buffer, mime, width, height, display, area: { x, y, width, height }, at }
```

- `screen.capture({display, rect, maxSide, maxBytes, format, quality, why})`: `display` is an id of `displays()` (the main one if not given);
  `rect` only that part, in the desktop's points; `format` 'png' or 'jpeg' (`quality` 30 to 95). `maxBytes` makes it smaller until it
  fits: 180000 leaves room for base64 in one `peer` message. `why` is shown under the question as the plugin's reason.
- While the computer is locked or its displays are off there may be no picture (a Mac gives none): it throws and says so.
- It throws `not allowed` after a no. It may then ask again after 30 seconds. One question at a time.
- `area` is what the picture covers in the desktop's points, and `display` its id, or 'all' when it holds every display.
- `screen.displays()` → `[{id, name, x, y, width, height, scale, primary}]`. `screen.why()` is '' or why there can be no picture here.
- `screen.allowed()` → 'ask', 'hour', 'always' or 'no'. `screen.onAllowed(fn)`: `fn(how)` when that changes, also when the hour ends.
  Returns the function that stops it. A plugin that takes pictures again and again stops there.
- For another computer's screen, `peer.ask` the plugin there: it captures, and the person there is asked.

### input

Since TwinDesk 3.6.0. This computer's mouse and keyboard, **only after the person at it allows it**: asked, kept and taken back as for
[screen](#screen).

```js
await ctx.input.click(400, 300, { why: 'To press Play in your music app' }); // also button: 'right', count: 2
await ctx.input.keys('Ctrl+S');
await ctx.input.type('Hello');
```

| `input.` | |
|---|---|
| `move(x, y, {why})` `click(x, y, {button, count, why})` `drag(x0, y0, x1, y1, {button, why})` | the desktop's points. Not on a Mac yet |
| `wheel(dx, dy, {why})` | lines, at most 100 |
| `keys('Ctrl+S', {why})` | pressed together, then let go. Names, or key codes in a list: `['ControlLeft', 'KeyS']` |
| `type(text, {why})` | at most 20000 characters. Not on Wayland. On X11 a letter can now and then come out wrong: check what matters |
| `can()` | `{pointer, keys, type, why}`: what this computer can do, and why not now |
| `allowed()` `onAllowed(fn)` | as for screen |

- Each is a promise. *Allow once* is for that one call. It throws `not allowed` after a no.
- **Never on TwinDesk itself:** it throws while one of its windows has the focus or a question is open, and for a point where one of
  its windows is. Otherwise a plugin allowed once could press Always allow. Wayland doesn't say where windows are: there the
  pointer is refused while any window of TwinDesk's is open.
- It throws while the person used the mouse or keyboard in the last second, and while they are used on another device from here.
  From another computer that uses this one it works: that's the same person.
- After a yes it waits, at most 10 seconds, until their hands are off and TwinDesk's window is no longer in front.
- Taken back, or the plugin turned off: an action stops halfway, and what it held down is let go.

### trackpad

Since TwinDesk 4.0.0. One finger sliding along an edge of this computer's trackpad, as a slider. Nothing else of the trackpad is told,
and it's read only while you listen.

- `trackpad.edges({edges: ['left', 'right', 'top', 'bottom'], size}, fn)` returns what stops it. `size`: how much of the trackpad is an edge,
  0.02 to 0.2, 0.06 by itself. `fn({at, edge, by, pos})`: `at` is `start`, `move` or `end`; `by` is how far the finger went along the edge since the
  start, 1 being the whole side, up and right being more; `pos` is where on it the finger is, from the bottom or the left.
- `trackpad.info()` → `{here, why}`: `why` is a sentence when there's no trackpad TwinDesk can read.

A finger counts when it came down in the edge alone and goes along it. The pointer stays where it is meanwhile. Two fingers, a drag and a finger that
comes from the middle are left alone, and so is everything while the mouse is on another computer. Set what you change at most
once at a time, the newest value last: moves come up to 80 times a second.

### phonewindow

`ctx.phoneWindow`: the windows of a phone's screen, its apps and its camera on this computer.

- `on('open' | 'close' | 'app' | 'rotate', fn)`, `list()`: `{id, device, kind: 'screen', 'app' or 'camera', app, title, width, height, focused, fingers}`.
  `width` and `height` are the picture's. `fingers`: how many it can hold at once, 10 through wireless debugging, 1 otherwise (pointer 0). `app` is '' for the screen unless the phone tells which app is in front (its Accessibility, in the full app).
- `button(win, {icon, title, op, args})` → `{remove()}`: in its title bar. `icon` is one of the Deck's symbols by name, or the
  `d` of a 24 by 24 path. Your op gets `{win}`.
- `layer(win, {js, css, data})` → `{send(msg), on('message' | 'closed', fn), remove()}`: a script of yours in that window, in a
  JavaScript world of its own. In it is `layer`:

| `layer.` | |
|---|---|
| `data` `root` | what you passed; an element over the window, for what you draw (it takes no clicks unless you say so) |
| `canvasRect` `size` `locked` | the picture on screen `{x, y, width, height}`, the phone's `{width, height}`, whether the pointer is held |
| `capture(fn)` | `fn(event)` sees keys and the mouse over the picture first; true keeps it from the phone. `null` ends it |
| `touch(action, pointerId, x, y)` | 'down', 'move', 'up', 'cancel'; pointer 0–9, x and y 0–1 of the picture |
| `scroll(x, y, dx, dy)` `pointerLock(on)` | |
| `send(msg)` `on('message' | 'size' | 'lock' | 'stop', fn)` | |

Events: `{type: 'keydown', 'keyup', 'mousedown', 'mouseup', 'mousemove', 'wheel' or 'blur', code, key, repeat, button, buttons, x, y,
dx, dy, deltaX, deltaY, pointer, shift, ctrl, alt, meta}`. A mouse button you kept is told when
it's let go wherever the pointer is by then. Let go of your fingers on `blur`; TwinDesk lifts those still down
when the layer goes. Until `capture()` the window's input is untouched, and with no layer it has none of this.

## By system

| | Windows | Mac | Linux X11 | Linux Wayland |
|---|---|---|---|---|
| `app.front` of this computer | yes | yes; without Accessibility only app switches | yes, with xprop | no, `events.why('app.front')` says so |
| `shortcuts` | yes | yes | yes | no, `why` says so |
| `wifi` of this computer | name needs Location on | macOS may hide the name: '' | with NetworkManager | with NetworkManager |
| `clipboard` event | at once | up to 2 s | up to 2 s | up to 2 s, where the desktop lets apps read it |
| `crossing` | yes | yes | with compositing | no, `why()` says so |
| Placed windows (`at`) | yes | yes | yes | the system places them |
| `trackpad` | precision touchpads | built in and Magic Trackpad | once TwinDesk may read the mouse and keyboard, `info()` says so | the same |
| `screen` | yes | with Screen Recording allowed | yes | with spectacle, grim or gnome-screenshot; every display in one picture |
| `actions` | the catalogue says what isn't there | the same | the same | fewer: no windows, no app in front |

Multi-device's layout and pairs aren't in one-to-one. Everything else is the same in both.

The format and the runner come from [icariantk](https://github.com/icariantk)'s plugin system (#497).
