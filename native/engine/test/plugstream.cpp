// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plugstream.cpp by itself, for plugstream.js: a plugin whose answers are in what it's asked for. Says its address, then what's let go of.
#include "../loop.h"
#include "../js.h"
#include "../plugstream.h"
#include "../uri.h"
#include <iostream>
#include <thread>
using namespace td;

int main() {
  Loop loop;
  std::map<int, Json> held; // what's open, by its number
  int n = 0;
  PluginStreams s(loop, [&](const std::string &, const Json &q, std::function<void(bool, const Json &)> r) {
    Json x;
    bool ok = true;
    if (q["what"]) {
      const std::string w = q["what"].s();
      const size_t k = w.find("?%7B");
      if (w.rfind("no", 0) == 0) x = Json();
      else if (k == w.npos || !Json::parse(uri::decode(w.substr(k + 1)), x)) ok = false;
      else if (held[++n] = x; true) x.set("n", n);
    } else if (q["off"]) held.erase(q["off"].i()), std::cout << "left " << held.size() << std::endl;
    else {
      const Json h = held[q["n"].i()];
      const int64_t at = int64_t(q["at"].num()), len = std::min<int64_t>(int64_t(q["len"].num()), int64_t(h["most"].num(1e9)));
      if (at >= h["ends"].num(1e9)) ok = h["empty"].yes(), x = Json("");
      else {
        std::string b(size_t(len + h["more"].i()), 0);
        for (size_t i = 0; i < b.size(); i++) b[i] = char((at + int64_t(i)) * 31 % 251);
        x = js::base64(b);
      }
    }
    loop.post([r = std::move(r), ok, x] { r(ok, x); });
  }, [](const std::string &l) { std::cerr << l << std::endl; });
  std::cout << s.at("one") << std::endl;
  std::thread in([&] {
    for (std::string l; std::getline(std::cin, l);) loop.post([&, l] { if (l == "stop") s.stop("one"); });
    loop.post([&] { loop.stop(); });
  });
  loop.run(), in.join();
}
