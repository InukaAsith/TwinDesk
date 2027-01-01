// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// btaudio.cpp for btaudio.js.
#include "../btaudio.h"
#include "world.h"

using namespace td;

int main() {
  std::unique_ptr<World> w;
  std::unique_ptr<BtPlug> plug;
  std::unique_ptr<BtAudio> b;
  Json cfg, phone;
  const auto android = [&] { return phone["os"].is("android"); };
  return questions([&](const std::string &op, const Json &q) {
    if (op == "new") {
      b.reset(), plug.reset(), w = std::make_unique<World>(), cfg = q.at(1), phone = Json();
      plug = std::make_unique<BtPlug>([&](const std::vector<std::string> &c, int ms, std::function<void(const std::string &, const std::string &)> fn) {
        Json l = Json::List{};
        for (const auto &a : c) l.push(a);
        w->ask("run", Json::List{l, ms}, [fn](const std::string &why, const Json &out) { fn(why, out.s()); });
      }, [&](const std::string &s) { b->said(s); });
      BtAudio::Hooks h;
      h.phone = [&] { return phone; };
      h.list = [&](BtAudio::Listed fn) { plug->list(fn); };
      h.open = [&](const std::string &id, BtAudio::Done fn) { plug->open(id, fn); };
      h.close = [&](BtAudio::Done fn) { plug->close(fn); };
      h.cfg = [&] { return cfg; };
      h.keep = [&](const std::string &id) { cfg.set("phoneBtDevice", id), w->say({"saved", id}); };
      h.change = [&] { w->say({"now", b->view()}); };
      b = std::make_unique<BtAudio>(w->clock, h);
    } else if (op == "phone") {
      const bool was = android();
      phone = q.at(1);
      if (android()) b->apply();
      else if (was && !phone) b->closed();
    } else if (op == "state") { if (!phone || android()) b->hubState(q.at(1)); }
    else if (op == "on") cfg.set("phoneBt", q.at(1)), b->apply();
    else if (op == "pick") b->pick(q.at(1).s());
    else if (op == "stop") b->stop();
    else if (op == "view") w->say({"view", b->view()});
    else if (op == "answer") w->answer(q);
    else if (op == "tick") w->clock.forward(q.at(1).i());
    return std::exchange(w->log, Json(Json::List{}));
  });
}
