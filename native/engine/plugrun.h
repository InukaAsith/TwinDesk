// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The program a plugin's script runs in: TwinDesk's own, started again for each plugin that has one, with a small script engine
// in it (quickjs/). Nothing else is started or fetched for it. A plugin that hangs or falls over takes nothing with it, and off
// means gone. It speaks with plughost.cpp a line at a time and ends when its stdin does.
#pragma once

namespace td::plug {

int runScript(); // main() of that program

} // namespace td::plug
