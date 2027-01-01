// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/appmacble.cpp for appmacble.js: a line of what happens in, what it did out. The helper and the clock are made up, the
// connections real.
#include "../appmacble.h"
#include "../js.h"
#include "../net.h"
#include "time.h"
#include <iostream>

using namespace td;

namespace {
Json::List heard;
void say(Json::List l) { heard.push_back(std::move(l)); }
struct Made final : Helper {
  explicit Made(Loop &l) : Helper(l, {}) {}
  Json data{std::initializer_list<std::pair<std::string, Json>>{}};
  bool send(const std::string &cmd, Json a) override {
    if (cmd == "blpSend") return data.set(a["dev"].s(), data[a["dev"].s()].s() + js::unbase64(a["data"].s())), true;
    return say({"send", cmd, a}), true;
  }
  void emit(const std::string &name, const Json &m) { event(name, m); }
  void again() { ready(); }
};
} // namespace

int main() {
  Loop loop;
  Time clock;
  Disk disk(loop);
  std::unique_ptr<Made> helper;
  std::unique_ptr<mac::Tablets> t;
  lines(loop, [&](const std::string &l) {
    Json m;
    Json::parse(l, m);
    const std::string &op = m["op"].s();
    if (op == "start") {
      t.reset(), helper = std::make_unique<Made>(loop), heard.clear(), clock.l.clear();
      t = std::make_unique<mac::Tablets>(loop, clock, *helper, [] { return Json{{"id", "me"}, {"name", "Mac"}, {"os", "mac"}}; }, [] { say({"change"}); });
    } else if (op == "ev") helper->emit(m["name"].s(), m["m"]);
    else if (op == "ready") helper->again();
    else if (op == "forward") clock.forward(m["ms"].i());
    else if (op == "scan") t->scan(20000);
    else if (op == "stopScan") t->stopScan();
    else if (op == "open") t->open(m["id"].s(), [](const std::string &e, int p) { say({"opened", e, p}); });
    else if (op == "target") {
      const auto x = mac::target(m["text"].s());
      say({"target", x ? Json{{"address", x->address}, {"port", x->port}} : Json()});
    } else if (op == "dial") {
      return mac::dialPhone(loop, disk, {m["address"].s(), m["port"].i()}, m["id"].s(), [&loop](const std::string &e, int fd) {
        std::string got;
        if (fd >= 0) { // what the phone said after its line is still there
          char b[100];
          pollfd p{fd, POLLIN, 0};
          for (ssize_t n; poll(&p, 1, 2000) > 0 && (n = net::recv(fd, b, sizeof b)) > 0;) got.append(b, size_t(n));
          net::close(fd);
        }
        std::cout << Json(Json::List{e, got}).text() << std::endl;
      });
    }
    loop.after(m["wait"].i(8), [&] {
      std::cout << Json(Json::List{heard, t ? t->view() : Json(), helper ? helper->data : Json()}).text() << std::endl;
      heard.clear();
    });
  });
}
