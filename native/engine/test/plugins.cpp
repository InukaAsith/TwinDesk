// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plugins.cpp for plugins.js: a line at a time {n, op, …} in, {n, v} out. `script`: the program a plugin's script runs in.
#include "../places.h"
#include "../plugins.h"
#include "../plugrun.h"
#include "lines.h"
using namespace td;

int main(int argc, char **argv) {
  if (argc > 1 && std::string(argv[1]) == "script") return plug::runScript();
  if (std::getenv("ELECTRON_RUN_AS_NODE")) return plug::runFile({argv + 1, argv + argc});
  Loop loop;
  Disk disk(loop);
  std::unique_ptr<plug::Plugins> all;
  const auto none = [] { return Json(std::initializer_list<std::pair<std::string, Json>>{}); };
  Json did = Json::List{}, modules = none(), ui = none();
  std::string picked, store;
  bool main = true;
  const auto open = [&](const Json &q) {
    plug::Plugins::Hooks h;
    h.root = q["root"].s(), store = q["store"].s();
    h.host.system = q["system"].s(), h.host.arch = "x64", h.host.version = "3.5.0", h.host.command = {argv[0], "script"};
    if (std::getenv("TD_LOG")) h.host.log = [](const std::string &t) { std::cerr << t << std::endl; };
    h.host.here = [] { return Json{{"name", "here"}, {"me", "me"}, {"language", "en"}, {"received", "/in"}}; };
    h.get = [&](const std::string &url, size_t most, int, plug::Plugins::Got done) -> std::shared_ptr<void> {
      const std::string file = url.compare(0, 14, "https://store/") ? "" : url.substr(14, url.find('?') - 14);
      loop.post([&, file, most, done] {
        const std::string p = places::join(store, file);
        if (file.empty() || !places::look(p).file) return done(false, "The plugin store answered 404");
        std::string b = places::read(p);
        b.size() > most ? done(false, "The download is too large") : done(true, std::move(b));
      });
      return nullptr;
    };
    h.pro = q["pro"].yes();
    h.seal = [](const std::string &t) { return t.empty() ? "" : "plain:" + t; };
    h.unseal = [](const std::string &t) { return t.compare(0, 6, "plain:") ? "" : t.substr(6); };
    h.settings = [&] { return Json{{"ui", ui}}; };
    h.modules = [&] { return modules; };
    h.main = [&] { return main; };
    h.toMain = [&](const Json &v) { did.push(Json::List{"main", v["restart"]}); };
    h.feature = [&](const Json &v) { did.push(Json::List{"feature", v}); };
    h.show = [&](const std::string &id) { if (!id.empty()) did.push(Json::List{"show", id}); };
    h.window = [&](const Json &v) { did.push(Json::List{"window", v}); };
    h.skins = [&](const Json &v) { did.push(Json::List{"skins", v}); };
    h.look = [&](const Json &v) { did.push(Json::List{"look", v}); };
    h.goTab = [&](const std::string &t) { did.push(Json::List{"tab", t}); };
    h.pick = [&](std::function<void(const std::string &)> r) { loop.post([r, f = picked] { r(f); }); };
    h.store = "https://store/", h.releases = "https://store/releases", h.key = q["key"].s(), h.dev = true;
    all = std::make_unique<plug::Plugins>(loop, disk, std::move(h));
  };
  lines(loop, [&](const std::string &l) {
    Json q;
    if (!Json::parse(l, q)) return;
    const std::string &op = q["op"].s();
    const auto back = [n = q["n"]](const Json &v) { std::cout << Json{{"n", n}, {"v", v}}.text() << std::endl; };
    if (op == "open") open(q), back(true);
    else if (op == "did") back(std::exchange(did, Json::List{}));
    else if (op == "put") {
      if (q.has("modules")) modules = q["modules"];
      if (q.has("ui")) ui = q["ui"];
      if (q.has("pick")) picked = q["pick"].s();
      if (q.has("main")) main = q["main"].yes();
      back(true);
    } else if (op == "query") back(all->query());
    else if (op == "main") all->fromMain(q["a"], back);
    else if (op == "window") all->fromWindow(q["a"], back);
    else if (op == "close") all->windowClosed(), back(true);
    else if (op == "quit") all->quit([&, back] { loop.post([&, back] { all.reset(), back(true); }); });
  });
}
