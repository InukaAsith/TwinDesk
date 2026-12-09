Status (2026-12-08): **H1–H6 are built**, the tray indicator included, and **Phase 2 is on all three systems**:
`shared/plugins/computer-use` 0.3.0 sees, acts, and reads controls with Windows' UI Automation
(windows-helper/src/Uia.cs: uiaTree, uiaAt, uiaAct; capability `accessibility`). Tools: observe (with
`elements: true`, the controls of the window in front and where each one is in the picture),
inspect_region, resolve_point, get_displays, wait_for, click (a point, or an `element_id` checked to still
be there), move_mouse, drag, scroll, type_text, press_keys, list_windows, manage_window, launch_app,
release_inputs, find_elements, inspect_element, invoke (invoke, toggle, expand, collapse, select,
set_value, focus, scroll_into_view without the pointer), get_capabilities (with the language),
get_action_history. Pointer and windows on Windows and Linux (windows: X11). Controls on all three, the same
commands and shapes everywhere: Windows' UI Automation (windows-helper/src/Uia.cs), the Mac's accessibility
(mac-helper/Sources/macshare-helper/Ax.swift: AXPress, AXValue, AXFocused…), Linux's AT-SPI
(linux/atspi-agent.py, run with the system's python3 and PyGObject, through shared/plugin-atspi.js).

While another device uses a plugin here, an orange ring appears in the tray (the menu bar on the Mac):
who is using what, and Stop (shared/plugin-host.js electronIndicator). It goes 30 s after the last use.

Linux notes, from nitro (KDE Plasma on Wayland, Gentoo):
- Qt apps show their controls only when Qt was built with accessibility (Gentoo: `dev-qt/qtbase`
  USE=accessibility; nitro's isn't) and the session's accessibility switch is on (org.a11y.Status
  IsEnabled). The switch is the person's: Computer use's page has Turn on; an agent can't.
- GTK apps work: read, a button pressed, a field's text read and set. GTK 4's check box offers no action.
- Wayland gives no screen positions to toolkits: controls come without bounds; invoke still works.

