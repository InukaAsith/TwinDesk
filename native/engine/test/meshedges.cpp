// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/meshedges.cpp for meshedges.js: one op a line in, all that came of it in a line out.
#include "../meshedges.h"
#include <iostream>
#include <memory>

using namespace td;

namespace {
struct Still final : Clock {
  int64_t time = 0;
  int64_t now() override { return time; }
  int after(int, std::function<void()>) override { return 1; }
  void cancel(int) override {}
};
} // namespace

int main() {
  Still clock;
  Json env, log = Json::List{};
  std::unique_ptr<MeshEdges> e;
  const auto ids = [&](const char *what, const char *or_ = nullptr) {
    std::vector<std::string> l;
    for (const Json &d : env["devices"].list()) if (d[what].yes() || (or_ && d[or_].yes())) l.push_back(d["id"].s());
    return l;
  };
  const auto device = [&](const std::string &id) -> Json { for (const Json &d : env["devices"].list()) if (d["id"].is(id)) return d; return {}; };
  std::string line;
  while (std::getline(std::cin, line)) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    if (m["env"]) env = m["env"];
    clock.time = int64_t(m["now"].num());
    const std::string &op = m["op"].s();
    Json back;
    if (op == "new") {
      MeshEdges::Options o;
      o.self = "me";
      for (const Json &f : m["features"].list()) o.features.push_back({f["key"].s(), f["out"].yes(), f["in"].yes()});
      o.peers = [&] {
        std::vector<clip::PoolPeer> l;
        for (const std::string &id : ids("up")) if (device(id)["mesh"].yes()) l.push_back({id, true, [&log, id](const Json &x) { return log.push(Json::List{"send", id, x}), true; }});
        return l;
      };
      o.known = [&] { return ids("up", "far"); }, o.connected = [&] { return ids("up"); };
      o.consent = [&](const std::string &id, const std::string &f, const std::string &dir) { return env["consent"][(id == env["selected"].s() ? "" : id) + "/" + f + "/" + dir].yes(); };
      o.set = [&](const std::string &id, const std::string &f, const std::string &dir, bool on) { log.push(Json::List{"set", id, f, dir, on}), env.ref("consent").set(id + "/" + f + "/" + dir, on); };
      o.selected = [&] { return env["selected"].s(); };
      o.name = [&](const std::string &id) { return id == "me" ? "Me" : device(id)["name"].s(); };
      o.os = [&](const std::string &id) { return id == "me" ? "linux" : device(id)["os"].s(); };
      o.send = [&](const std::string &id, const Json &x) { log.push(Json::List{"send", id, x}); };
      e = std::make_unique<MeshEdges>(clock, std::move(o));
    } else if (op == "message") e->message(m["m"], m["from"].s());
    else if (op == "welcome") e->welcome();
    else if (op == "tick") e->tick();
    else if (op == "set") back = e->setCell(m["from"].s(), m["to"].s(), m["key"].s(), m["on"].yes());
    std::cout << Json{{"log", std::exchange(log, Json::List{})}, {"back", back}, {"view", e->view()}}.text() << "\n";
  }
}
