// TwinDesk — Copyright (C) 2026 pengusto, inukaasith. GPL-3.0, see LICENSE.
// Cursor portals (shared/cursor-portals.js): a stretch of a display's edge that leads to one of another display. Rules and
// displays are as settings and messages have them, the displays checked already. What only the window's page does (export, import) stays in JavaScript.
#pragma once
#include "layout.h"

namespace td {
namespace portals {

Json endpoint(const Json &v);                         // checked, or null
Json normalize(const Json &rules, bool local = false); // the list checked, or null: one bad rule refuses it all
bool overlaps(const Json &a, const Json &b);
Json resolve(const Json &mine, const Json &theirs, const Json &rules);   // displays found again by their names
Json named(const Json &mine, const Json &theirs, const Json &rules);     // before saving
Json withNames(const Json &mine, const Json &theirs, const Json &rules); // null: nothing new to save
std::optional<double> mapOffset(const Json &rule, double offset);
std::optional<double> desktopOffset(const Json &displays, const Json &end, double offset);
std::optional<std::pair<double, double>> entryPoint(const Json &displays, const Json &target, double offset);
bool exposed(const Json &displays, const Json &end);
bool usableSource(const Json &displays, const Json &rule);
bool usableTarget(const Json &displays, const Json &target);
bool usableLocal(const Json &displays, const Json &rule);
Json helperEnd(const Json &displays, const Json &end); // with its display's middle, or null
Json helperRules(const Json &displays, const Json &rules);
std::string helperList(const Json &rules); // for the Linux and Windows helpers
Json landing(const Json &theirs, const Json &to); // kvm.take's place, or null

} // namespace portals
} // namespace td
