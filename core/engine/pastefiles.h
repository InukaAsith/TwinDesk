// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What copied and pasted files (fclip.h) ask of the disk: shared/pastefiles.js, and webhub.js freeName. Each runs on a Disk
// thread (disk.h) and answers on the loop, so no slow disk holds anything up.
#pragma once
#include "disk.h"
#include "fclip.h"

namespace td::pastefiles {

void there(Disk &d, const FileClip::Paths &l, std::function<void(FileClip::Paths)> fn); // the ones that exist
void plan(Disk &d, const FileClip::Paths &l, std::function<void(FileClip::Plan)> fn);
void folder(Disk &d, std::function<void(std::string)> fn); // a new one for a paste into an app; earlier ones go after a day
void copyInto(Disk &d, const FileClip::Paths &l, const std::string &dir, std::function<void()> fn); // under free names
std::string words(const Json &popup); // {key, vars}, in English

} // namespace td::pastefiles
