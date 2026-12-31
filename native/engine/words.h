// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The app's words in the person's language: shared/i18n.js over today's own catalogs (shared/lang/*.js, one word a line). English is
// the key. engine/test/tray.js holds it against today's.
#pragma once
#include "json.h"
#include <memory>
#include <string>
#include <unordered_map>

namespace td {

class Words {
public:
  explicit Words(const std::string &folder = {}, const std::string &language = {}); // shared/lang; one there's no catalog of: English
  std::string operator()(const std::string &key, const Json &vars = Json()) const; // {name}: from vars
  const std::string &language() const { return language_; }

  static bool known(const std::string &language);
  static std::string pick(const std::string &chosen, const std::string &system); // General › Language, else the system's, else English

private:
  using Catalog = std::unordered_map<std::string, std::string>;
  std::shared_ptr<const Catalog> own_, english_;
  std::string language_ = "en";
};

} // namespace td
