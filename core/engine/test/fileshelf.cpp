// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// fileshelf.h by a script (fileshelf.js): a line in, once all it leads to is over everything it asked for out.
#include "../fileshelf.h"
#include <iostream>
#include <thread>

using namespace td;

int main() {
  Loop loop;
  Disk disk(loop);
  Json out = Json::List{}, recent = Json::List{}, devices = Json::List{}, next;
  FileShelves::Paths clip;
  int ids = 0;
  bool dark = false;
  const auto paths = [](const FileShelves::Paths &l) { Json o = Json::List{}; for (const auto &p : l) o.push(p); return o; };
  FileShelves::Hooks h;
  h.recent = [&] { FileShelves::Paths l; for (const Json &x : recent.list()) l.push_back(x.s()); return l; };
  h.devices = [&] { return devices; };
  h.send = [&](const FileShelves::Paths &l, const std::string &to) { out.push(Json{{"send", paths(l)}, {"to", to}}); };
  h.portal = [&](const FileShelves::Paths &l, const std::string &to) { out.push(Json{{"portal", paths(l)}, {"to", to}}); };
  h.copy = [&](const FileShelves::Paths &l) { out.push(Json{{"copy", paths(l)}}); };
  h.copied = [&](std::function<void(FileShelves::Paths)> then) { then(clip); };
  h.t = [](const std::string &k, const Json &v) { std::string s = k; for (const auto &[n, x] : v.map()) if (const size_t at = s.find("{" + n + "}"); at != s.npos) s.replace(at, n.size() + 2, x.kind() == Json::String ? x.s() : x.text()); return s; };
  h.dark = [&] { return dark; };
  h.number = [&] { return ++ids; };
  h.tell = [&](const char *op, Json m) { m.set("op", op), out.push(m); };
  h.ask = [&](const char *op, Json m, std::function<void(const Json &)> then) { m.set("op", op), out.push(m), loop.post([then, v = std::exchange(next, Json())] { then(v); }); };
  h.pointer = [](std::function<void(double, double)> then) { then(1, 1); };
  h.area = [](double, double) { return Json{{"x", 0}, {"y", 0}, {"width", 1000}, {"height", 800}}; };
#ifdef _WIN32
  h.os = "win32";
#elif defined(__APPLE__)
  h.os = "darwin";
#else
  h.os = "linux";
#endif
  std::unique_ptr<FileShelves> s = std::make_unique<FileShelves>(loop, disk, h);
  std::thread([&] {
    for (std::string line; std::getline(std::cin, line);) {
      loop.post([&, line] {
        Json m;
        Json::parse(line, m);
        const std::string &what = m["do"].s();
        if (what == "files") { Json r = Json::List{}; for (const auto &p : fileshelf::filesIn(m["text"].s())) r.push(p); out.push(r); }
        else if (what == "ext") out.push(fileshelf::extension(m["name"].s()));
        if (m.has("recent")) recent = m["recent"];
        if (m.has("devices")) devices = m["devices"];
        if (m.has("clip")) { clip.clear(); for (const Json &x : m["clip"].list()) clip.push_back(x.s()); }
        if (m.has("dark")) dark = m["dark"].yes();
        if (m.has("next")) next = m["next"];
        if (what == "show") {
          FileShelves::Paths add;
          for (const Json &x : m["add"].list()) add.push_back(x.s());
          s->show(m["view"].s(), m["at"] ? std::optional(FileShelves::At{m["at"]["x"].num(), m["at"]["y"].num()}) : std::nullopt, add);
        } else if (what == "refresh") s->refresh();
        else if (what == "said") s->event(m["m"]);
        // Over when nothing comes for a while.
        const auto calm = std::make_shared<std::function<void(size_t, int)>>();
        *calm = [&, calm](size_t was, int same) {
          const size_t n = out.list().size();
          if (n == was && same >= 5) { std::cout << Json{{"out", out}, {"open", s->open()}}.text() << std::endl, out = Json::List{}; loop.post([calm] { *calm = nullptr; }); return; }
          loop.after(3, [calm, n, k = n == was ? same + 1 : 0] { (*calm)(n, k); });
        };
        (*calm)(0, 0);
      });
    }
    loop.post([&] { loop.stop(); });
  }).detach();
  loop.run();
  s.reset();
  std::_Exit(0);
}
