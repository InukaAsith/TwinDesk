// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// LiveShare for test/rzlive.js: a command a line, its answer a line. Mounting says the address instead.
#include "../rzlive.h"
#include <iostream>
using namespace td;
struct Fake final : Mounter {
  void mount(const To &to, std::function<void(const std::string &, const std::string &)> done) override { url = to.url, done("/mnt/" + std::to_string(++n), ""); }
  void mountedAt(int, std::function<void(const std::string &)> done) override { done(""); }
  void unmount(const std::string &at, std::function<void()> done) override { std::cout << Json{{"unmount", at}}.text() << std::endl, done(); }
  void unmountNow(const std::string &at) override { std::cout << Json{{"unmountNow", at}}.text() << std::endl; }
  void reveal(const std::string &) override {}
  std::string url;
  int n = 0;
};
int main(int, char **argv) {
  Loop loop;
  Json tls;
  Json::parse(argv[1], tls);
  auto fake = std::make_unique<Fake>();
  Fake *const f = fake.get();
  auto live = std::make_unique<LiveShare>(loop, std::move(fake), LiveShare::Hooks{[&] { return std::pair(tls["key"].s(), tls["cert"].s()); }, [](const std::string &) {}});
  const auto say = [](const Json &m) { std::cout << m.text() << std::endl; };
  std::thread in([&] {
    std::string line;
    while (std::getline(std::cin, line)) {
      Json x;
      Json::parse(line, x);
      loop.post([&, x] {
        if (x["share"]) live->share(x["share"].s(), [&](const Json &i, const std::string &why) { say(Json{{"info", i}, {"why", why}}); });
        else if (x["mount"]) live->mount(x["mount"], [&](const std::string &p, const std::string &why) { say(Json{{"path", p}, {"url", f->url}, {"why", why}}); });
        else if (x["volume"]) say(Json{{"volume", LiveDav::volumeOf(x["volume"].s())}});
        else if (x["stop"]) live->stop(), say(true);
      });
    }
    loop.post([&] { live.reset(), loop.stop(); });
  });
  loop.run();
  in.join();
}
