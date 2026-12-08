# Plan: asking for what's needed, and a personal network

Two things that today make working across your own computers slow, most of all for an agent:

1. **Asking.** When a computer needs something switched on somewhere else, it can only fail. Examples:
   *Allow any command* on Ryzen9, Computer use's permission on the AMX, the Local API, a plugin. The
   tool says "it's off on that device", and someone has to walk over, find the setting and switch it on.
   Instead, the computer should **ask**: the person there sees who's asking, for what and why, and
   answers with one click.
2. **A personal network.** Every permission between computers is per device and often short.
   *Allow any command* turns itself off after an hour, for every device at once. Computer use is allowed
   for an hour unless changed. A restart or an update in the middle of work loses what was given. For the
   computers that are **yours**, a permission should stay until you take it back.

This plan does both, in four phases. Each phase can ship alone. The open decisions are at the end.

> **Decided, 2026-12-08, and built (phases 1 and 2).**
> - **Every ask lets the person choose how long:** For an hour, Always, or Don't allow, for every kind of
>   ask (commands included). It says where it's turned off again: Multi-device › Debug › Permissions.
> - **Nothing is allowed without a click.**
> - **No "mine" marking (phase 3):** the per-ask choice replaces it.
> - **No network key (phase 4).**
> - **The asks show in TwinDesk's own notification window.**
>
> How it works now is in [debug.md](debug.md) (Asking, and Permissions). The rest of this page is the plan
> as it was proposed.

## What there is today

| Gate | Where | How long | Who changes it |
|---|---|---|---|
| Let a device debug this one | `mesh.debug.allow` (multi.json), Debug tab | until switched off | only here |
| *Allow any command* (run, put, update) | `mesh.debug.anyCommandUntil`, one time for **all** allowed devices | at most 1 h (`ANY_MAX`, shared/debug-settings.js) | only here |
| A plugin's tools from another device | plugins.json `grants[plugin][device]`, `grantFor` | 1 h, or until switched off | only here |
| Local API | `app.localApi` | until switched off | only here |
| Enabled / on, per plugin | plugins.json `enabled`, `on` | until switched off | only here |
| Two-way features (terminal, audio, files…) | `settings.pairSync[id]` | until switched off | either side; terminal from the other side becomes an **ask** (`pairAsk`, shared/pairsync-mesh.js) |
| Mesh manager (power, unlock) | multi.json `mgr` grants/asks | until revoked | asked by the manager, answered here |

What we build on:
- **Identity is solid.** A device is its TLS certificate's fingerprint, pinned at pairing (numeric
  comparison). A different certificate at the same address stops the link (`identity_changed`).
- **Messages are honest about who sent them,** with one exception. On the hub bus, `from` is the
  authenticated session they came in on. Debug requests relayed through another device count only if the
  asker *and* the relay are allowed.
- **Two "ask, then answer here" flows already exist:** terminal and mesh managers. Both show the request
  only on their page, with no notification, so it's easy to miss.
- **No accounts and no server,** on purpose (plugins-proposal.md). This plan keeps it that way.
- `NotifPop` (shared/notifpop.js), TwinDesk's own notification window with buttons, runs on Windows,
  Linux and the Mac.

## Phase 1: permissions per device, and "until I switch it off"

Small, needed by both features, and useful on its own.

- **Allow any command per device.** Replace the one `anyCommandUntil` with
  `mesh.debug.anyCommand: {deviceId: untilMs | 0}`, where 0 means until switched off.
  - In the Debug tab, each allowed device gets its own choice: *Off · For an hour · Until I switch it off*.
  - *Until I switch it off* is offered only for devices marked **mine** (phase 3). Until then the
    switch stays at one hour.
  - Migration: an `anyCommandUntil` still in the future becomes that time for every device in `allow`.
- **Plugin grants keep working as now.** `grantFor` already has *until I switch it off*.
- **Keep across restarts and updates.** Grants and their end times are already saved in plugins.json
  and multi.json. Two checks:
  - nothing at start resets them;
  - a `device_update` keeps them. The new build reads the same files; to be tested on Windows, where
    Ryzen9 came back with commands off after today's updates.
