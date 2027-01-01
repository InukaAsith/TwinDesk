// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../picture.h"
#include <cassert>
#include <cstdio>
int main() {
  std::vector<uint8_t> b;
  td::putHead(b, td::H264, true, 3840, 2160);
  const uint8_t nal[] = {0, 0, 0, 1, 0x67, 1, 0, 0, 1, 0x68, 2, 0, 0, 0, 1, 0x65, 9, 0, 0, 3, 1, 7};
  b.insert(b.end(), nal, nal + sizeof nal);
  td::Picture p;
  assert(td::read(b.data(), b.size(), p) && p.key && p.w == 3840 && p.h == 2160 && p.codec == td::H264);
  auto n = td::nals(p.data, p.len);
  assert(n.size() == 3 && n[0].len == 2 && n[1].len == 2 && n[2].len == 7);
  assert(td::nalType(td::H264, n[0]) == 7 && td::isParameter(td::H264, 7) && !td::isParameter(td::H264, 5));
  // Whatever comes in, it stays inside the buffer.
  uint32_t x = 1;
  for (int i = 0; i < 20000; i++) {
    std::vector<uint8_t> r(i % 60);
    for (auto &c : r) x = x * 69069 + 1, c = (x >> 24) & 3;
    size_t sum = 0;
    for (auto &k : td::nals(r.data(), r.size())) { assert(k.len && k.data >= r.data() && k.data + k.len <= r.data() + r.size()); sum += k.len; }
    assert(sum <= r.size());
    td::read(r.data(), r.size(), p);
  }
  puts("picture ok");
}
