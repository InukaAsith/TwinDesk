// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// iphonebt.js's program: a question or a scene a line in, what it did and said out.
#include "../iphonebt.h"
#include <iostream>
#include <set>

using namespace td;

int main() {
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    Json::parse(line, q);
    std::vector<std::string> need;
    for (const Json &x : q["need"].list()) need.push_back(x.s());
    if (q.has("objects")) {
      const auto n = iphonebt::missing(q["objects"], q["ertm"].yes());
      Json l = Json::List{};
      for (const auto &x : n.need) l.push(x);
      std::cout << Json{{"adapter", n.adapter}, {"need", l}}.text() << "\n";
    } else if (q.has("adapter")) std::cout << Json(iphonebt::script(need, q["adapter"].s(), q["sd"].yes())).text() << "\n";
    else {
      Json did = Json::List{};
      size_t k = 0;
      IphoneBt::Hooks h;
      h.run = [&](const std::vector<std::string> &c, int ms, std::function<void(const IphoneBt::Ran &)> done) {
        Json l = Json::List{};
        for (const auto &x : c) l.push(x);
        did.push(Json{{"c", l}, {"ms", ms}});
        const Json &r = q["replies"].at(std::min(k++, q["replies"].list().size() - 1));
        done({r["code"].i(), r["out"].s(), r["err"].s()});
      };
      h.after = [&](int ms, std::function<void()> fn) { did.push(ms), fn(); };
      h.exists = [&](const std::string &p) { return q["files"].has(p.c_str()); };
      h.read = [&](const std::string &p) { return q["files"][p.c_str()].s(); };
      IphoneBt b(std::move(h));
      b.act(q["op"], [&](const Json &a) { std::cout << Json{{"did", did}, {"answer", a}}.text() << "\n"; });
    }
  }
}
