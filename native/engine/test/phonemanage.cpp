// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonemanage.js's program: a phone's answers and the page's requests a line in, adb's commands and the replies out.
#include "../phonemanage.h"
#include "../phoneapps.h"
#include <deque>
#include <iostream>

using namespace td;

int main() {
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    Json::parse(line, q);
    Json log = Json::List{}, users = Json::List{}, profiles = q["profiles"], manage = q["manage"];
    std::deque<std::function<void()>> todo;
    double now = 1e6;
    PhoneManage::Hooks h;
    std::optional<PhoneManage::Phone> phone;
    h.phone = [&] { return phone; };
    h.run = [&](adb::Args a, int ms, Adb::Done done) {
      Json l = Json::List{};
      std::string key;
      for (size_t k = 0; k < a.size(); k++) l.push(a[k]), key += k < 3 ? "" : (k > 3 ? " " : "") + a[k];
      log.push(Json::List{l, ms});
      const Json r = q["says"][key.c_str()];
      todo.push_back([r, done] { done({r["code"].i(), r["out"].s(), r["err"].s()}); });
    };
    h.find = [&](const std::string &key) { return phoneapps::find(q["apps"], users, profiles, key, [](const std::string &t) { return t; }); };
    h.users = [&](const Json &u) { users = u; };
    h.profiles = [&](std::function<void()> fn) { log.push("profiles"), todo.push_back([&, fn] { profiles = q["later"], fn(); }); };
    if (q["pins"]) h.pin = [&](const std::string &id, const std::string &name) { log.push(Json::List{"pin", id, name}); };
    h.manages = [&] { return manage; };
    h.save = [&](const Json &l) { manage = l, log.push(Json{{"manageApps", l}}); };
    h.now = [&] { return now; };
    PhoneManage m(std::move(h));
    for (const Json &a : q["acts"].list()) {
      now += a["wait"].num();
      phone.reset();
      if (const Json &p = a["phone"]) phone = PhoneManage::Phone{p["serial"].s(), p["dev"].s(), p["of"].i(), p["profiles"].yes()};
      m.act(a["o"], [&](const Json &r) { log.push(Json{{"r", r}}); });
      if (!a["over"]) while (!todo.empty()) { auto fn = std::move(todo.front()); todo.pop_front(), fn(); }
    }
    while (!todo.empty()) { auto fn = std::move(todo.front()); todo.pop_front(), fn(); }
    std::cout << log.text() << "\n";
  }
}
