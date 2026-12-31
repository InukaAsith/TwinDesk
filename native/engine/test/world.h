// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pretend.js's other half: what was asked and said, and the answers.
#pragma once
#include "../json.h"
#include "../loop.h"
#include "time.h"
#include <iostream>
#include <map>

namespace td {

struct World {
  using Done = std::function<void(const std::string &, const Json &)>;
  Json log = Json::List{};
  Time clock;
  int calls = 0;
  std::map<int, Done> asked;
  void say(Json::List l) { log.push(std::move(l)); }
  void ask(const std::string &what, Json args, Done d) { say({"ask", ++calls, what, std::move(args)}), asked[calls] = std::move(d); }
  void answer(const Json &q) {
    const auto f = asked.find(q.at(1).i());
    if (f == asked.end()) return say({"never asked", q.at(1)});
    const Done d = std::move(f->second);
    asked.erase(f);
    d(q.at(2).s(), q.at(3));
  }
};

// Each line is a question; its answer is one line.
inline int questions(const std::function<Json(const std::string &op, const Json &q)> &fn) {
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    if (!Json::parse(line, q)) return std::cerr << "not JSON: " << line.substr(0, 200) << "\n", 2;
    std::cout << fn(q.at(0).s(), q).text() << "\n";
  }
  return 0;
}

} // namespace td
