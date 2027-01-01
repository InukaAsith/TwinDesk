// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// appmachelper.h with a made-up helper, for appmachelper.js: a scene on a line, what it did on another.
#include "../appmachelper.h"
#include "../loop.h"
#include <iostream>

using namespace td;

struct Made : Helper { // it keeps what it's asked, and answers when it's told to
  Made(Loop &l, Json &said, bool up) : Helper(l, {}), said(said), up(up) {}
  bool running() const override { return up; }
  bool send(const std::string &cmd, Json args) override { return said.push(Json::List{"send", cmd, args}), true; }
  void request(const std::string &cmd, Json args, Reply done, int ms) override { said.push(Json::List{"request", cmd, args, ms}), waiting.push_back({cmd, std::move(done)}); }
  Json &said;
  bool up;
  std::vector<std::pair<std::string, Reply>> waiting;
};

int main() {
  for (std::string line; std::getline(std::cin, line);) {
    Json c, said = Json::List{}, cross = Json::List{};
    if (!Json::parse(line, c)) return 1;
    Loop loop;
    Made h(loop, said, c["up"].yes());
    auto usb = std::make_unique<UsbAdb>(loop, [](UsbAdb::Done) {});
    usb->onChange = [&](bool on) { said.push(Json::List{"cable", on}); };
    auto front = mac::frontWatch(h);
    auto cable = mac::usbWatch(h, *usb);
    mac::CrossAnim anim([&](const std::string &cmd, Json a) { cross.push(Json::List{"send", cmd, a}); }, [&](const std::string &cmd, Json a) { h.send(cmd, a); });
    h.onReady.push_back([&] { anim.previewsReady(), anim.crossingReady(); });
    int n = 0;
    for (const Json &s : c["steps"].list()) {
      const std::string what = s.at(0).s();
      said.push(what);
      if (what == "watch") n++, front->start([&, k = n] { said.push(Json::List{"changed", k}); }, [&, k = n](bool ax) { said.push(Json::List{"watched", k, ax}); });
      else if (what == "unwatch") front->stop();
      else if (what == "anim") anim.set(s.at(1));
      else if (what == "event") for (const auto &fn : h.onEvent) fn(s.at(1).s(), s.at(2));
      else if (what == "ready") for (const auto &fn : h.onReady) fn();
      else if (what == "exit") for (const auto &fn : h.onExit) fn();
      else if (what == "answer" && !h.waiting.empty()) {
        const auto w = h.waiting.front();
        h.waiting.erase(h.waiting.begin());
        w.second(s.at(1).s(), s.at(2));
      }
    }
    // What was told to both is the same, and nothing comes once they're gone.
    Json own = Json::List{};
    for (const Json &x : said.list()) if (x.at(1).is("crossAnim")) own.push(x);
    if (own.text() != cross.text()) return std::cerr << "the crossing's helper was told " << cross.text() << ", the other " << own.text() << "\n", 1;
    std::cout << said.text() << std::endl;
    front.reset(), cable.reset(), usb.reset();
    const size_t all = said.list().size();
    for (const auto &fn : h.onEvent) fn("front", Json()), fn("usbAdb", Json{{"present", true}});
    for (const auto &w : h.waiting) w.second("", Json{{"present", true}, {"ax", true}});
    for (const Json *l : {&said}) for (size_t k = all; k < l->list().size(); k++) if (!l->at(k).at(0).is("watched")) return std::cerr << "told after its end\n", 1;
  }
}
