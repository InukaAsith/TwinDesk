# TwinDesk for HarmonyOS

A native app (ArkTS) for phones and tablets with HarmonyOS 5 (API 12) or later, which can't run
Android apps. It connects to TwinDesk on a Mac, PC or Linux computer on the same network.

**Preview:** it compiles, and its protocol code is tested against the real computer apps
(`shared/test/harmony-core.js`), but it hasn't been run on a HarmonyOS device yet. Reports are
welcome in [#526](https://github.com/InukaAsith/TwinDesk/issues/526).

## What it does

- Finds computers on the network, pairs with the six-digit code, reconnects by itself.
- Files both ways. Received files are kept in the app; Save puts them where you pick.
- Clipboard text both ways. Sending is HarmonyOS's own Paste button: an app may read the clipboard
  only on that tap.
- The computer's notifications, screen (mirror or extend) and sound.
- Remote: touchpad and keyboard, gamepad, voice typing, presentation.

Not in it: anything that goes through Android's wireless debugging, calls and texts, the phone's own
screen and notifications on the computer, Bluetooth, and phone to phone.

## Build

With **DevEco Studio** (5.0 or later): open this folder, sign in under File › Project Structure ›
Signing Configs › Automatically generate signature, and press Run.

Without it, with the public OpenHarmony SDK (what CI does, `.github/workflows/build-harmony.yml`):

```sh
echo '@ohos:registry=https://repo.harmonyos.com/npm/' > .npmrc    # in a folder of its own
npm install @ohos/hvigor@6.0.6 @ohos/hvigor-ohos-plugin@6.0.6
export NODE_PATH=$PWD/node_modules
export OHOS_BASE_SDK_HOME=/path/to/sdk     # holds 20/ets, 20/js, 20/toolchains, 20/native
cd /path/to/TwinDesk/harmonyos
node $NODE_PATH/@ohos/hvigor/bin/hvigor.js --mode module -p product=openharmony -p module=entry@default assembleHap --no-daemon
```

The result is `entry/build/openharmony/outputs/default/entry-default-unsigned.hap`.

## Install

HarmonyOS installs only signed apps. The `.hap` must be signed with a certificate and profile from
your own Huawei developer account that lists your device, then installed with `hdc install`. DevEco
Studio does all of it with Run. Keep signing files out of the repository (`.gitignore` has them).

## Where things are

| Folder | |
|---|---|
| `entry/src/main/ets/core` | The protocol: TLS WebSocket, pairing, files, discovery. Plain TypeScript with no HarmonyOS imports, so Node runs it in the test |
| `entry/src/main/ets/platform` | HarmonyOS's side: sockets, settings, files, clipboard, notifications, the background task |
| `entry/src/main/ets/pages` | The screens |
| `entry/src/main/resources/rawfile/i18n-harmony.json` | Texts only this app has. The rest, and the Remote, screen and sound pages, are copied from `../android` at build time |
