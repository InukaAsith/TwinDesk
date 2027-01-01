// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// presets.cpp a line at a time for presets.js: ["what", …] in, all that came of it out.
#include "../presets.h"
#include <iostream>
#include <memory>
using namespace td;

int main() {
  Json log = Json::List{}, settings;
  std::unique_ptr<PresetInput> in;
  std::string line;
  while (std::getline(std::cin, line)) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    const Json &a = q.at(1), &b = q.at(2);
    const auto is = [&](const char *w) { return q.at(0).is(w); };
    if (is("new")) in = std::make_unique<PresetInput>(a.is("mac") ? PresetInput::Mac : a.is("win") ? PresetInput::Win : PresetInput::Linux, [&](const Json &m) { log.push(Json::List{"send", m}); }, [&] { log.push(Json::List{"refresh"}); });
    if (is("clean")) log.push(presets::clean(a)), log.push(modmap::clean(b)), log.push(modmap::clean(b, true));
    if (is("settings")) settings = Json{{"presets", presets::clean(a)}, {"modMap", modmap::clean(b, true)}};
    if (is("key")) {
      const auto k = in->key(a.yes(), b.s(), settings, q.at(3).yes(), q.at(4).yes());
      log.push(k ? Json{{"output", k->output}, {"mapped", k->mapped}, {"managed", k->managed}} : Json());
    }
    if (is("interrupt")) in->interrupt();
    if (is("reset")) in->reset(a.yes());
    if (is("record")) {
      if (!a.yes()) in->record(nullptr);
      else in->record([&log, n = b](const std::string &key, const std::vector<std::string> &physical) {
        Json l = Json::List{};
        for (const std::string &x : physical) l.push(x);
        log.push(Json::List{"recorded", n, key, l});
      });
    }
    std::cout << std::exchange(log, Json::List{}).text() << '\n';
  }
}
