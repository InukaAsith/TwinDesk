# A plugin's page

A page is data, not code. `ctx.page(() => cards)` returns cards; the window draws them with its own parts,
keeps them to these shapes (text only, no HTML), translates a bundled plugin's words, and puts the device line
on top (whether the plugin works with the device picked in the device bar, with a fix button). The function
runs again on every state push; call `ctx.refresh()` after something changed.

```js
ctx.page(() => [
  {
    title: 'Devices',
    note: { kind: 'info', text: 'Nothing connected.' },              // info | good | warn | bad
    rows: [
      { label: 'Gaming PC', hint: 'win', value: '2 ms', kind: 'good' },                 // a value on the right
      { label: 'Ping all', button: { label: 'Ping now', op: 'now', args: {}, primary: true } }, // → ctx.handle('now', args)
      { setting: 'every' },                                                             // one of its settings, here
      { label: 'Let {name} use it', vars: { name: 'Ryzen9' },                           // a switch: ctx.handle('allow') gets {on}
        toggle: { on: true, op: 'allow', disabled: false } },
    ],
    hide: ['key'],                                                    // settings that don't apply now
  },
]);
```

- `vars` fill `{names}` in a row's label, hint and value; a bundled plugin's text is translated first, so
  the name stays a name.
- `kind` colours a value (`good`, `warn`, `bad`) but the words must say it too: colour alone isn't read out.
- A row's `button.op` and `toggle.op` call `ctx.handle(op, args)`; a toggle's handler gets `{on}`. While the
  handler runs, the button is busy; an error comes back as its message.
- `{ setting: key }` places a setting there; settings not placed are drawn under Settings.
- **Tabs**: give cards a `tab: 'Chat'` (a short name); cards with tabs show one tab at a time under a tab bar,
  in the order they come. Keep the main thing in the first tab and setup in the last (the window's own
  Settings card goes there).
- **Several buttons**: `buttons: [{ label, op, args, primary }, …]` (up to three) instead of `button`.
- A button may ask first, `confirm: 'Delete “Notes”? It’s gone for good.'` (Cancel runs nothing), and switch to
  a tab once it ran, `tab: 'Chat'`.
- Don't add an "is off / not connected" note for the device picked at the top: the app's device line says it
  already, with the fix.

## Its own HTML (`page.html`)

When cards aren't enough (an editor, a canvas, a board), the manifest's `"page": { "title": "Notes", "html":
"ui/index.html" }` draws that file of its folder on its page, above its cards and settings, in a sandboxed frame
inside TwinDesk. Use it instead of a local web server or a browser tab.

```html
<!doctype html>
<script src="/_td/page.js"></script>          <!-- TwinDesk's helper: always first -->
<link rel="stylesheet" href="style.css">     <!-- its own files, by relative path -->
<textarea id="t"></textarea>
<script src="app.js"></script>
```

```js
// app.js
TwinDesk.onState((s) => { t.value = s.text; });              // its ctx.state(fn), now and on each change
t.oninput = () => TwinDesk.call('save', { text: t.value });   // → ctx.handle('save'); resolves with what it returns
TwinDesk.theme.dark;                                          // and CSS variables --td-accent, --td-card, --td-text,
                                                              // --td-muted, --td-line, --td-good, --td-warn, --td-bad…
```

- Its files come from `tdplugin://<id>/…`, only while it runs, only from its folder.
- TwinDesk sets its Content-Security-Policy: scripts, styles, pictures, fonts and media from its own files
  (inline too), and nothing else. **No network**: `fetch`, `XMLHttpRequest` and WebSockets are refused. What it
  needs from outside goes through its plugin: `TwinDesk.call(op)` to a `ctx.handle` that does it in `main.js`.
- The frame has no same-origin: no `localStorage`, cookies or IndexedDB (keep data in the plugin,
  `ctx.dataDir()`), no access to TwinDesk's window, no popups, no navigating the window. Links: an op that
  calls `ctx.open`.
- Its height follows its content. It's loaded again when the plugin is (a new version, `plugin_load`).
- Colours: its colour scheme is the window's (light or dark, set by TwinDesk before it draws). Leave the page's
  own background transparent: the card behind it shows through. `--td-card` and `--td-content` can be
  see-through (the Glass look); for a field that needs a solid surface, use `--td-control`, and always pair
  `--td-text` with one of these, never with a colour of its own like `#fff`.
- `TwinDesk.call` reaches only its own plugin's ops, as its buttons do; an op it hasn't fails with `no <op>`.
- Words and accessibility as everywhere: labels on controls, keyboard reachable, the app's colours.

## A chat card

```js
{ chat: {
  status: { text: 'Ready', kind: 'good' },
  messages: [{ from: 'you' | 'agent' | 'step' | 'error' | 'note', text, at }],   // **bold**, `code`, lists, ``` blocks
  send: { op: 'run', arg: 'prompt', placeholder: 'Ask…' },                        // ctx.handle('run') gets {prompt}
  busy: { text: 'Working · 12 s' }, stop: { op: 'stop', label: 'Stop' },
  disabled: 'Install it first.', actions: [{ label: 'New conversation', op: 'reset' }],
  suggestions: ['…'], empty: { title, text }, link: { op: 'open' },               // a link clicked → ctx.handle('open') gets {url}
} }
```

The window keeps the chat while the page is open (what's being typed, the scroll), reads a finished reply out
once, and not chunk by chunk.

## Buttons on devices (Overview › Paired)

With `devices`: `ctx.devices.actions(() => ({ [deviceId]: [{ op, args, label, when: 'offline' | 'online' | 'any',
busy, hint, vars }] }))`. A press calls `ctx.handle(op, args)`.

## Words

Sentence case; short; buttons are verbs; a status says what's true and what to do. Name devices
(`{name}`), never "the other computer" when there may be several.
