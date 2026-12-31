// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../rzpick.h"
#include <iostream>
using namespace td;
int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    Json events = Json::List{};
    int id = 0;
    std::vector<std::function<void()>> posts;
    auto flush = [&] {
      for (auto &fn : posts) fn();
      posts.clear();
    };
    RzPick picker({[&] { return x["area"]; },
                   [&](int i, const Json &box) {
                     id = i;
                     events.push(box);
                   },
                   [&] { events.push("close"); }, [&](auto fn) { posts.push_back(fn); }});
    for (auto &s : x["steps"].list()) {
      picker.pick(s, s["ways"], s["peer"].s(), s["language"].s(), [&](Json v) { events.push(Json::List{"answer", v}); });
      events.push(picker.ask(id));
      events.push(picker.ask(id - 1));
      picker.answer(id - 1, "copy");
      if (!s["skip"]) picker.answer(id, s["answer"]);
      flush();
    }
    picker.finish();
    flush();
    std::cout << events.text() << std::endl;
  }
}
