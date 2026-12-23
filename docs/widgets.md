# Home screen widgets (Android)

Five widgets, in the phone's widget picker under TwinDesk. Each can be placed more than once, resized, and
set up on its own screen as it's placed (Android 12 and later: again from the home screen's Edit).

| Widget | Shows | A tap |
|---|---|---|
| PC performance | Processor, memory, temperature, network, disk and a laptop's battery, as far as the computer knows them, and when they were read | reads them, once; the name opens TwinDesk |
| Now playing | Title, artist and cover (where the computer sends one) of the computer's player | previous, play or pause, next |
| Send to computer | Send files, Send clipboard, Take photo (any of them) | Android's picker or camera, then to the computer |
| Quick actions | Any of Lock, Sleep, Wake, Ring, Mute, volume, Play, Touchpad, Its screen, Deck, Send clipboard, Send files, Take photo, Do not disturb, and the Deck's tiles | does it |
| Unlock | Locked, unlocked, or why it isn't available | the fingerprint prompt |

Settings: the computer (when several are paired; otherwise whichever is connected), Solid or Glass, and
what the widget holds. Glass is see-through with a thin edge: Android gives widgets no way to blur the wallpaper.

## Files

- `WidgetModel.kt`: what a widget says, from plain values, without Android (`WidgetModelTest.kt`).
- `Widgets.kt`: which are placed, when they are drawn, the taps, Wake.
- `WidgetDraw.kt`: the drawing (RemoteViews; no Glance, no new dependency). `WidgetConfig.kt`: the settings.
- `shared/perf.js`, `shared/devctl.js` (`_perfAsked`): the computer's side.

## What they cost

They are a nice extra: they may not cost battery, memory or speed.

- No widget placed: nothing. `Core.changed` looks at one flag in memory; no lookup, receiver or message.
- Placed: no timer, poll, alarm, service, wakelock, registered receiver or `updatePeriodMillis`, and no
  message by itself. When something in TwinDesk changed anyway, what each widget shows is worked out again and
  only one that differs is sent to the home screen.
- A widget never holds a session, wakes a quiet link or connects by itself. Only a tap does something.
- Now playing shows what the notification shade's media player gets already (Media › Show in the
  notification shade, on by default). With that off it says so; it never asks for the player itself. So no
  progress, and not this phone's own player: both would need messages or listeners of their own.
- PC performance reads on a tap: one `perf.ask`, one `perf`, not twice within 2 seconds. No graphs: they
  would need a reading every few seconds.

## Never an old thing as if it were now

- Without a session every widget says so, and a tap connects. A widget set to one computer never acts on
  another: it offers to switch, and each tap carries the computer it was drawn for.
- The numbers always stand with the day and time they were read, and go when the session does.
- If Android ends TwinDesk's process, the widgets keep their last picture until TwinDesk runs again
  (its service comes back by itself, also after a restart or an update). A tap is always checked
  against the session as it is then. After Exit they say TwinDesk is closed.

## The performance numbers on the wire

Not part of the Deck: they work with its module off, on either side.

| Message | |
|---|---|
| `dev.state {perf: 1}` (computer to phone) | It can say how busy it is. Without it (an older TwinDesk) the phone never asks, and the widget says to update the computer |
| `perf.ask {}` (phone to computer) | Once now, please |
| `perf {cpu, ram?, memTotal, temp?, disk?: {used, total}, net?: {down, up}, battery?, charging?}` | The one answer. Fractions 0–1, °C, bytes, bytes a second; what isn't known is left out |

`shared/perf.js` is loaded with the first ask, has no timer between asks and never starts a process: two looks at
the processor's counters 0.6 seconds apart, and the rest once.

| | Windows | Mac | Linux |
|---|---|---|---|
| Processor, disk | yes | yes | yes |
| Memory | yes | the helper | yes |
| Temperature | no | Apple silicon | yes |
| Network | no | no | yes |
| Battery | when read in the last 5 minutes for something else | the same | yes |

Left out for their cost: the graphics card (Windows' counters took 400 to 580 ms of processor time and 5 MB
for the first reading; the Mac and NVIDIA need a process each) and the network on Windows and the Mac.

## Unlock

The widget holds nothing and decides nothing. Its tap opens `WidgetUnlockActivity` (not exported), which
sends `unlock.want` and shows `Unlock.prompt` for the computer's request, exactly as Overview does. The
answer is signed with a Keystore key that Android releases only for a fingerprint, per use
([full-kvm.md](full-kvm.md)), so there is no way to unlock without the prompt. Leaving the prompt declines.

## Taps and other apps

What a tap does goes to `WidgetReceiver`, `WidgetActivity` or `WidgetUnlockActivity`, none exported, through
explicit `FLAG_IMMUTABLE` PendingIntents. The five providers are exported because Android asks that of
widgets; anyone's broadcast to them only redraws. The settings screen is exported because home screens open
it: it accepts only the id of one of TwinDesk's widgets and changes nothing without Save.
