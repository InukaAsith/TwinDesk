// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a copied text is, for the button beside it in Clipboard › Recent: shared/clipact.js. The page shows the button by its own
// copy of that; what opens comes from the text here. engine/test/small.js holds it against the JavaScript.
#pragma once
#include <string>

namespace td {
namespace clipact {

struct Act {
  std::string kind, url; // link, mail, call; "": none
};
Act of(const std::string &text);

} // namespace clipact
} // namespace td