- **One place to see and take back everything:** *Multi-device › Permissions*, a table of
  device × permission (debug, commands, each plugin, terminal, manager).
  - Each row shows **since when**, **until when** and **last used**, with **Revoke**.
  - **Revoke all** at the top, for that device or for everything.
  - It's built from the existing stores; nothing moves.
- Files: shared/debug-settings.js, shared/debug-start.js, shared/meshdebug.js (`anyCommand(from)`
  instead of one switch), shared/ui-debug.js, a new shared/ui-permissions.js, docs/debug.md, tests in
  shared/test/meshdebug.test.js.

## Phase 2: asking

### On the wire

Two new bus types; an older app ignores them.

```
perm.ask {req, from, to, hops, what, args, why, for}   for: 'once' | 'hour' | 'always' (a wish; the person decides)
perm.res {req, from, to, ok, until?, error?}
```

- `what` comes from a **closed list**. Nothing outside it can be asked for:

  | `what` | args | Allowing it does |
  |---|---|---|
  | `debug` | | adds the asker to `mesh.debug.allow` |
  | `commands` | | *Allow any command* for the asker (phase 1, per device) |
  | `plugin.grant` | `{plugin}` | grants the asker that plugin's remote tools |
  | `plugin.on` | `{plugin}` | enables and switches on a plugin installed here (never installs one) |
  | `localApi` | | turns on the Local API (for an agent running *on* that computer) |
  | `feature` | `{name}` | a two-way feature: the existing `pairAsk` path, now notified |

- **Relay:** asks travel like Debug requests, through at most 4 devices. The person always sees the
  path ("nitro, through Ryzen9").
  - A relayed ask can be answered, but what's granted applies to the asker's id. That id still has to
    prove itself on every later request, so a relay that lies about `from` gains nothing.
- **Limits:**
  - one pending ask per asker and `what`;
  - at most 5 a minute from a device;
  - pending asks expire after 10 minutes;
  - **Don't allow** can include *don't ask again for a day*.

### On the computer that's asked

- **A notification with buttons** (`NotifPop`): *"nitro asks to run commands here. Why: update
  TwinDesk to the build with the Agent fix. [Allow for an hour] [Until I switch it off] [Don't allow]"*.
  - The asker's `why` is shown as *their words*, cut to 200 characters, in quotes.
  - *Until I switch it off* appears only when the asker is marked **mine** (phase 3) and the permission
    allows it.
- **The window too:** a *Requests* card at the top of Multi-device, with a badge in the sidebar and the
  tray. A notification missed or closed is still there to answer.
- **Locked screen:** the notification can show, but answering needs the computer unlocked. An ask that
  comes in while it's locked waits in the list, so someone passing by a locked computer can't approve.
- **Every answer is logged** (`[perm] nitro asked commands: allowed for 1 h`) and shown in Permissions.
- Files: a new shared/perm-asks.js (model, limits, store in multi.json `asks`, applying an answer through
  the same functions the pages use), a new shared/ui-perm-asks.js (card, badge), notification glue in
  `<app>/notifs.js` ×6, meshdebug-style relay reuse, and tests in shared/test/perm-asks.js.

### On the computer that asks

- **Debug tab:** wherever it now says *"Allow any command is off on that device"*, a button **Ask**
  sends the ask. The row then shows *asked · allowed · not allowed*.
- **Plugins:** Computer use's "isn't allowed there" error offers **Ask**, and so does the Agent's chat
  when a tool fails that way.
- **MCP:** a new tool `device_request {device, what, args?, why, for?, wait?}`. It waits up to `wait`
  seconds (default 120) for the answer. Error messages that mean "off there" name it, e.g. *"Allow any
  command is off on Ryzen9: device_request what=commands to ask"*.
- **The Agent's CLAUDE.md** gets one rule: ask **once**, say exactly why in `why`, tell the person in
  the chat that it's waiting for them on that computer, and never ask again after a *Don't allow*.

## Phase 3: a personal network ("mine")

### The idea

You mark the devices that are **yours**. Between your devices:
- permissions can be **until I switch it off**, including commands;
- asks can be answered once, and the answer stays.

A device that's only **paired** (a colleague's PC, a TV) keeps today's short permissions.

### How a device becomes "mine"

- **Per device, on that device.** Marking is always done on the computer that gives the trust, never
  remotely: *Multi-device › Devices › {device} › This is one of my devices*.
  - Saved as `mesh.mine: {deviceId: {fp, since}}`, bound to its **certificate fingerprint**.
  - If the certificate changes (`identity_changed`), the mark is dropped at once, with every permission
    that came with it. Pairing again starts over as only paired.
