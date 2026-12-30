// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// store.js: JSON files in the settings folder, written atomically (temp file + rename).
#pragma once
#include "json.h"
#include <filesystem>
#include <fstream>
#include <iterator>

namespace td {

class Store {
public:
  explicit Store(std::filesystem::path dir) : dir_(std::move(dir)) {}
  std::filesystem::path file(const std::string &name) const { return dir_ / name; }

  Json read(const std::string &name, Json other) const {
    std::ifstream f(file(name), std::ios::binary);
    const std::string s((std::istreambuf_iterator<char>(f)), {});
    Json v;
    return f && Json::parse(s, v) ? v : other;
  }
  bool write(const std::string &name, const Json &v) const {
    std::error_code e;
    std::filesystem::create_directories(dir_, e);
    const auto to = file(name);
    auto tmp = to;
    tmp += ".tmp";
    {
      std::ofstream f(tmp, std::ios::binary | std::ios::trunc);
      f << v.text(2);
      f.flush();
      if (!f) return false;
    }
    std::filesystem::rename(tmp, to, e);
    return !e;
  }
  bool remove(const std::string &name) const { // false: it's still there
    std::error_code e;
    std::filesystem::remove(file(name), e);
    return !e;
  }
  // A file of ours, not a link to somewhere else.
  bool plain(const std::string &name) const {
    std::error_code e;
    return std::filesystem::is_regular_file(std::filesystem::symlink_status(file(name), e));
  }

private:
  const std::filesystem::path dir_;
};

} // namespace td
