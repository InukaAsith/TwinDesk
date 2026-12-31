// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apprzsolo.h"
namespace td {
AppRzSolo::AppRzSolo(AppPart a, Hooks h)
    : link(RzSolo::Hooks{[&loop = a.loop] { return loop.now(); },
                         [peers = a.peers] {
                           std::vector<std::string> c;
                           for (auto &p : peers()) c.push_back(p.deviceId);
                           return c;
                         },
                         h.session, [settings = a.settings] { return settings()["rezume"]["with"]; },
                         [a](Json v) {
                           auto s = a.settings()["rezume"];
                           s.set("with", v);
                           a.keep("rezume", s);
                           a.push();
                         },
                         a.to, h.welcome, h.closed}),
      receive_(h.receive) {}
bool AppRzSolo::message(const Json &m, const std::string &from) {
  if (m["t"].is("rz.partner")) {
    link.message(m, from);
    return true;
  }
  if (from.empty() || from != link.id()) return false;
  if (receive_(m)) return true;
  if (!m["t"].is("rz.policy")) return false;
  link.send(Json{{"t", "rz.policy"}, {"on", false}, {"web", false}, {"docs", false}, {"apps", false}, {"push", false}});
  return true;
}
}
