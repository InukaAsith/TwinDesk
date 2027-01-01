// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/pairsync.cpp for pairsync.js: one op a line in, all that came of it in a line out.
#include "../pairsync.h"
#include "../js.h"
#include <iostream>
#include <memory>

using namespace td;

int main() {
  std::string line;
  Json settings;
  Json::List log;
  std::unique_ptr<PairSync> one;
  std::unique_ptr<PairSyncMesh> many;
  std::unique_ptr<Consent> consent;
  std::string os, selected;
  bool connected = false, mac = false, push = false;
  Json devices;
  int64_t time = 1700000000000;
  const auto say = [&](Json::List l) { log.push_back(std::move(l)); };
  const auto pushed = [&] { // a state push checks
    if (!push) return;
    if (one) one->check();
    if (many) many->check();
  };
  const auto put = [&](const PairPath &p, const Json &v) {
    Json *to = &settings;
    for (const auto &k : p) to = &to->ref(k);
    *to = v;
  };
  while (std::getline(std::cin, line)) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    const std::string &op = m["op"].s(), &id = m["id"].s();
    Json back;
    if (op == "start") {
      one.reset(), many.reset(), consent.reset(), time = 1700000000000;
      settings = m["settings"], mac = m["mac"].yes(), push = m["push"].yes(), connected = false, os.clear(), selected = m["shown"].s(), devices = m["devices"];
      std::vector<std::string> only;
      for (const Json &x : m["only"].list()) only.push_back(x.s());
      const PairFeatures features = pairFeatures(mac, only);
      const auto save = [&] { say({"save"}); };
      if (!m["many"].yes()) {
        PairSync::Options o;
        o.mac = mac, o.features = features, o.settings = [&]() -> Json & { return settings; }, o.save = save;
        o.send = [&](const Json &x) { say({"send", x}); };
        o.connected = [&] { return connected; }, o.os = [&] { return os; };
        o.set = [&](const std::string &s, const Json &x) {
          say({"set", s, x});
          for (const auto &[k, v] : x.map()) put({s, k}, v);
          pushed();
        };
        o.apply = [&](const std::string &f, const std::string &d, const Json &v) {
          say({"apply", f, d, v});
          if (f == "rezume") put({"rezume", d == "out" ? "send" : "receive"}, v);
          pushed();
        };
        one = std::make_unique<PairSync>(o);
      } else {
        const PairValues values = pairValues(mac);
        const auto send = [&](const std::string &to, const Json &x) { say({"send", to, x}); };
        PairSyncMesh::Options o;
        o.features = features, o.values = values, o.settings = [&]() -> Json & { return settings; }, o.save = save, o.send = send;
        o.setFeature = [&, features](const std::string &f, const std::string &d, bool on) {
          say({"feature", f, d, on});
          for (const auto &x : features) if (x.name == f) put(x.dir(d), on);
          pushed();
        };
        o.setValue = [&, values](const std::string &k, const Json &v) {
          say({"value", k, v});
          for (const auto &x : values) if (x.name == k) put(x.path, v);
          pushed();
        };
        o.role = [&](const std::string &x) { return devices[x]["role"].s(); };
        o.os = [&](const std::string &x) { return devices[x]["os"].s(); };
        o.now = [&] { return time; };
        o.onPair = [&](const std::string &x) { consent->changed(x); };
        o.onAsk = [&](const std::string &x, const std::string &f) { say({"ask", x, f}), pushed(); };
        consent = std::make_unique<Consent>(Consent::Options{features, o.settings, [&] { return selected; }, send, save});
        consent->onChange.push_back([&](const std::string &x) { say({"change", x}); });
        many = std::make_unique<PairSyncMesh>(o, selected);
      }
    } else if (op == "welcome") {
      if (one) connected = true, os = m["os"].s(), one->welcome(id, m["host"].yes());
      else many->welcome(id);
    } else if (op == "closed") connected = m["still"].yes(), one->closed();
    else if (op == "message") one ? one->message(m["m"]) : many->heard(m["m"], id);
    else if (op == "put") put([&] { PairPath p; for (const Json &x : m["path"].list()) p.push_back(x.s()); return p; }(), m["v"]);
    else if (op == "check") one ? one->check() : many->check();
    else if (op == "show") selected = id, many->show(id);
    else if (op == "answer") back = many->answer(id, m["feature"].s(), m["yes"].yes());
    else if (op == "asks") back = many->asks();
    else if (op == "pairOf") back = many->pairOf(id);
    else if (op == "get") back = consent->get(id, m["feature"].s(), m["dir"].s());
    else if (op == "any") {
      std::vector<std::string> l;
      for (const Json &x : m["ids"].list()) l.push_back(x.s());
      back = consent->any(l, m["feature"].s(), m["dir"].s());
    } else if (op == "set") back = consent->set(id, m["feature"].s(), m["dir"].s(), m["on"].yes());
    time += 1000;
    std::cout << Json(Json::List{back, log, settings}).text() << "\n";
    log.clear();
  }
}
