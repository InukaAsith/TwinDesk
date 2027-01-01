// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Settings › General › Modules: which pages are off, {off, was, gone?}: what the main process does of shared/modules.js. Off and on
// apply after a restart. engine/test/small.js holds it against the JavaScript.
#pragma once
#include "json.h"

namespace td {
namespace modules {

Json clean(const Json &v); // settings.modules, checked
Json set(const Json &v, const std::string &id, bool on, bool wasOn, bool gone); // gone: uninstalled in the Plugins window
Json restored(const Json &v, const std::string &id); // its page is switched on again
Json view(const Json &v, const Json &atStart); // the state's

} // namespace modules
} // namespace td
