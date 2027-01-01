// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// vddwin.cpp for vddwin.js.
#include "../vddwin.h"
#include "../jstext.h"
#include "world.h"

using namespace td;

int main() {
  std::unique_ptr<World> w;
  std::unique_ptr<VddWin> v;
  std::map<std::string, std::string> files;
  std::string refuse;
  bool locked = false;
  const auto brief = [](const std::string &p) { return p.compare(0, 6, "/data\\") ? p : p.substr(6); };
  const auto mon = [](const std::optional<VddWin::Monitor> &m) { return m ? Json(Json::List{m->name, m->x, m->y, m->w, m->h}) : Json(); };
  return questions([&](const std::string &op, const Json &q) {
    if (op == "new") {
      v.reset(), w = std::make_unique<World>(), files.clear();
      for (const auto &[k, t] : q.at(1)["files"].map()) files[k] = t.s();
      refuse = q.at(1)["refuse"].s(), locked = q.at(1)["locked"].yes();
      VddWin::Hooks h;
      h.helper = [&](const std::string &c, const Json &a, std::function<void(const std::string &, const Json &)> fn) { w->ask("helper", Json::List{c, a}, fn); };
      h.script = [&](const std::string &name, const std::vector<std::pair<std::string, Json>> &args, bool admin, int ms, VddWin::Said fn) {
        Json l = Json::List{};
        for (const auto &[k, a] : args) l.push(Json::List{k, brief(a.s())});
        w->ask("script", Json::List{name, l, admin, ms}, [fn](const std::string &why, const Json &out) { fn(why, out.s()); });
      };
      h.refuse = [&](const std::string &) { return refuse; };
      h.fetch = [&](const std::string &url, const std::string &sha, const std::string &file, std::function<void(const std::string &)> fn) { w->ask("fetch", Json::List{url, sha, brief(file)}, [fn](const std::string &why, const Json &) { fn(why); }); };
      h.run = [&](const std::vector<std::string> &c, int ms, std::function<void(bool)> fn) {
        Json l = Json::List{};
        for (const auto &a : c) l.push(a);
        w->ask("run", Json::List{l, ms}, [fn](const std::string &why, const Json &) { fn(why.empty()); });
      };
      h.read = [&](const std::string &p) { const auto f = files.find(brief(p)); return f == files.end() ? std::nullopt : std::optional<std::string>(f->second); };
      h.write = [&](const std::string &p, const std::string &t) { if (locked) return false; return w->say({"write", p, t}), files[p] = t, true; };
      h.remove = [&](const std::string &p) { w->say({"remove", brief(p)}), files.erase(brief(p)); };
      h.change = [&] { w->say({"changed", v->view()}); };
      v = std::make_unique<VddWin>(w->clock, VddWin::Here{"/data", "helper.exe", "/w/System32/schtasks.exe"}, h);
    } else if (op == "file") q.at(2).kind() == Json::Null ? void(files.erase(q.at(1).s())) : void(files[q.at(1).s()] = q.at(2).s());
    else if (op == "check") v->check([&] { w->say({"checked"}); });
    else if (op == "install") v->install([&] { w->say({"installed"}); });
    else if (op == "remove") v->remove([&] { w->say({"removed"}); });
    else if (op == "on") v->setOn(q.at(1).yes(), [&, on = q.at(1)](bool ok, std::optional<VddWin::Monitor> m) { w->say({"turned", on, ok, mon(m)}); });
    else if (op == "extras") v->setExtras(q.at(1), [&] { w->say({"extras", v->extrasView()}); });
    else if (op == "size") { const bool a = v->addMode(q.at(1).i(), q.at(2).i()); w->say({"again", a}); }
    else if (op == "restart") v->restart([&] { w->say({"restarted"}); });
    else if (op == "find") v->find([&](bool, std::optional<VddWin::Monitor> m) { w->say({"found", mon(m)}); });
    else if (op == "mode") v->setMode({"M"}, q.at(1).i(), q.at(2).i(), [&](std::optional<VddWin::Monitor> m) { w->say({"mode", mon(m)}); });
    else if (op == "shutdown") v->shutdown(nullptr);
    else if (op == "view") w->say({"view", v->view(), v->extrasView()});
    else if (op == "answer") w->answer(q);
    else if (op == "tick") w->clock.forward(q.at(1).i());
    return std::exchange(w->log, Json(Json::List{}));
  });
}
