// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "enginesview.h"
#include "lane.h"

namespace td::engines {

Json view(const Session &s, const Json &net, const std::string &lan, const Json &files, const std::string &engine, const Json &screen) {
  const bool ble = s.ble || s.address.rfind("ble:", 0) == 0;
  const Json input = s.lane
    ? Json{{"proto", "tdv2"}, {"native", true}, {"up", *s.lane != Lane::kDown}, {"rttMs", *s.lane >= 0 ? Json(*s.lane) : Json()}, {"why", ""}}
    : Json{{"proto", "tdv1"}, {"native", false}, {"up", false}, {"rttMs", Json()}, {"why", s.tcp ? "setting" : ble ? "bluetooth" : "peer"}};
  const std::string &codec = screen["codec"].s(), &encoder = screen["encoder"].s();
  return Json{{"link", Json{{"kind", ble ? "ble" : net["onGroup"].yes() ? net["kind"].is("hotspot") ? "hotspot" : "direct" : "ip"},
      {"address", ble ? "" : s.address.rfind("::ffff:", 0) == 0 ? s.address.substr(7) : s.address}, {"lan", lan}}},
    {"input", input}, {"files", files}, {"engine", engine}, {"engineWhy", ""}, {"screen", codec.empty() && encoder.empty() ? Json() : Json{{"codec", codec}, {"encoder", encoder}}}};
}

} // namespace td::engines
