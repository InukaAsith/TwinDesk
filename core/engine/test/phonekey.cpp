// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonekey.cpp behind phonekey.js's words.
#include "../phonekey.h"
#include "../js.h"
#include "../jstext.h"
#include "world.h"
using namespace td;

int main() {
  World w;
  Json facts, settings;
  std::unique_ptr<PhoneKey> k;
  return questions([&](const std::string &op, const Json &q) {
    w.log = Json::List{};
    if (op == "new") {
      k.reset();
      const World fresh;
      w.clock.t = fresh.clock.t, w.clock.l.clear(), w.calls = 0, w.asked.clear();
      facts = q.at(1), settings = q.at(2);
      UnlockClient::Signer s;
      s.kind = facts["kind"].s();
      s.can = [&](auto done) { w.ask("can", Json(), [done](const std::string &why, const Json &v) { done(why.empty() && v.yes()); }); };
      s.create = [&](const std::string &key, auto done) { w.ask("create", key, [done](const std::string &why, const Json &v) { done(why, v.s()); }); };
      s.wrap = [&](const std::string &key, const std::string &v, auto done) { w.ask("wrap", Json::List{key, v}, [done](const std::string &why, const Json &x) { done(why, x.s()); }); };
      s.sign = [&](const std::string &key, const std::string &data, const std::string &why, const std::string &wrapped, auto done) { w.ask("sign", Json::List{key, js::base64(data), why, wrapped}, done); };
      s.remove = [&](const std::string &key, std::function<void()> done) { w.ask("remove", key, [done](const std::string &, const Json &) { done(); }); };
      PhoneKey::Hooks h;
      h.phone = [&]() -> std::optional<PhoneKey::Phone> {
        const Json &p = facts["phone"];
        if (!p) return {};
        return PhoneKey::Phone{p["deviceId"].s(), p["name"].s(), p["address"].s(), p["transport"].is("ble"), p["os"].is("android")};
      };
      h.send = [&](const Json &m) { w.say({"send", m}); };
      h.settings = [&]() -> const Json & { return settings; };
      h.keep = [&](const Json &v) { settings.set("phoneKeys", v), w.say({"saved", v}); };
      h.push = [&] { w.say({"push"}); }, h.prompt = [&] { w.say({"prompt"}); }, h.self = "pc";
      k = std::make_unique<PhoneKey>(w.clock, s, h);
    } else if (op == "facts") facts = q.at(1), settings.set("phone", q.at(2));
    else if (op == "client") k->client();
    else if (op == "closed") k->closed();
    else if (op == "changed") k->changed();
    else if (op == "msg") k->message(q.at(1));
    else if (op == "open") k->open(q.at(1).yes(), [&](bool ok, const std::string &why) { w.say({"done", ok, why}); });
    else if (op == "answer") w.answer(q);
    else if (op == "tick") w.clock.forward(q.at(1).i());
    return Json::List{w.log, k->state(), k->ready()};
  });
}
