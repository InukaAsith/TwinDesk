// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin's page may have (shared/plugin-windows.js): files of its own folder, and what its plugin streams to it
// (engine/plugstream.h). window.cpp refuses every other request before it's made.
#pragma once
#include "shell.h"

namespace td {
namespace plugin {

bool inside(const std::string &url, const std::string &root); // root: a file: address that ends in /
// One of its pages as it's shown, "": not one of its files. In it, a policy that keeps it from the network where a
// request isn't asked about (a WebSocket), and with a policy of its own, where its td-stream: really is.
std::string page(const std::string &url, const std::string &stream);

struct Got {
  int status = 0; // 0: nothing there
  std::string headers, body;
};
Got fetch(const std::string &url, const std::string &range); // waits: on a thread of its own

} // namespace plugin
} // namespace td
