// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "appmacfiles.h"
#include "filebox.h"
#include "deckhost.h"
namespace td::mac {
void wireDrops(FileBox::Hooks &, host::Tools &, std::function<Disk &()>, DropTarget::Hooks);
}
