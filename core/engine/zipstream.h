// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A folder as one ZIP file, piece by piece (shared/zipstream.js): stored, not compressed; names in UTF-8; ZIP64 where a file or the
// whole of it passes 4 GB. Links are left out. A file that changes or goes meanwhile ends it with an error: the download fails.
#pragma once
#include <cstdint>
#include <fstream>
#include <string>
#include <vector>

namespace td::zip {

struct Entry {
  std::string rel, abs;
  uint64_t size = 0;
  int64_t mtime = 0; // ms
  bool folder = false;
};
std::vector<Entry> list(const std::string &dir); // throws "too many files", or why it can't be read
uint64_t size(const std::vector<Entry> &list, const std::string &root); // of the whole ZIP, before it's written

class Writer {
public:
  Writer(std::vector<Entry> list, const std::string &root); // root: the folder's name inside it; "": what's in it, at the top
  bool next(std::string &out); // the next piece, a MB at most; false: that was all. Throws when a file isn't as it was

private:
  void add(std::string s) { offset_ += s.size(), piece_ = std::move(s); }
  const std::vector<Entry> list_;
  const std::string prefix_;
  std::string piece_;
  std::ifstream file_;
  std::vector<uint64_t> at_; // where each begins
  std::vector<uint32_t> crc_;
  size_t now_ = 0, central_ = 0;
  uint64_t offset_ = 0, got_ = 0, directory_ = 0;
  bool open_ = false, ended_ = false;
};

} // namespace td::zip
