// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// fullkvm.cpp behind fullkvm.js's words.
#include "../fullkvm.h"
#include "../places.h"
#include "world.h"
#include <algorithm>
#include <filesystem>
using namespace td;
namespace fs = std::filesystem;

int main() {
  World w;
  Json facts;
  std::unique_ptr<FullKvm> k;
  int made = 0;
  const auto held = [&](const std::string &dir) { // what's in a folder of ours when it's handed over
    std::vector<std::string> l;
    std::error_code e;
    for (const auto &x : fs::recursive_directory_iterator(dir, e)) if (x.is_regular_file()) l.push_back(x.path().string());
    std::sort(l.begin(), l.end());
    Json o = Json::List{};
    for (const auto &p : l) o.push(Json::List{p.substr(dir.size()), places::read(p)});
    return o;
  };
  return questions([&](const std::string &op, const Json &q) -> Json {
    w.log = Json::List{};
    const Json &v = q.at(1);
    const FullKvm::Answer said = [&](const std::string &why, const Json &s) { w.say({"said", why, why.empty() ? s : Json()}); };
    if (op == "new") {
      k.reset(), w = World(), made = 0, facts = v["facts"];
      FullKvm::Options o;
      o.windows = v["windows"].yes(), o.program = o.machine = v["program"].s(), o.appImage = v["appImage"].s(), o.app = v["app"].s(), o.script = o.app + "/linux/fullkvm/install.sh", o.data = "/data", o.version = v["version"].s(), o.domain = v["domain"].s();
      FullKvm::Hooks h;
      const std::string tmp = v["tmp"].s();
      h.run = [&, tmp](const std::vector<std::string> &c, int ms, std::function<void(const FullKvm::Ran &)> done) {
        Json l = Json::List{};
        for (const auto &x : c) l.push(x);
        for (const auto &x : c) if (x.rfind(tmp, 0) == 0) l.push(held(tmp + x.substr(tmp.size(), x.find_first_of("/\\", tmp.size() + 1) - tmp.size())));
        w.ask("run", Json::List{l, ms}, [done](const std::string &, const Json &r) { done({int(r["code"].i()), r["out"].s(), r["err"].s()}); });
      };
      h.read = [&](const std::string &p) { return facts["files"].has(p) ? std::optional<std::string>(facts["files"][p].s()) : std::nullopt; };
      h.folder = [&, tmp](const std::string &prefix) { const std::string d = places::join(tmp, prefix + std::to_string(++made)); fs::create_directory(d); return d; };
      h.wipe = [](const std::string &d) { fs::remove_all(d); };
      h.version = [&] { return facts["service"].yes() ? facts["version"].s() : ""; };
      h.settings = [&] { return facts["settings"]; }, h.save = [&](Json s) { facts.set("settings", s), w.say({"saved", s}); };
      h.passphrase = [] { return std::string("secret words"); }, h.displays = [&] { return facts["displays"]; };
      h.log = [](const std::string &) {};
      UnlockHost::Hooks u;
      u.peers = [] { return std::vector<UnlockHost::Peer>(); }, u.send = [](const std::string &, const Json &) { return false; }, u.name = [] { return "desk"; }, u.user = [] { return "me"; };
      u.connected = [&] { return facts["service"].yes(); }, u.several = true, u.log = [](const std::string &) {};
      u.tell = [&](const std::string &c, Json a) { w.say({"tell", c, a}); };
      u.ask = [&](const std::string &c, Json a, int ms, auto done) { a.set("ms", ms), w.ask(c, a, done); };
      k = std::make_unique<FullKvm>(w.clock, o, h, u);
    } else if (op == "facts") for (const auto &[n, x] : v.map()) facts.set(n, x);
    else if (op == "op") k->op(v.s(), q.at(2), q.at(3), said);
    else if (op == "enroll") k->enroll(v, [&](const std::string &why) { w.say({"enrolled", why}); });
    else if (op == "remove") k->remove(v.s(), [&](const std::string &why) { w.say({"removed", why}); });
    else if (op == "answer") w.answer(q);
    else if (op == "guard") {
      std::vector<std::string> again;
      for (const Json &x : v["again"].list()) again.push_back(x.s());
      const std::string sh = FullKvm::guard(int(v["pid"].i()), unsigned(v["uid"].i()), v["from"].s(), again);
      if (v["run"].s().empty()) return Json::List{"/bin/sh", "-c", sh};
      Json o = Json::List{};
      for (const auto &x : FullKvm::guardUnit(v["run"].s(), int(v["pid"].i()), [&](const std::string &n) { return v["env"].has(n) ? std::optional<std::string>(v["env"][n].s()) : std::nullopt; }, sh)) o.push(x);
      return o;
    }
    return w.log;
  });
}
