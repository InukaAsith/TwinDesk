// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "words.h"
#include "js.h"
#include "places.h"
#include <algorithm>

namespace td {
namespace {

const char *const kLanguages[] = {"en", "zh-CN", "zh-TW", "ru", "tr", "pt-BR", "de", "es", "he", "pl", "pa", "it", "uk", "si", "id", "fr", "ar", "fa", "ko"};

std::shared_ptr<const std::unordered_map<std::string, std::string>> catalog(const std::string &file) {
  auto o = std::make_shared<std::unordered_map<std::string, std::string>>();
  const std::string all = places::read(file);
  for (size_t at = 0; at < all.size();) {
    size_t end = all.find('\n', at);
    if (end == std::string::npos) end = all.size();
    std::string_view l(all.data() + at, end - at);
    at = end + 1;
    while (!l.empty() && (l[0] == ' ' || l[0] == '\t')) l.remove_prefix(1);
    while (!l.empty() && (l.back() == ' ' || l.back() == '\r')) l.remove_suffix(1);
    if (l.empty() || l[0] != '"') continue;
    if (l.back() == ',') l.remove_suffix(1);
    Json m;
    if (Json::parse("{" + std::string(l) + "}", m)) for (const auto &[k, v] : m.map()) (*o)[k] = v.s();
  }
  return o;
}

bool word(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_'; }

} // namespace

bool Words::known(const std::string &l) { return std::find(std::begin(kLanguages), std::end(kLanguages), l) != std::end(kLanguages); }

std::string Words::pick(const std::string &chosen, const std::string &system) {
  if (known(chosen)) return chosen;
  std::string s;
  for (const char c : system) s += c == '_' ? '-' : c >= 'A' && c <= 'Z' ? char(c + 32) : c;
  const size_t dash = s.find('-');
  const std::string first = s.substr(0, dash), rest = dash == std::string::npos ? "" : s.substr(dash + 1), second = rest.substr(0, rest.find('-'));
  if (first == "zh") return second == "hant" || second == "tw" || second == "hk" || second == "mo" ? "zh-TW" : "zh-CN";
  if (first == "pt") return "pt-BR";
  if (first == "iw") return "he";
  if (first == "in") return "id";
  if (first == "pa") { // its catalog is Gurmukhi: not another script, nor Pakistan's
    if (dash == std::string::npos || second == "guru") return "pa";
    const bool plain = !second.empty() && std::all_of(second.begin(), second.end(), [](char c) { return word(c) && c != '_'; });
    const bool script = second.size() == 4 && std::all_of(second.begin(), second.end(), [](char c) { return c >= 'a' && c <= 'z'; });
    return plain && !script && second != "pk" ? "pa" : "en";
  }
  for (const char *l : {"ru", "tr", "de", "es", "he", "pl", "it", "uk", "si", "id", "fr", "ar", "fa", "ko"}) if (first == l) return l;
  return "en";
}

Words::Words(const std::string &folder, const std::string &language) : language_(known(language) ? language : "en") {
  if (folder.empty()) return;
  english_ = catalog(folder + "/en.js");
  if (language_ != "en") own_ = catalog(folder + "/" + language_ + ".js");
}

std::string Words::operator()(const std::string &key, const Json &vars) const {
  const std::string *text = &key;
  for (const auto *c : {&own_, &english_}) {
    if (!*c) continue;
    const auto x = (*c)->find(key);
    if (x != (*c)->end() && !x->second.empty()) {
      text = &x->second;
      break;
    }
  }
  std::string o; // in one go: what a name has in it stays as it is
  for (size_t k = 0; k < text->size(); k++) {
    size_t e = k + 1;
    if ((*text)[k] == '{') while (e < text->size() && word((*text)[e])) e++;
    const std::string name = (*text)[k] == '{' && e > k + 1 && e < text->size() && (*text)[e] == '}' ? text->substr(k + 1, e - k - 1) : "";
    if (!name.empty() && vars.has(name)) o += js::str(vars[name]), k = e;
    else o += (*text)[k];
  }
  return o;
}

} // namespace td
