// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ownsound.cpp for ownsound.js.
#include "../ownsound.h"
#include "world.h"

using namespace td;

int main() {
  std::unique_ptr<World> w;
  std::unique_ptr<OwnSound> o;
  Json audio, playing;
  return questions([&](const std::string &op, const Json &q) {
    if (op == "new") {
      o.reset(), w = std::make_unique<World>(), audio = q.at(1), playing = Json();
      OwnSound::Hooks h;
      h.cfg = [&] { return audio; };
      h.save = [&](const Json &p) { for (const auto &[k, v] : p.map()) audio.set(k, v); };
      h.change = [] {};
      h.acquire = [&](std::function<void(bool, const std::string &)> fn) { w->ask("acquire", Json(), [fn](const std::string &ok, const Json &) { fn(ok == "1", "S"); }); };
      h.release = [&] { w->say({"release"}); };
      h.play = [&](const Json &l, const std::string &) { playing = l; };
      o = std::make_unique<OwnSound>(h, "It can’t");
      o->apply();
    } else if (op == "call") o->call(q.at(1));
    else if (op == "apply") o->apply();
    else if (op == "answer") w->answer(Json(Json::List{"answer", q.at(1), q.at(2).yes() ? "1" : "0", Json()}));
    return Json{{"log", std::exchange(w->log, Json(Json::List{}))}, {"v", o->view()}, {"playing", playing}, {"audio", Json(Json::List{audio["ownMode"], audio["ownOuts"]})}};
  });
}