- **Both ways in one flow.** When you mark Ryzen9 as yours on nitro, nitro sends Ryzen9 an ask
  (`what: 'mine'`): *"nitro marked this computer as one of its devices. Mark nitro as yours too?"*. One
  click there makes it mutual. With 4 computers that's at most one click on each.
- **Adding a new computer** (phase 4 makes this one step): pair it, mark it on one of your devices, and
  answer the ask on it. The other devices learn it through their own asks; nothing is trusted second-hand.

### What "mine" changes

| | Only paired | Mine |
|---|---|---|
| Debug (status, logs, diagnostics) | if allowed | allowed by default (can be turned off) |
| Commands, put, update | at most 1 h | 1 h, or until I switch it off |
| Plugin remote tools | 1 h, or until off | default *until I switch it off* |
| Asks | each one answered | answered once; can be set to *allow my devices' asks for: debug, plugin grants* without a click (never for commands) |
| Relayed requests | asker and relay allowed | asker and relay both **mine** |

### Safeguards that stay on, whatever is trusted

- The tray indicator shows when a device is using this computer. *"Ryzen9 ran a command here 2 min ago"*
  appears in the window, with **Revoke**.
- Computer use's emergency shortcut, and the refusal while you're using the computer, are unchanged.
- **Commands are logged in full**, as now. Permissions lists every grant with its last use.
- **Phones and TVs** can't be marked mine for commands: they don't run commands. They can for plugins
  later, when plugins run there.
- Nothing about "mine" ever travels as a claim. Each device keeps its own list, checked against the
  fingerprint of the session a request came in on.

Files: shared/mesh-trust.js (the list, fingerprint binding, dropping on identity change), its hooks in
shared/meshdebug.js, shared/plugin-host.js, shared/pairsync-mesh.js and shared/perm-asks.js, UI in
shared/ui-meshmgr.js or the Devices page, and docs/mesh.md, docs/debug.md, docs/plugins.md.

## Phase 4 (optional): a network key

Phase 3 needs one click on each new computer, and each computer keeps its own list. That's fine for a
handful of computers. A network key would replace it with **one approval for all**, still with no server
or account:

- The first device makes a **personal network key** (Ed25519). It's kept only on the devices you choose
  as **keyholders** (say nitro and Ryzen9).
- A keyholder **signs a membership** for a new device: its fingerprint, its name and a date. Every device
  of the network accepts a valid membership as "mine".
- **Revoking** signs a removal that spreads through the mesh. Devices keep the list of removals, so a
  lost laptop is out everywhere it's heard.
- **The trade-off:** a stolen keyholder can add devices everywhere. So keyholders should be few, the key
  is kept in the system's secure store (Keychain, DPAPI, libsecret), and adding still shows a
  notification on every device ("AMX added Laptop-2 to your devices").

It's worth doing only if you'll add computers often, or have more than about five.

## Order and size

| Phase | What | Size |
|---|---|---|
| 1 | per-device commands, until-off for mine-ready, Permissions page | ~1 day |
| 2 | ask/answer on the wire, notification + card, Debug and plugin **Ask**, MCP `device_request`, Agent rule | 2–3 days |
| 3 | mine: marking, mutual ask, fingerprint binding, what it changes | ~2 days |
| 4 | network key (optional) | 3–4 days |

Each phase gets its own tests (shared/test/, with the fake mesh the plugin tests use) and a live check on
the four computers. For example: nitro asks Ryzen9 for commands, the person allows *until I switch it
off*, then Ryzen9 restarts and nitro still can run a command.

## Decisions for you

1. **Commands between your devices:** may *Allow any command* be **until I switch it off** for devices
   marked mine? Or should it stay at most an hour, renewed with one click when asked?
2. **Answering asks without a click:** for your devices, may low-risk asks (debug, a plugin's tools) be
   allowed automatically? Commands always need a click in this plan.
3. **Phase 4:** a network key (one approval adds a computer everywhere), or one click per computer
   (phase 3) is enough?
4. **Where the asks appear:** TwinDesk's own notification window (the same on every system), or the
   system's notifications where they have buttons?
