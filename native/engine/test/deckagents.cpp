// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// deckagents.cpp behind deck-agents.js's words: a question on stdin, an answer on stdout.
#include "../deckagents.h"
#include <iostream>
using namespace td;

int main() {
  int64_t now = 0;
  std::unique_ptr<agents::Logs> logs;
  std::vector<std::function<void(int, const std::string &)>> open;
  Json log;
  agents::Builds builds({[&] { return now; }, [&](const std::string &url, agents::Builds::Headers h, std::function<void(int, const std::string &)> done) {
    Json o = Json::List{};
    for (const auto &[k, v] : h) o.push(Json::List{k, v});
    log.push(Json::List{"get", url, o}), open.push_back(std::move(done));
  }});
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    const std::string &op = q.at(0).s();
    log = Json::List{};
    if (op == "now") now = int64_t(q.at(1).num());
    else if (op == "dirs") logs = std::make_unique<agents::Logs>(q.at(1).s(), q.at(2).s());
    else if (op == "read") log = logs->read(q.at(1).yes(), now);
    else if (op == "build") builds.ask(q.at(1).s(), q.at(2).s(), q.at(3).s(), [&, n = q.at(4)](const Json &v) { log.push(Json::List{"build", n, v}); });
    else if (op == "answer") {
      const auto f = std::exchange(open, {});
      for (const auto &d : f) d(q.at(1).i(), q.at(2).s());
    } else return 4;
    std::cout << log.text() << '\n';
  }
}
