// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins: the checks on what one brings (its twindesk-plugin.json, its settings, the page it describes) and whether it fits
// this computer. shared/plugin-model.js, the same answers and words. engine/test/plugmodel.js holds it to that.
#pragma once
#include "js.h"
#include <vector>

namespace td::plug {

constexpr int kApi = 1; // engines.api
constexpr size_t kMaxMsg = 256 * 1024; // a plugin message's JSON

struct Cap { // what a plugin may ask for
  const char *id, *label;
  bool ask; // nothing of it before the person says yes
};
const std::vector<Cap> &caps();
const Cap *cap(const std::string &id);

// What JavaScript does with these.
std::string trim(const std::string &s);
std::string str(const Json &v, size_t max); // typeof v === 'string' ? v.trim().slice(0, max) : ''
double number(const Json &v); // Number(v); NaN too for what isn't there
bool isObj(const Json &v);
bool whole(const Json &v); // Number.isSafeInteger
bool isId(const std::string &s); // of a plugin
bool isOp(const std::string &s);
bool isVersion(const std::string &s);

int compare(const std::string &a, const std::string &b); // versions: -1, 0, 1
bool satisfies(const std::string &version, const std::string &range);
std::string from(const std::string &range); // the first TwinDesk it takes: ">=3.4.2 <4" is "3.4.2"
bool inside(const Json &path, const char *ending); // a file of the plugin's folder

struct Checked {
  Json m; // null: refused
  std::string why;
  explicit operator bool() const { return m.kind() == Json::Object; }
};
Checked manifest(const Json &raw);
std::string fit(const Json &m, const std::string &system, const std::string &version); // why it can't run here; "": it can
bool onlyThemes(const Json &m);
bool asksFor(const Json &m, const std::string &cap); // in needs or wants

Json value(const Json &setting, const Json &v); // v as that setting takes it
Json settings(const Json &m, const Json &saved);
Json changed(const Json &m, const Json &saved, const Json &partial); // with those in it

Json page(const Json &model); // cards
Json one(const Json &model); // one card
std::string about(const std::string &readme);

} // namespace td::plug
