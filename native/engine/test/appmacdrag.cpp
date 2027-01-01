// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../appmacdrag.h"
#include "world.h"
#include <filesystem>
#include <fstream>

using namespace td;
namespace fs = std::filesystem;
int main() {
  return questions([](const std::string &root, const Json &q) {
    World w;
    mac::DragIn::Hooks h;
    h.home = root, h.base = root + "/tmp";
    bool driven = false;
    h.edge = [&] { return q.at(1).yes(); };
    h.accepts = [&] { return q.at(2).yes(); };
    h.driven = [&] { return driven; };
    h.send = [&](const Json &m) { w.say({"send", m}); };
    h.helper = [&](const char *name, const Json &m) { w.say({name, m}); };
    h.begin = [&](const Json &m, auto done) { w.say({"dragStart", m}); done(true); };
    h.changed = [] {};
    h.started = [&] { w.say({"started"}); };
    h.abort = [&](const auto &id) { w.say({"abort", id}); };
    h.remember = [&](const auto &name, const auto &path, double size, const auto &error) {
      w.say({"remember", name, path, size, error});
    };
    h.disk = [](auto job) { job()(); };
    h.replay = [&](const Json &m) { w.say({"replay", m}); };
    mac::DragIn drag(w.clock, std::move(h));
    for (const auto &step : q.at(3).list()) {
      const auto &op = step.at(0).s();
      const auto &m = step.at(1);
      if (op == "start") drag.start(m);
      else if (op == "home") drag.expectHome();
      else if (op == "drive") driven = true, drag.driven();
      else if (op == "hold") w.say({"hold", drag.hold(m)});
      else if (op == "tick") w.clock.forward(m.i());
      else if (op == "cancel") drag.cancel();
      else if (op == "gone") drag.gone();
      else if (op == "arrive") drag.arrived(m, step.at(2).yes());
      else if (op == "offer") {
        const auto p = drag.path(m);
        w.say({"offer", !p.empty()});
        if (!p.empty()) {
          fs::create_directories(fs::path(p).parent_path());
          std::ofstream(p) << "test";
        }
      } else drag.event(op, m);
      w.say({"state", drag.id(), drag.arming()});
    }
    return w.log;
  });
}
