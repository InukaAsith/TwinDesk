# Flick

Files over the edge of a screen, seen on both screens at once. File Sharing › Flick.

## Ways to send

| From | How | Where it lands |
|---|---|---|
| A computer that shares its cursor with the other device | Drag a file over the edge, as before | Where it's dropped; on an Android phone, in its Downloads |
| A computer that doesn't (*Flick without a shared cursor*, off by default) | Drag a file away from the edge, throw it at the edge and let go there | Downloads |
| The phone app | Flick: pull a photo or a file sideways, or hold it, to take it, then over any side. Select to choose several: they go on the shelf, and Send sends them, or drag one to take them all. A tap opens | Downloads, coming in on the opposite side |
| TwinDesk Web | Flick: choose files, which go on the shelf, then Send | Downloads on the computer |
| A phone, to another phone | The same page, with the other phone connected ([phone to phone](android-peer.md)) | The other phone's folder for received files |
| iPhone, from another app | Drag files into TwinDesk, then over any side | Downloads |

Pulling away counts from 80 pixels, and the throw has to reach the border within 1.5 seconds. Only the border itself counts: a drag
that comes near it, or lies along it, is any other drag and nothing is drawn.

Held at the edge, the files are half on each screen, with a tall light along the edge and the screen soft beside it, and they go along
with the finger or the pointer. Pulled back, nothing is sent.

**Drop flicked files into what's open** (`files.flickOpen`, off): a flick lands in the folder in front on the receiving computer, or is
saved as ever and pasted into the app in front, through the clipboard (`shared/flick-land.js`). A flick's batch id starts with `flick-`.
While it goes, both sides show how far it is. An iPhone can't keep a notification moving, so there it's in Files, and a notification at the end.

## Settings on the phone

The gear on the phone's Flick page:

- **Allow flicking to this device** (`flick.here`, on). Off: nothing is drawn and files flicked here are refused. Files sent any other way still come.
- **Flick animations** (on). Off: the files go all the same.
- **Save files to** (Android, `files.saveTo`): the folder every received file goes to, Download/TwinDesk until changed.

On a computer, Flick and File Shelf are modules in General › Plugins & Modules. Off, Flick has no tab, draws nothing and refuses flicked
files; File Shelf has no tab, window or tray item.

## The animation

*Bend and glow* is TwinDesk's own; *None* draws nothing and the files go all the same. Each device has its own choice. The Flick
plugin has nine more ([ctx.flick](plugins.md#flick)), on the phones connected to that computer too.

A file dragged across, not flicked, has its own switch and choice: *Edge only* (light and the file at the edge itself, nothing when it's
dragged back), or the animation of a flick. A phone draws while its app may (Android: Accessibility or Display over other apps; iPhone:
while TwinDesk is open).

The light and the bend are one page on every device (`shared/flick-page.js`; the phones have a copy in `assets/web`). It bends a still of the
screen, which never leaves that page: on a computer the display's, on a phone TwinDesk's own window. A plugin's page never gets it.

No animation can stay: each has a time it must be over by, on the computers and the phones, whatever the other side says or doesn't.

It needs a screen that lets an app draw over it. On Wayland that's a compositor with layer-shell (Hyprland, KDE Plasma, niri,
sway; not GNOME) and the `gtk-layer-shell` package: `linux-helper/flick` draws there (`linux/flick-layer.js`). The screen bends too where
the compositor gives a still of it without asking (`wlr-screencopy`: Hyprland, niri, sway); on KDE Plasma it's the light and the files.
The still never leaves the helper and goes with the animation. It's on the screen in use, a plugin's scene plays as *Bend and glow*, and a drag
that comes in with the pointer lands as a flick does. Without them the files go all the same, with nothing drawn.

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

- `node shared/test/flick-land.js`: where flicked files land, and what's shown on the way.
- `electron shared/test/flick-window.js`: the window, its frames and what it uses, on this computer's screen.
- `node linux/test/flick-layer.js`: Wayland's helper, started, lost and replaced, and what it makes of bad messages.
- `mac-helper/dev/flick-drag-test.py`: real file drags on a Mac.
