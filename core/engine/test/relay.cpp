// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// relay.h by itself, for relay.js: "parse" reads addresses and keys, a line each; else <addr> <key> <fingerprint> <ms>, and a phone's bytes come
// back with echo: before them.
#include "../net.h"
#include "../relay.h"
#include <atomic>
#include <cstdio>
#include <iostream>
#include <thread>

using namespace td;

int main(int argc, char **argv) {
  if (argc > 1 && !strcmp(argv[1], "parse")) {
    for (std::string l; std::getline(std::cin, l);) {
      Json v;
      if (!Json::parse(l, v)) return 2;
      const auto to = RelayHost::parse(v.s());
      puts(Json(Json::List{to.host.empty() ? Json() : Json{{"host", to.host}, {"port", to.port}}, RelayHost::key(v.s()), RelayHost::idOf(v.s())}).text().c_str());
    }
    return 0;
  }
  Loop loop;
  std::atomic<bool> over{false};
  std::vector<std::thread> phones;
  std::unique_ptr<HomeRelay> r;
  const auto say = [&] { puts(r->view().text().c_str()), fflush(stdout); };
  r = std::make_unique<HomeRelay>(loop, argv[3], [&](int fd) {
    phones.emplace_back([fd, &over] {
      char b[4096];
      while (!over) {
        const auto n = net::recv(fd, b, sizeof b);
        if (n < 0 && net::again(net::error())) {
          std::this_thread::sleep_for(std::chrono::milliseconds(5));
          continue;
        }
        if (n <= 0) break;
        const std::string o = "echo:" + std::string(b, size_t(n));
        net::send(fd, o.data(), o.size());
      }
      net::close(fd);
    });
  }, say, RelayHost::Times{300, 900, 1000, 400});
  const Json how{{"addr", argv[1]}, {"key", argv[2]}};
  r->apply(how);
  puts(r->welcome().text().c_str());
  r->apply(how); // the same: nothing
  loop.after(atoi(argv[4]), [&] {
    printf("brought %d\n", int(r->brought("127.0.0.1")));
    r->apply(Json{{"addr", ""}, {"key", ""}});
    say(), puts(r->welcome().text().c_str());
    loop.stop();
  });
  loop.run();
  r.reset(), over = true;
  for (auto &t : phones) t.join();
}
