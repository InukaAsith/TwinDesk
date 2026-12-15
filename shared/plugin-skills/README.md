# TwinDesk plugin skills for Claude

Two skills that teach Claude how TwinDesk plugins are made and checked, so the plugins it writes follow the same
rules as the ones that come with TwinDesk:

- **twindesk-plugin**: make or change a plugin (manifest, code, page, other devices, tools, tests), with a
  working starter in `twindesk-plugin/templates/`.
- **twindesk-plugin-review**: check a plugin against the standards before installing, sharing or merging it.

Also here: **TwinDesk-plugin-guide.pdf**, the same instructions for people.

## Install them

Give this folder (or the zip it came in) to Claude Code and say:

> Install the TwinDesk plugin skills from this folder.

Claude copies each skill folder (`twindesk-plugin`, `twindesk-plugin-review`) into your skills folder:

- for every project: `~/.claude/skills/` (Windows: `%USERPROFILE%\.claude\skills\`)
- for one project only: `<project>/.claude/skills/`

By hand: unzip, then copy the two folders there. Start a new Claude Code session; the skills load when you ask
for a TwinDesk plugin ("make a TwinDesk plugin that …", "review my TwinDesk plugin").

## Use them

- "Make a TwinDesk plugin that shows each device's battery and warns below 20 %."
- "Review the TwinDesk plugin in ./my-plugin."
- Then install the plugin in TwinDesk: Plugins › Add plugins › Install a plugin.
