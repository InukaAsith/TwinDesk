// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer as a phone's hands-free (callaudio.h), in TwinDesk without Node.js: the same for a phone with our app and an iPhone without.
#pragma once
#include "apppart.h"
#include "callaudio.h"

namespace td {

// iphone: connected only while a call can be heard and spoken here. picks: {mic, out}, names; may be missing. no: Windows said no, kept
// until TwinDesk starts again, one for both.
std::unique_ptr<AncsCalls::Audio> appCallAudio(const AppPart &p, PhoneHub::AudioHooks h, bool iphone, std::function<Json()> picks, std::string &no);

} // namespace td
