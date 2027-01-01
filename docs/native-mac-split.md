# The Mac app: three at once

From 1 January 2027, 10:40 UTC. The steps are those of `docs/native-mac-plan.md`, and its rules hold for all three. Where that plan says "work solo" or "push only to `native-mac`", this page is newer.

| | Branch | Steps | Its files |
|---|---|---|---|
| **1, main** | `native-mac` | the red tests of Windows and Linux (`native-stitch`), 4 (drags across the edge, its last run), 6 (Spaces), 9 (settings, sessions, screen, mouse and keys), 10 (package, CI, handoff), all merges | `appmacdrag.*`, `appmacspaces.*` (new), `macspaces.*`, `displayshots.*`, `screens.*`, `pcscreen.*`, `build-app-mac.sh`, all workflows |
| **2, files and helper** | `native-mac-files` | 5 (copy and paste of files, Flick into what's open), 7 (what the Mac's helper is asked), 9 (sound and calls, phones, system) | `filebox.*`, `fclip.*`, `appmacfiles*`, `appflick.*`, `remoteinput.*`, `front.*`, `appdeck*`, `decksys.*`, `apprezume.*`, `usbadb.*`, `notifs.*` |
| **3, window and the rest** | `native-mac-window` | 8 (relay, Phone apps, sub-requests, settings, the shell's missing operations, toolbar, pen), and step 9's tests with two Mac engines | `native/shell/mac/`, `native/screen/mac/`, `overlay.*`, `screenlook.*`, `appmacpage.*`, `appmacdock.*`, new `test/app-mac*.js` |

- Begin: `git fetch origin && git checkout -b <your branch> origin/native-mac`. Merge `origin/native-mac` into yours before each step you finish.
- **`app.cpp` is everybody's.** Few lines, under `#ifdef __APPLE__`, in the place your piece needs; the rest in `appmac*` files. Nothing moved or tidied.
- A file of somebody else's that you need changed: make the smallest change and name it in the commit.
- Look first whether a piece is there already (`git grep`): some of the plan's points have been done since it was written.
- A step is ready when it's built with `-Werror`, tested, green on GitHub's Mac on your branch, and pushed. Put `Ready: step N` at the front of that commit's message; main merges it into `native-mac`. Don't push to `native-mac` yourself.
- A push without `[skip ci]` starts *Native Mac* on your branch. Compile on Linux first: Mac minutes are few.
- Report: what works, which run shows it, what wasn't tried. Nobody has a real Mac.
