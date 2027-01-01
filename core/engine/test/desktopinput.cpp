// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// desktopinput.cpp's half of desktopinput.js.
#include "../desktopinput.h"
#include "world.h"
using namespace td;

int main() {
  std::unique_ptr<World> w;
  std::unique_ptr<InputMethods> im;
  std::unique_ptr<PointerAccel> accel;
  HelperCalls calls;
  Json env, files;
  const accel::Exec exec = [&](std::vector<std::string> c, int, std::function<void(std::optional<std::string>)> done) {
    Json l = Json::List{};
    for (const auto &x : c) l.push(x);
    w->ask("run", l, [done](const std::string &why, const Json &v) { done(why.empty() ? std::optional<std::string>(v.s()) : std::nullopt); });
  };
  return questions([&](const std::string &op, const Json &q) {
    if (op == "kde") return accel::kde(q.at(1).s());
    if (op == "sway") return accel::sway(q.at(1).s());
    if (op == "niri") return accel::niri(q.at(1).s());
    if (op == "language") return Json(InputMethods::language(q.at(1).s()));
    if (op == "new") {
      accel.reset(), im.reset(), w = std::make_unique<World>(), env = q.at(1), files = q.at(2);
      im = std::make_unique<InputMethods>(w->clock, exec);
      calls = im->wrap({[&](const std::string &cmd, Json args, std::function<void(bool, const Json &)> done) {
        w->ask("helper " + cmd, std::move(args), [done](const std::string &why, const Json &v) { done(why.empty(), why.empty() ? v : Json(why)); });
      }, [&](const std::string &cmd, Json args) { w->say({"send", cmd, std::move(args)}); }});
      accel = std::make_unique<PointerAccel>(w->clock, [&](const char *n) { return env[n].s(); }, exec, [&](const std::string &p) { return files.has(p) ? std::optional<std::string>(files[p].s()) : std::nullopt; }, [&](const Json &m) { w->say({"accel", m}); });
      w->say({"first", accel->get()});
    } else if (op == "answer") w->answer(q);
    else if (op == "tick") { for (const int64_t end = w->clock.t + q.at(1).i(); w->clock.step(end);) {} }
    else if (op == "files") files = q.at(1);
    else if (op == "send") calls.send(q.at(1).s(), q.at(2));
    else if (op == "request") calls.request(q.at(1).s(), q.at(2), [&, n = q.at(3)](bool ok, const Json &v) { w->say({"done", n, ok, v}); });
    return std::exchange(w->log, Json::List{});
  });
}
