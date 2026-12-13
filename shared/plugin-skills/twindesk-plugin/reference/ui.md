# Window scripts: look and accessibility (bundled plugins)

A data page (cards) gets all of this from the app. A window script has to do it itself.

## Use the window's parts

`UI.row(label, hint, controls)` names a lone switch, list, field or segmented control with the row's label, and a
row with `{ onClick }` and no controls of its own becomes a button (Tab, Enter, Space). `UI.switch(fn, {label})`,
`UI.select(options, fn)`, `UI.segmented(options, fn)` (arrow keys, one Tab stop), `UI.button(label, fn, 'small
primary')`, `UI.card(title, rows)`, `UI.note(kind, text)`. Prefer them to hand-made elements.

## Checklist

- **Names.** An icon-only button has `aria-label` and `title`. A control outside a `UI.row` gets an `aria-label`. An
  image has `alt` (or `aria-hidden="true"` when it's decoration next to its own text). An avatar initial next to a
  name is `aria-hidden`.
- **Keyboard.** Anything clickable is a `<button>` (or `role="button"`, `tabindex="0"`, Enter and Space). Never a
  control inside another control (a pin inside a tile's button): put them side by side. Lists of choices are a
  `radiogroup` of radios or a `group` of toggle buttons (`aria-pressed`). Dialogs move focus in, keep Tab inside,
  close on Esc, and give focus back.
- **Status read out.** A changing status that matters (a call's state, a transfer, an error, a new message) goes in
  a `role="status"` (polite) region, once per change, not on every tick or streamed chunk. Errors may be
  `role="alert"`. A progress bar is `role="progressbar"` with `aria-valuenow`.
- **Focus kept.** A list redrawn every few seconds keeps keyboard focus on the same item (by its id) or moves it
  somewhere sensible; don't redraw while someone is typing in it.
- **Colour isn't the message.** Bold for unread, red for failed: say it in words too (a hidden "Unread").
- **Motion.** Every animation and transition has a `@media (prefers-reduced-motion: reduce)` way out.
- **Visible focus.** A focus ring (`:focus-visible`) on everything focusable, including things only shown on hover
  (show them on `:focus-within` too).

## Several devices

- Name the device a card is about (the one picked in the device bar, `s.peers.find(p => p.selected)`), not "the
  phone" or "the other computer".
- Don't draw "X is off / not connected" for the picked device: the app's line under the title says it, with the
  fix. Explain only why one of your own controls is greyed out.
- A phone's page acts on the phone that's picked; check it matches the connected one before acting.
