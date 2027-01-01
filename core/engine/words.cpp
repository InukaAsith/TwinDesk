// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "words.h"
#include "js.h"
#include "places.h"
#include <algorithm>
#include <map>
#include <mutex>
#include <string_view>
#include <vector>

namespace td {
namespace {

const char *const kLanguages[] = {"en", "zh-CN", "zh-TW", "ru", "tr", "pt-BR", "de", "es", "he", "pl", "pa", "it", "uk", "si", "id", "fr", "ar", "fa", "ko"};

bool word(char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_'; }

} // namespace

// Thousands of lines that stay as long as the app: one text, and where each line is in it, by key.
class Words::Catalog {
public:
  static std::shared_ptr<const Catalog> of(const std::string &folder, const std::string &language); // the one there is, while somebody has it
  std::string_view find(std::string_view key) const { // "": not there, or nothing in it
    const auto x = std::lower_bound(lines_.begin(), lines_.end(), key, [this](const Line &l, std::string_view k) { return this->key(l) < k; });
    return x != lines_.end() && this->key(*x) == key ? std::string_view(text_).substr(x->at + x->key, x->value) : std::string_view();
  }

private:
  struct Line { uint32_t at, key, value; };
  std::string_view key(const Line &l) const { return std::string_view(text_).substr(l.at, l.key); }
  Catalog(const std::string &file, bool english);
  std::string text_;
  std::vector<Line> lines_;
};

Words::Catalog::Catalog(const std::string &file, bool english) {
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
    if (Json::parse("{" + std::string(l) + "}", m)) for (const auto &[k, v] : m.map()) {
      lines_.push_back({uint32_t(text_.size()), uint32_t(k.size()), uint32_t(v.s().size())});
      text_ += k, text_ += v.s();
    }
  }
  std::stable_sort(lines_.begin(), lines_.end(), [this](const Line &a, const Line &b) { return key(a) < key(b); });
  size_t n = 0; // a key that's there twice: its last. In English one that's its own text needs no line.
  for (size_t k = 0; k < lines_.size(); k++) {
    const Line l = lines_[k];
    if (k + 1 < lines_.size() && key(l) == key(lines_[k + 1])) continue;
    if (!english || key(l) != std::string_view(text_).substr(l.at + l.key, l.value)) lines_[n++] = l;
  }
  lines_.resize(n);
  std::string kept;
  for (Line &l : lines_) {
    const size_t at = kept.size();
    kept.append(text_, l.at, l.key + l.value), l.at = uint32_t(at);
  }
  kept.shrink_to_fit(), lines_.shrink_to_fit();
  text_ = std::move(kept);
}

std::shared_ptr<const Words::Catalog> Words::Catalog::of(const std::string &folder, const std::string &language) {
  static std::mutex lock;
  static std::map<std::string, std::weak_ptr<const Catalog>> all;
  const std::string file = folder + "/" + language + ".js";
  const std::lock_guard<std::mutex> l(lock);
  auto &x = all[file];
  auto o = x.lock();
  if (!o) x = o = std::shared_ptr<const Catalog>(new Catalog(file, language == "en"));
  return o;
}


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
  english_ = Catalog::of(folder, "en");
  if (language_ != "en") own_ = Catalog::of(folder, language_);
}

std::string Words::operator()(const std::string &key, const Json &vars) const {
  std::string_view text = key;
  for (const auto *c : {&own_, &english_}) {
    const std::string_view x = *c ? (*c)->find(key) : std::string_view();
    if (!x.empty()) {
      text = x;
      break;
    }
  }
  std::string o; // in one go: what a name has in it stays as it is
  for (size_t k = 0; k < text.size(); k++) {
    size_t e = k + 1;
    if (text[k] == '{') while (e < text.size() && word(text[e])) e++;
    const std::string name(text[k] == '{' && e > k + 1 && e < text.size() && text[e] == '}' ? text.substr(k + 1, e - k - 1) : std::string_view());
    if (!name.empty() && vars.has(name)) o += js::str(vars[name]), k = e;
    else o += text[k];
  }
  return o;
}

} // namespace td