On Ryzen9 (Spanish Windows), with elements: Notepad's 51 controls by name, “Agregar nueva pestaña”
(#AddButton) pressed through UI Automation, the new tab checked by its title, its text set through the
Document's value: no pointer, no coordinates. The same read showed “Negrita (Ctrl+N)”: Ctrl+N is bold in
Spanish Notepad, which is what the first attempt's Ctrl+N did.

Tried on the mesh (nitro's agent on Ryzen9, three monitors): a new Notepad tab, typed text, the window
moved across all three displays. What that taught, now in the code:
- The Windows helper's `type` takes 64 characters at most, and Windows 11 Notepad garbles characters
  sent in one burst: text goes one character at a time, 12 ms apart; line breaks as Enter.
- `type_text` / `press_keys` with `window_id` bring that window to the front and check it before any key.
- `click` (and move, drag, scroll) with `window_id` refuse a point another window covers; every click
  says which window it landed on.
- Nothing while mouse and keyboard sharing drives or is driven, or while someone uses the computer's own
  mouse or keyboard (system idle time under a second that wasn't ours).
- Keyboard shortcuts follow the system's language: Spanish Windows' Notepad makes a new document with
  Ctrl+U, not Ctrl+N (the Ctrl+N that "did nothing" reached it fine). get_capabilities says the language;
  an agent reads the menu, or clicks the control, when unsure.
Coordinates no longer have to come from the agent reading the picture on Windows: find_elements and
element_id. Still to do: AX on the Mac, AT-SPI on Linux, and Phase 3 (a grounding model, OCR) for apps
without UI Automation (games, remote desktops, canvas apps).

## Reading the picture: PaddleOCR, and a grounding model

For apps that show no controls (games, remote desktops, canvases) Computer use reads the picture:

- `read_text` (and `observe` with `text: true`): **PaddleOCR** wherever it's installed, on a CUDA GPU when
  PaddlePaddle's GPU build sees one; else the system's own OCR (Windows.Media.Ocr in the Windows helper,
  Vision in the Mac's). Linux has no OCR of its own: PaddleOCR or nothing. Each line keeps PaddleOCR's
  structure: `text`, `score`, `bounds` (its `rec_boxes`), `poly` (its `rec_polys`: the four corners, which
  follow slanted text) and words (`return_word_box`), all in desktop points; a click on one lands at the
  centre of its `poly`. The companion is `shared/ocr/paddleocr-agent.py`, run by `shared/plugin-ocr.js`
  with the Python that has PaddleOCR, models loaded once and kept.
- `detect_elements`: a grounding model at the `groundingUrl` setting (an OmniParser server), for icons.

Which OCR reads is each computer's person's choice (Computer use › Reading the picture), tried in order:

1. **Other computers' PaddleOCR** (`ocrMesh`: their GPUs | their GPUs or idle CPUs | no): the devices of the
   mesh that lend theirs, GPUs first, the larger first (by memory). The picture goes to the lender, is read
   there and the lines come back (questions with bytes: `ctx.peer.ask(…, bytes)`). If it fails, the next.
   A GPU here (when `ocrLocal` allows one) goes before every lender whose GPU is no larger, so the picture
   stays on this computer: Ryzen9 reads with its own RTX 5080 even while nitro lends its GTX 1050, and nitro
   still borrows Ryzen9's. Those lenders are tried after it if reading here fails.
2. **This computer's PaddleOCR** (`ocrLocal`: its GPU, else its CPU | only its GPU | its CPU | no).
3. **The system's OCR** (`ocrSystem`): Windows' or the Mac's; Linux has none.

A computer lends only if its person chose to (`ocrLend`: no | with its GPU | with its GPU, or its CPU when
nobody has used it for 5 minutes); it tells the others at once when that changes. `read_text` says which
engine and device read, and `read_by` the lender. So a computer without a GPU (the AMX) reads with
Ryzen9's RTX 5080 while it's connected, with nitro's GTX 1050 otherwise, and with Windows' OCR when neither
lends.

Measured: Ryzen9 (RTX 5080) PaddleOCR, a full 1920×1080 display in ~1 s, 106–154 lines; nitro (GTX 1050)
a 1080×700 strip in 3 s; the Mac (M5) Vision, a full Retina display in 0.9 s, 41 lines — after its very
first reading, which prepares Vision's model once (~20 s). The Mac's controls were tried too: TextEdit's
Open dialog's “Nuevo documento” pressed, the new document's text set through AXValue, then keys typed into it.

Installing PaddleOCR in its own virtual environment (where TwinDesk looks; `TWINDESK_PADDLEOCR_PYTHON`
names another Python). PaddlePaddle wheels are for Python 3.9–3.13; `paddlepaddle-gpu` from PaddlePaddle's
CUDA 12.6 index runs on GTX 10xx and newer with a CUDA 12/13 driver, and on the CPU without a GPU:

```sh
# Linux (nitro): ~/.local/share/TwinDesk/paddleocr
uv venv -p python3.12 ~/.local/share/TwinDesk/paddleocr
uv pip install -p ~/.local/share/TwinDesk/paddleocr/bin/python paddleocr "paddlepaddle-gpu==3.2.2" \
  --index-url https://pypi.org/simple --extra-index-url https://www.paddlepaddle.org.cn/packages/stable/cu126/
```

```bat
rem Windows (Ryzen9): %LOCALAPPDATA%\TwinDesk\paddleocr, with Python 3.12 installed (winget install Python.Python.3.12)
py -3.12 -m venv "%LOCALAPPDATA%\TwinDesk\paddleocr"
"%LOCALAPPDATA%\TwinDesk\paddleocr\Scripts\python.exe" -m pip install paddleocr "paddlepaddle-gpu==3.2.2" -i https://www.paddlepaddle.org.cn/packages/stable/cu126/ --extra-index-url https://pypi.org/simple
```

Without a GPU: `paddlepaddle==3.2.2` (CPU). Not 3.3: its oneDNN kernels fail on CPU
("ConvertPirAttribute2RuntimeAttribute not support"); the companion then turns oneDNN off, which works but
is slow. The first read downloads PaddleOCR's models (PP-OCRv5: the server detection model on a GPU, the
mobile one on the CPU; the recognition model of the computer's language).

Investigation (2026-12-07), before committing the plugin host ([plugins.md](plugins.md)). The goal
is a plugin that lets an LLM agent see and operate any computer of the mesh, following the "Computer Use
Agent — Tool Architecture" spec. The spec covers observation, grounding, execution and verification,
exposed as about 25 MCP tools. This page covers:

1. what TwinDesk already has for each part;
2. what the plugin host gives a plugin today, and what it lacks;
3. what has to be added to the host first;
4. how the plugin itself would be built, in phases.

**Short answer.** About 70% of the spec's Phase 1 already exists inside TwinDesk on all three
desktop systems:
- screenshots of every display, already sent across the mesh by Debug;
- absolute pointer moves, buttons, wheel and keys through the native helpers, the same path KVM uses;
- typing text;
- listing, raising, moving, resizing and closing windows, and launching and closing apps;
- the clipboard;
- an emergency shortcut that blocks injected input;
- an MCP server that already reaches every device.

None of it is reachable from a plugin yet. The plugin host is the right place for the computer-use
logic: routing to a device, consent, snapshots, coordinate mapping, verification and the action log.
But the host needs **seven additions** first (section 3). The biggest are four capabilities that give
first-party plugins the screen, input, windows and binary messages, plus MCP tools declared by plugins.
Accessibility trees and visual grounding (spec Phases 2–3) need new native code or an external model.

## 1. What TwinDesk already has, per tool

Columns: **Mac**, **Win** (Windows), **X11** (Linux on X11), **Wayland** (Linux on Wayland; nitro runs
KDE Wayland). ✓ = exists today, ~ = partly, — = not there.

| Spec tool (§15) | What exists | Where | Mac | Win | X11 | Wayland |
|---|---|---|---|---|---|---|
| `observe` (screenshot) | a PNG of each display | `shared/debuglocal.js` `shot()`: Electron's desktopCapturer; on Wayland spectacle / grim / gnome-screenshot | ✓ | ✓ | ✓ | ~ (external tool, whole screen, slower) |
| `observe` (window metadata) | app windows and pop-ups, with process, title and bounds | helper `windows` / `appWindows` (`windows-helper/src/AppWindows.cs`, `linux-helper/src/wins.c`, `mac-helper/.../Apps.swift` via AX) | ✓ | ✓ | ✓ | — (wins.c is X11 only) |
| `get_displays` | monitors, bounds, scale | Electron `screen`; helper `screens` | ✓ | ✓ | ✓ | ✓ |
| `inspect_region` | — | (crop and zoom of a shot: nativeImage, easy) | ~ | ~ | ~ | ~ |
| `click`, `move_mouse`, `drag`, `scroll` | absolute `moveTo`; `inject` with `k.md`/`k.mu` (buttons), `k.mm`, `k.wh` (wheel) | helpers: `Injector.MoveTo` (Win), `inject.c` XTest (X11), `wl.c` uinput absolute pointer (Wayland), `Inject.swift` | ✓ | ✓ | ✓ | ✓ |
| `press_keys` | `inject` `k.kd`/`k.ku` with DOM key codes | the same `inject`, as Deck's keyboard shortcuts do | ✓ | ✓ | ✓ | ✓ |
| `type_text` | `type`: text as it is, whatever the keyboard layout | `Program.cs` `type`; `keys.c` `keys_type` (needs an X display) | ✓ | ✓ | ✓ | ~ (no `type`: per-key codes from `keyLayout`, or a clipboard paste) |
| `clipboard` | read and write | the plugin capability `clipboard` (exists) | ✓ | ✓ | ✓ | ✓ |
| `list_windows`, `manage_window` | `windows`, `appFocus`, `winRaise`, `winMove`, `winSize`, `winClose`, `appPlace` | Apps / PC apps (`*/pcapps.js`, `*/apps.js`) | ✓ | ✓ | ✓ | — |
| `manage_application` | `appsList`, `appLaunch`, `appClose` | the same | ✓ | ✓ | ✓ | ~ |
| `release_inputs` | `releaseAll` | every helper | ✓ | ✓ | ✓ | ✓ |
| Emergency stop (§16) | the emergency shortcut: injected input is blocked until the session ends | `kvmConfig emergencyKeys`, `crossing.c` (`crossing_blocked()` gates `inject`), Mac `EmergencyShortcut.swift` | ✓ | ✓ | ✓ | ✓ |
| Human interference (§16) | the helper already sees physical input (KVM capture) | capture / `wl.c` evdev | ✓ | ✓ | ✓ | ✓ (input group) |
| Reaching any device | request/answer across the mesh, relayed up to 4 hops, big answers in 128 KB pieces, never over Bluetooth | `shared/meshdebug.js` | ✓ | ✓ | ✓ | ✓ |
| MCP | an MCP server on the agent's computer, reaching every device through the Local API | `tools/twindesk-mcp/server.js` (11 fixed tools) | ✓ | ✓ | ✓ | ✓ |
| Accessibility tree, `invoke`, `select` | only point uses: AX for windows and Spaces (Mac); UI Automation for a browser's address bar (Win, `Activity.cs`); nothing on Linux | — | ~ | ~ | — | — |
| OCR, element detection (OmniParser), Set-of-Mark | none | — | — | — | — | — |
| `wait_for` (change, stable, text, text_gone), `verify`, `compare_states` | wait_for: built (text through read_text's OCR, 0.7.0); the rest: none (would be built on shots and windows) | — | — | — | — | — |
| UAC prompts, lock screen, sign-in screen | only Full KVM's service reaches the secure desktop | `*/fullkvm/` | n/a | ~ | ~ | ~ |

Phones: Android's screen and input already reach the computer (scrcpy, adb, Phone screen), but no plugin
runs there. A phone would be operated through its computer, later.

## 2. What the plugin host gives a plugin today

| Need of a computer-use plugin | Plugin host today | Enough? |
|---|---|---|
| Expose tools to the agent | `ctx.handle(op)` answers `POST /v1/plugins/<id>/<op>` on the Local API | ~ : the MCP server doesn't know plugin ops (fixed tool list), and there's no input schema |
| Reach another computer | `ctx.peer.ask(device, op, data)`, any device with the plugin on | ~ : JSON only, **256 KB per message**, **60 s at most**: one 4K screenshot is several MB |
| Screen capture | — | no |
| Pointer and keyboard | — (the helper isn't given to plugins) | no |
| Windows and apps | — | no |
| Clipboard | `ctx.clipboard` | yes |
| Settings (grounding model URL, limits, allowed apps) | manifest `settings` | yes |
| A page: on or off, who may control, the action log, Stop | `ctx.page` cards, buttons, settings | yes (a live preview would need an image row) |
| A grounding or OCR service (OmniParser on the vLLM box) | Node's `fetch`, declared as `net` | yes (declared, not enforced) |
| Consent on the computer being controlled | the plugin being on there | ~ : nothing asks the person, shows that an agent is in control, or ties it to the KVM state |
| Action history, audit | `ctx.log`, `ctx.dataDir()` | yes |

So the logic of the spec (snapshots, element ids, locator fallback, coordinate mapping, waits,
verification, history) fits a plugin well, in plain JS. What it can't reach is the computer itself.

## 3. What the host needs first

Each addition below is general: a remote-help plugin, a macro recorder or a test runner would use it
too. They're first-party only (`kind: first-party`, bundled and signed). The proposal says no community
plugin gets keystrokes or the screen, and that stays true.

| # | Addition | What it is | Built from |
|---|---|---|---|
| H1 | capability `screen` | `ctx.screen.displays()` → `[{id, bounds, scale, primary}]`; `ctx.screen.capture({display \| window \| region, maxSide})` → `{png: Buffer, meta: {display, origin, physical size, captured size, scale, at}}`; `ctx.image.crop/resize/diff/annotate` on nativeImage bitmaps | `debuglocal.shot()`, Electron `screen`, `nativeImage` (bitmap rectangles and numbers for Set-of-Mark) |
| H2 | capability `input` | `ctx.input.move(x, y)` (desktop physical pixels), `button(which, down)`, `click(x, y, {button, count})`, `wheel(dx, dy)`, `keys(['ControlLeft', 'KeyS'])`, `type(text)`, `releaseAll()`. Refused while this computer is driving or driven (KVM) and after the emergency shortcut; every call logged | helper `moveTo`, `inject` (`k.*`), `type`, `releaseAll`; `kvm.js` mode; `crossing_blocked` |
| H3 | capability `windows` | `ctx.windows.list()`, `.front()`, `.focus(id)`, `.place(id, rect)`, `.close(id)`, `ctx.apps.list() / launch(name) / close(id)` | helper `windows`, `appFocus`, `winRaise`, `winSize`, `winMove`, `winClose`, `appsList`, `appLaunch`, `appClose` |
| H4 | binary messages | `ctx.peer.ask` may answer `{data, bin: Buffer}` up to 16 MB, sent in pieces under a high-water mark and never over Bluetooth; asks may take up to 130 s | copy `meshdebug.js`'s PIECE / HIGH_WATER / Quiet.hold logic into the host's envelope |
| H5 | MCP tools declared by plugins | manifest `tools: [{op, description, inputSchema}]`; `GET /v1/plugins` lists them; `tools/twindesk-mcp` adds each one as `<plugin>_<op>` with a `device` argument, and returns `bin` PNGs as MCP image content | `tools/twindesk-mcp/server.js`, `localapi.js` |
| H6 | consent and an indicator | on the controlled computer: "Let these devices control this computer" (as Debug's list), a banner or tray badge while an agent is in control, its Stop button, and the emergency shortcut also stops the plugin. A grant can expire like Allow any command (1 h) | `shared/consent.js`, Debug's allow list, the HUD |
| H7 | progress | `ctx.peer.ask` with progress messages, so `execute_sequence` and `wait_for` can report each step and be cancelled | a `p` (progress) field in the envelope |

Without H6, input control between computers must not ship. It's the line between a feature and a remote
access tool.

## 4. The plugin: `computer-use`

```
Claude Code / any MCP client
   │  MCP (stdio)
tools/twindesk-mcp ── generic: every plugin tool from GET /v1/plugins (H5)
   │  Local API (127.0.0.1, key)
TwinDesk on the agent's computer ── plugin `computer-use`: routes to {device}
   │  plugin messages, binary pieces (H4)
TwinDesk on the target computer ── plugin `computer-use`: snapshot store, resolver, verifier
   │  ctx.screen / ctx.input / ctx.windows (H1–H3), consent (H6)
native helper ── capture, inject, windows
   ↘ optional: grounding service (OmniParser / UI-TARS / OCR on the vLLM box), setting `groundingUrl`, via `net`
```

Manifest outline: `needs: ["peer", "localApi", "screen", "input", "windows", "page"]`, `wants: ["clipboard", "net", "notify"]`. Its settings are:
- `groundingUrl`
- `maxSide` (the long side of the image sent to the model, default 1568)
- `confirmTypes` (ask before typing into password fields, once Phase 2 can tell)
- `allowedApps`
- `idleStop` (minutes)

### Coordinates (spec §4, §16)

Every observation gets a `snapshot_id` and records the display's origin (which can be negative),
its physical size, its scale and the size of the image sent. The model may answer in:
- image pixels of that snapshot;
- normalized 0–1000;
- an element id from that snapshot.

The plugin maps any of them to desktop physical pixels: the helpers' `moveTo` space. Windows'
AppWindows and wins.c already report physical pixels. Before a click, the target is checked again:
- the snapshot is less than N seconds old;
- the window under the point is still the one it was;
- with Phase 2, the element under the point is still the one meant.

If any check fails, the click isn't made and the plugin answers `stale`.

### Phases, with what TwinDesk gives

| Phase | Tools | Needs |
|---|---|---|
| **1. Basic** | `observe` (shot + windows + displays + metadata), `inspect_region`, `click`, `move_mouse`, `drag`, `scroll`, `type_text`, `press_keys`, `clipboard`, `list_windows`, `manage_window`, `manage_application`, `get_displays`, `wait_for` (screen change / stable by diff), `compare_states`, `release_inputs`, `get_capabilities`, `get_action_history` | H1–H7. All on Mac, Windows and Linux X11. Wayland: no windows, `type` through key codes or paste, shots through an external tool |
| **2. Semantic** | `find_elements`, `inspect_element`, `resolve_locator`, `invoke`, `select`, element ids in `observe` | new helper commands per system: `axTree(window, depth)`, `axAt(x, y)`, `axInvoke(id, action)`, `axSetValue`. Mac: AXUIElement (TwinDesk already has the Accessibility permission). Windows: UI Automation (Activity.cs already loads it). Linux: AT-SPI over D-Bus, the only route on Wayland too |
| **3. Visual grounding** | Set-of-Mark annotated screenshots, OCR, `find_elements` by description or image | a grounding service at `groundingUrl` (OmniParser v2 or UI-TARS on the vLLM server), and boxes drawn with H1's `annotate`. On the computer: optional Windows.Media.Ocr (Win) and Vision (Mac) |
| **4. Autonomy** | `execute_sequence`, `verify`, retries, duplicate-action guard | H7; all plugin JS |
| **5. Hardening** | permissions per app, confirmation gates, benchmarks (ScreenSpot-Pro, OSWorld subsets) | H6 extended; a test harness that drives a fake helper (as `shared/test/plugins.js` fakes the mesh) |

### Safety, mapped to what exists (spec §16)

| Requirement | In TwinDesk |
|---|---|
| Emergency stop | the emergency shortcut, which already blocks `inject` in every helper; H6 makes it stop the plugin and release inputs |
| Human interference | the helper's physical input: a real mouse move or key while the agent acts pauses it, and the next call answers `interrupted` |
| Confirmation gates, permissions | H6 grant per asking device; `allowedApps`; Phase 2's control types (password fields) |
| Not while KVM is in use | H2 refuses while this computer drives or is driven |
| Audit | every action in TwinDesk.log (`[plugin computer-use]`) and the plugin's history file; screenshots never written to disk unless asked |
| Prompt injection | text read from screens (OCR, AX names) is returned as data, marked untrusted, never as instructions |
| Isolation | not provided: the agent works on the real desktop. A VM or a second desktop is the person's choice |

### Order of work

1. H4 (binary messages) and H5 (plugin MCP tools). These are useful alone: Ping could return a screenshot.
2. H1 (`screen`) and H6 (consent + indicator), then the plugin's `observe`, `inspect_region` and `get_displays`. These are read-only, so they're safe to try on the mesh.
3. H2 (`input`) and H3 (`windows`), then the rest of Phase 1, Mac/Windows/X11 first.
4. Phase 2 helper commands, one system at a time (Windows UIA first: it's the richest tree).
5. Phase 3 with the user's grounding model on the vLLM server.

### Open questions

- **Wayland windows.** wins.c can't list windows on Wayland. The options are a KWin script on KDE
  (nitro), the GNOME Shell introspect D-Bus on GNOME, or AT-SPI's frames. Which desktops matter beyond
  nitro's KDE?
- **Where the agent loop runs.** In Claude Code (the MCP client decides, the plugin only acts), or
  inside the plugin with its own model calls? The spec and this design assume the first. The second
  would need `net` plus an API key in the settings.
- **Mac permissions.** Screen Recording and Accessibility already belong to TwinDesk.app. A plugin
  inherits them, which is one more reason to keep H1–H3 first-party.
