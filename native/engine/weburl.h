// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A program's http:// address, taken apart as JavaScript's URL does it.
#pragma once
#include <string>
#include <string_view>

namespace td {

struct WebUrl {
  std::string host, path, search; // host: small letters, an IPv6 one without its [ ]
  int port = 80;
  static bool parse(std::string_view s, WebUrl &u); // s: its bytes are letters by themselves (latin1). False: not an http one
};

} // namespace td
