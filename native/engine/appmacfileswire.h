// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "appmacfiles.h"
#include "filebox.h"
#include "deckhost.h"
namespace td::mac {
void wireDrops(FileBox::Hooks &, std::weak_ptr<bool>, host::Tools &, std::function<Disk &()>, DropTarget::Hooks);
// Finder, the helper, the disk and the clipboard, for FrontApp. ask and press go to the helper, put to the board.
FrontApp::Hooks wireFront(std::weak_ptr<bool>, host::Tools &, Loop &, std::function<Disk &()>, FrontApp::Hooks);
}
