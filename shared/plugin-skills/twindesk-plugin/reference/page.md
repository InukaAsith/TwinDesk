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
- Don't add an "is off / not connected" note for the device picked at the top: the app's device line says it
  already, with the fix.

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
