// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "nfc.h"
#include "jstext.h"
#include <algorithm>
#include <cstdlib>
#include <vector>
extern "C" {
#include "quickjs/libunicode.h"
}

namespace td {

std::string nfc(const std::string &s) {
  if (std::all_of(s.begin(), s.end(), [](char c) { return uint8_t(c) < 0x80; })) return s;
  std::vector<uint32_t> in;
  for (size_t k = 0; k < s.size();) in.push_back(js::letter(s, k));
  uint32_t *out = nullptr;
  const int n = unicode_normalize(&out, in.data(), int(in.size()), UNICODE_NFC, nullptr, [](void *, void *p, size_t size) -> void * {
    if (size) return realloc(p, size);
    free(p);
    return nullptr;
  });
  std::string o;
  for (int k = 0; k < n; k++) js::add(o, out[k]);
  free(out);
  return n < 0 ? s : o;
}

} // namespace td
