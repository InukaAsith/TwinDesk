// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One question at a time for the system, without anything of the script engine: each may run on any thread.
#pragma once
#include "json.h"
#include <string>
#include <vector>

namespace td::plug {

struct In {
  std::string s; // text or bytes
  double n = 0;
  bool there = false;
  int64_t i() const { return int64_t(n); }
};
struct Out {
  enum { None, Value, Bytes, Error } kind = None;
  Json v;
  std::string b; // Bytes; Error: its message
  std::string code, call, path, dest; // Error
};
Out ask(const std::string &what, std::vector<In> a); // plugfiles.cpp has the list
std::string zip(std::string_view b); // deflate's bytes

} // namespace td::plug
