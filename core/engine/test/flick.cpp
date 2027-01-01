// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// flick.h by a script (flick.js): {at, do, …} lines in, everything it sends and draws out, a list for each.
#include "../flick.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Json out = Json::List{}, settings;
  bool ble = false, takes = true, holding = false;
  std::string why;
  int ids = 0;
  int64_t time = 1000000;
  struct View : FlickView {
    Json &out;
    bool &held;
    View(Json &o, bool &h) : out(o), held(h) {}
    void show(const Json &m, const Json &scene) override { out.push(Json{{"show", m}, {"scene", scene}}); }
    bool holding() const override { return held; }
    void close() override { out.push(Json{{"close", true}}); }
  };
  Flick::Hooks h;
  h.settings = [&]() -> const Json & { return settings; };
  h.send = [&](const std::string &to, const Json &m) { out.push(Json{{"to", to}, {"m", m}}); };
  h.ble = [&](const std::string &) { return ble; };
  h.takes = [&](const std::string &) { return takes; };
  h.why = [&] { return why; };
  h.view = [&] { return std::make_unique<View>(out, holding); };
  h.id = [&] { return "id" + std::to_string(++ids); };
  h.now = [&] { return time; };
  Flick f(loop, h);
  const auto find = [&](const Json &r) { return [r](const std::string &, double at) -> std::optional<Flick::Where> { return r ? std::optional(Flick::Where{r["to"].s(), r["toSide"].s(), at}) : std::nullopt; }; };
  const auto sent = [&](const Flick::Paths &l, const std::string &to) { out.push(Json{{"files", int(l.size())}, {"on", to}}); };
  for (std::string line; std::getline(std::cin, line);) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    const std::string &what = x["do"].s();
    out = Json::List{};
    if (what == "wait") {
      time += x["ms"].i();
    } else if (what == "set") settings = x["settings"], ble = x["ble"].yes(), takes = x["takes"].yes(), why = x["why"].s(), holding = x["holding"].yes();
    else if (what == "told") f.message(x["m"], x["from"].s(), x["may"].yes());
    else if (what == "closed") f.closed(x["from"].s());
    else if (what == "cross") {
      f.cross(x["e"]);
      loop.after(1, [&] { loop.stop(); });
      loop.run();
    } else if (what == "strip") f.strip(x["m"], find(x["r"]), sent);
    else if (what == "scene") f.scene(x["id"].s(), x["scene"], x["drag"].yes());
    else if (what == "event") {
      const flick::Box b{x["b"].at(0).i(), x["b"].at(1).i(), x["b"].at(2).i(), x["b"].at(3).i()}, p = flick::part(x["e"], b);
      out.push(flick::event(x["e"], b)), out.push(Json::List{p.x, p.y, p.w, p.h});
    }
    std::cout << out.text() << '\n';
  }
}
