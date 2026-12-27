# Flick

Files over the edge of a screen, seen on both screens at once. File Sharing › Flick.

## Ways to send

| From | How | Where it lands |
|---|---|---|
| A computer that shares its cursor with the other device | Drag a file over the edge, as before | Where it's dropped; on an Android phone, in its Downloads |
| A computer that doesn't (*Flick without a shared cursor*, off by default) | Drag a file away from the edge, throw it at the edge and let go there | Downloads |
| The phone app | Flick: hold a photo (on Android a recent file too), or choose several, and flick it off any side | Downloads, coming in on the opposite side |
| iPhone, from another app | Drag files into TwinDesk, then over any side | Downloads |

Pulling away counts from 80 pixels, and the throw has to reach the border within 1.5 seconds. Only the border itself counts: a drag
that comes near it, or lies along it, is any other drag and nothing is drawn.

## The animation

*Bend and glow* is TwinDesk's own; *None* draws nothing and the files go all the same. Each computer has its own choice. The Flick
plugin has nine more ([ctx.flick](plugins.md#flick)). It needs a screen that lets an app draw over it: not Linux on Wayland.

## What it costs

`shared/flick.js` only listens. The window (`shared/flick-window.js`) is made when a file is at the border and goes after the animation.
The helper looks at a file drag only while one is going on, and only for the sides that have a device. Pictures are at most 64 KB each,
three at most, and aren't sent over Bluetooth.

## The message

`flick {id, do, …}` is only a picture: the files go as they always did, and an app that doesn't know it ignores it. `side` is the
receiver's; `at` is 0 to 1 along it.

| `do` | With | Means |
|---|---|---|
| `hold` | `side at count files` | Files are held at that side |
| `at` | `at` | They moved along it |
| `go` | `side at count files drag?` | Let go: they come in. `drag`: still held, with the pointer |
| `pics` | `files` | Their small pictures, once made |
| `off` | | Taken back |

The receiver's own switches still decide about the files; one that takes none from that device draws nothing either.

## Tests

- `electron shared/test/flick-window.js`: the window, its frames and what it uses, on this computer's screen.
- `mac-helper/dev/flick-drag-test.py`: real file drags on a Mac.
