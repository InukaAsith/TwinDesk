// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Answer adb's calls in reverse order, including after the phone has gone.
#include "../sysapps.h"
#include <iostream>

using namespace td;
int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    Json calls = Json::List{}, answer;
    std::vector<Adb::Done> pending;
    auto apps = std::make_unique<SysApps>(SysApps::Hooks{[&] { return x["serial"].s(); },
                                                         [&](adb::Args args, int ms, Adb::Done done) {
                                                           Json list = Json::List{};
                                                           for (auto &s : args) list.push(s);
                                                           calls.push(Json::List{list, ms});
                                                           pending.push_back(std::move(done));
                                                         }});
    auto done = [&](Json r) { answer = std::move(r); };
    if (x["op"].is("remove"))
      apps->remove(x["pkg"].s(), done, x["user"]);
    else if (x["op"].is("restore"))
      apps->restore(x["pkg"].s(), done, x["user"]);
    else
      apps->list(done);
    if (x["gone"]) apps.reset();
    for (size_t i = pending.size(); i > 0; --i) {
      const auto &r = x["results"].at(i - 1);
      pending[i - 1]({r["code"].i(), r["out"].s(), r["err"].s()});
    }
    std::cout << Json(Json::List{calls, answer}).text() << '\n';
  }
}
