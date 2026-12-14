# Example: the Agent makes a plugin

TwinDesk's Agent (docs/agent-plugin.md) wrote **Shared notepad**, a notepad shared by every computer of the
mesh, from a few sentences, then rebuilt and improved it twice, and put each version on the other computers
itself. Nothing in it was written by hand. Its files are in `docs/examples/shared-notepad/`, as the Agent
left them (version 2.1.0); its own test runs with `node docs/examples/shared-notepad/test.js`.

This happened on a mesh of four computers (Windows, Windows, macOS, Linux) on 2026-12-13, with the Agent on
the first Windows computer, Claude as its agent, and **Make plugins** on. The numbers come from its
transcript.

![Shared notepad, the plugin the Agent made, on its page inside TwinDesk (dark)](images/plugins/agent-notepad-dark.png)

![The same page in the light theme](images/plugins/agent-notepad-light.png)

## The four requests

| Request (as typed) | What the Agent did | Time, steps, cost |
|---|---|---|
| "Create a simple notepad that is shared between the nodes, multiple tabes should be able to create, export as TXT and copy is a must, autosave so closing that window doesnt lose the text. Button with confirmation to delete from mesh the tab/file, also for Clear button." | 1.0.0: read the skills (13 files), wrote it, its test failed twice and it fixed both (one a real bug: Delete on a note that wasn't the open one skipped its confirmation), loaded it, switched it off and on, asked each computer for `plugin.install` and shared it with the one that had answered | 892 s, 40 tool calls, about $2.92 |
| "share Shared notepad again" | shared it with every computer: by then each had said yes | 8 s, 2 tool calls |
| "rebuild Shared notepad as a page inside TwinDesk, update it as a new version and share with all the mesh" | 2.0.0: moved from a local web server and a browser tab to its own HTML page inside TwinDesk (`page.html`), dropped the network and its port setting, kept the notes and the messages between computers, looked at its page with Computer use, shared it | 175 s, 37 tool calls, about $1.27 |
| "Pimp the Shared notepad UI/X, create a new version, and share with the meshes node" | 2.1.0: a list of notes with previews, search across every note, find in a note, undo for Delete and Clear, word counts, view choices kept per computer, shortcuts; new tests for the new ops; shared it | 498 s, 31 tool calls, about $2.60 |

1.0.0 opened its editor in the browser from a local server: a plugin's page was cards only then. That's why
plugins can now have their own HTML page in TwinDesk (`page.html`, a sandboxed frame with no network), and
why the skills say never to use a server or a browser tab for a page. 2.0.0's first look, in a dark window, was
light text on white: the frame's colour scheme wasn't the window's (fixed in TwinDesk, not in the plugin).

## The last run, step by step

![The Agent's chat after the fourth request](images/plugins/agent-chat-run.png)

1. **Read before writing**: its plugins and their files, the skills (`agent_skills`: `SKILL.md`, then
   `reference/page.md`, `manifest.md`, `testing.md`, `ctx.md`), all six files of the plugin, then the review
   checklist (`twindesk-plugin-review/SKILL.md`) and which computers have it (`agent_plugin_devices`).
2. **Wrote** `main.js`, `page.html`, `style.css`, `app.js` and `test.js` (`agent_plugin_write`), each whole.
3. **Fixed what it noticed**: the "off on …" line counted phones, which don't run plugins; then it raised the
   version to 2.1.0.
4. **Checked and tested**: `agent_plugin_check` (manifest, id, every file parsed, `page.html` there) and
   `agent_plugin_test` (its `test.js`, with TwinDesk's own Node): passed.
5. **Loaded it** (`agent_plugin_load`), and **switched it off and on** once to see that nothing was left
   running.
6. **Didn't take over the window**: it wanted to look at the page, but the person's TwinDesk window showed the
   Agent's chat, so it said so and asked the person to look instead of switching the page under them.
7. **Shared it** (`agent_plugin_share`): installed on the three other computers, each running 2.1.0.
8. **Said what it did and what it didn't**: what's new, that the notes and the way computers sync were kept,
   what the plugin may use, and that it hadn't seen the new look itself.

## What it uses

`peer` (the same plugin on the other computers: `index`, `get` and `put` messages, the newest edit wins, a
deleted note stays deleted), `open` (the exports folder) and, when it's there, `clipboard` (Copy). No network:
its page reaches the plugin only through `TwinDesk.call` and `TwinDesk.onState`, and keeps no data of its own
(notes and view choices are in the plugin's data folder). Its own test checks that the page has no `fetch`,
storage, dialogs or HTML strings.

## The conversations

Every conversation is kept (`plugin-data/agent/conversations/`), and **Continue** goes on from where the Agent
left off:

![The Agent's Conversations tab with the four requests](images/plugins/agent-conversations.png)

The screenshots are drawn offscreen from this branch's code with the run's real transcript (the steps without
the file contents in them) and made-up notes.
