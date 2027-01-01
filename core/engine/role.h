// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Role swap (shared/protocol.js swapRole): a computer that hosts the session passes every message it sends AND every
// message it receives through this, so its features keep speaking as the one that connected.
#pragma once
#include "json.h"

namespace td {

struct RoleSwap { // one for each session and direction: newRoleSwapState()
  bool audio = false;
  std::string name;
  int width = 0, height = 0;

  // The messages to use instead (0–2).
  std::vector<Json> operator()(const Json &m) {
    if (m["t"].kind() != Json::String) return {m};
    if (m["win"] || m["kind"].is("window")) return {m}; // app-window streams keep their rtc2 names
    const std::string &t = m["t"].s();
    if (t == "stream.info") { // folded into the rtc2.offer's kind
      audio = bool(m["audio"]), width = whole(m["width"]), height = whole(m["height"]);
      return {};
    }
    if (t.compare(0, 6, "audio.") == 0 && (m["dir"].is("m2w") || m["dir"].is("w2m"))) return {with(m, "dir", m["dir"].is("m2w") ? "w2m" : "m2w")};
    static const std::pair<const char *, const char *> names[] = {{"rtc.offer", "rtc2.offer"}, {"rtc.answer", "rtc2.answer"}, {"rtc.ice", "rtc2.ice"}, {"stream.stop", "rtc2.stop"}};
    std::string to;
    for (const auto &[a, b] : names) if (t == a) to = b; else if (t == b) to = a;
    if (to.empty()) return {m};
    if (t == "rtc.offer") return {with(with(m, "t", to), "kind", audio ? "screen+audio" : "screen")};
    if (t == "rtc2.offer") {
      Json rest{};
      for (const auto &x : m.map()) if (x.first != "kind") rest.set(x.first, x.second);
      rest.set("t", to);
      return {Json{{"t", "stream.info"}, {"name", name}, {"width", whole(m["width"])}, {"height", whole(m["height"])}, {"audio", m["kind"].is("screen+audio")}}, rest};
    }
    return {with(m, "t", to)};
  }

private:
  static int whole(const Json &v) { // v | 0, for what a size can be
    const double d = std::trunc(v.num());
    return std::isfinite(d) && std::fabs(d) < 2147483648.0 ? int(d) : 0;
  }
  static Json with(Json m, const char *k, Json v) { return m.set(k, std::move(v)), m; }
};

} // namespace td
