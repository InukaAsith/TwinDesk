// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plughost.cpp for plughost.js: three computers in one program, each with its plugins; a line at a time {n, on: which, op, …} in,
// {n, v} out. open's `app` (for plugservices.js): what scripts ask of the app goes out as {k, app}, answered with `answer`.
// `script`: the program a plugin's script runs in.
#include "../plugapp.h"
#include "../plughost.h"
#include "../plugrun.h"
#include "lines.h"
using namespace td;

// What it passes on by itself has no name in it.
static plug::PluginApp::Fn named(const std::string &what, plug::PluginApp::Fn fn) {
  return [what, fn](const std::string &p, const Json &m, const plug::Reply &r) {
    Json x = m;
    x.set("do", what), fn(p, x, r);
  };
}

int main(int argc, char **argv) {
  if (argc > 1 && std::string(argv[1]) == "script") return plug::runScript();
  Loop loop;
  struct Computer {
    std::string id;
    Json settings = kNone(), access = kNone(), grants = kNone(), secrets = kNone(), asked = Json::List{};
    std::function<void(const std::string &)> answer;
    std::unique_ptr<plug::PluginHost> host;
    static Json kNone() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
  };
  std::map<std::string, Computer> all;
  std::set<std::string> away;
  std::map<int, plug::Reply> asked;
  std::unique_ptr<plug::PluginApp> app; // with `app`: between a's plugins and what plugservices.js answers
  int asks = 0;
  std::vector<plug::PluginHost::Device> phones; // with `app`: what's connected to a
  Json sent = Json::List{};
  const auto alive = std::make_shared<bool>(true);
  const auto say = [](const Json &n, const Json &v) { std::cout << Json{{"n", n}, {"v", v}}.text() << std::endl; };
  const auto met = [&](const std::string &a, const std::string &b) { return a != b && all.count(a) && all.count(b) && !away.count(a) && !away.count(b); };
  const auto open = [&](const Json &q) {
    for (const char *id : {"a", "b", "c"}) {
      Computer &c = all[id];
      c.id = id;
      plug::PluginHost::Hooks h;
      h.system = "win", h.arch = "x64", h.version = "3.5.0", h.mesh = true;
      h.dir = q["dir"].s() + "/" + id + "/plugins", h.data = q["dir"].s() + "/" + id + "/data";
      h.command = {argv[0], "script"};
      h.devices = [&, id = c.id] {
        std::vector<plug::PluginHost::Device> o;
        for (const auto &x : all) if (met(id, x.first)) o.push_back({x.first, x.first == "a" ? "A" : x.first == "b" ? "B" : "C", "win"});
        return o;
      };
      h.send = [&, id = c.id](const std::string &to, const Json &m) {
        if (!met(id, to)) return false;
        sent.push(Json::List{id, to, m});
        loop.post([&, id, to, m] { if (met(id, to)) all[to].host->message(m, id); });
        return true;
      };
      h.settings = [&c](const std::string &p) { return c.settings[p]; };
      h.access = [&c](const std::string &p) { return c.access[p]; };
      h.grants = [&c](const std::string &p) { return c.grants[p]; };
      h.secrets = [&c](const std::string &p) { return c.secrets[p]; };
      h.saveSettings = [&c](const std::string &p, const Json &v) { c.settings.set(p, v); };
      h.saveAccess = [&c](const std::string &p, const Json &v) { c.access.set(p, v); };
      h.saveGrants = [&c](const std::string &p, const Json &v) { c.grants.set(p, v); };
      h.saveSecret = [&c](const std::string &p, const std::string &k, const std::string &v) {
        Json s = c.secrets[p];
        s.set(k, v), c.secrets.set(p, s);
      };
      h.here = [id = c.id] { return Json{{"name", id}, {"me", id}, {"language", "en"}, {"received", "/in"}}; };
      h.act = [&c](const std::string &p, const Json &m, const plug::Reply &r) {
        const std::string &what = m["do"].s();
        if (what == "notify") c.asked.push(Json::List{"notify", m["title"], m["body"]}), c.host->clicked(p, m["n"].i());
        else if (what == "pick") r(true, Json::List{m["folders"].yes() ? "/folder" : "/file"});
        else if (what == "clipRead") r(true, "copied");
        else if (what == "clipWrite") c.asked.push(Json::List{"clip", m["text"]});
        else if (what == "open") c.asked.push(Json::List{"open", m["target"]}), r(true, "");
      };
      h.ask = [&c](const std::string &p, const std::string &name, const std::string &cap, const std::string &why, bool any, std::function<void(const std::string &)> done) {
        c.asked.push(Json::List{"ask", p, name, cap, why, any}), c.answer = done;
        return [&c] { c.asked.push(Json::List{"withdrawn"}); };
      };
      if (std::getenv("TD_LOG")) h.log = [id = c.id](const std::string &t) { std::cerr << id << " " << t << std::endl; };
      if (q.has("app")) {
        h.system = q["app"].s(), h.version = "3.5.2";
        h.gives = {"peer", "notify", "open", "files", "clipboard", "devices", "actions", "events", "phone", "control", "computer", "confirm", "shortcuts", "window", "phonewindow", "crossing", "flick", "screen", "input", "net", "exec"};
        h.devices = [&] { return phones; };
        h.send = [&, live = q["live"].yes()](const std::string &to, const Json &m) {
          if (std::none_of(phones.begin(), phones.end(), [&](const auto &d) { return d.id == to; })) return false;
          live ? void(std::cout << Json{{"out", Json::List{to, m}}}.text() << std::endl) : sent.push(Json::List{"a", to, m});
          return true;
        };
        const auto out = [](const Json &m) { std::cout << m.text() << std::endl; };
        const plug::PluginApp::Fn ask = [&, out](const std::string &p, const Json &m, const plug::Reply &r) { asked[++asks] = r, out(Json{{"k", asks}, {"id", p}, {"app", m}}); };
        h.app = [&, ask, id = c.id](const std::string &p, const std::string &what, const Json &m, const plug::Reply &r) {
          if (id != "a" || !app || !what.compare(0, 4, "deck")) return ask(p, m, r); // the Deck's own: test/deck.js
          app->on(what, named(what, ask)), app->ask(p, what, m, r);
        };
        h.ask = [&, out](const std::string &p, const std::string &, const std::string &cap, const std::string &why, bool any, std::function<void(const std::string &)> done) {
          asked[++asks] = [done](bool, const Json &v) { done(v.s()); }, out(Json{{"k", asks}, {"id", p}, {"app", Json{{"do", "ask"}, {"cap", cap}, {"why", why}, {"all", any}}}});
          return [] {};
        };
        h.watch = [out](const std::string &n, bool on) { out(Json{{"watch", n}, {"on", on}}); };
        h.ended = [&](const std::string &p) { if (app) app->ended(p); };
      }
      if (!q.has("app")) h.gives.push_back("screen"); // what it asks for first, here without the thing itself
      c.host = std::make_unique<plug::PluginHost>(loop, std::move(h));
      if (q.has("app") && id == std::string("a")) {
        plug::PluginApp::Hooks o;
        for (const Json &x : q["actions"].list()) o.actions.push_back(x.s());
        o.layout = true, o.ended = [](const std::string &p) { std::cout << Json{{"ended", p}}.text() << std::endl; };
        app = std::make_unique<plug::PluginApp>(*c.host, std::move(o));
        app->on("helper", [](const std::string &, const Json &, const plug::Reply &) {}); // it's there
      }
    }
  };
  lines(loop, [&](const std::string &l) {
    Json q;
    if (!Json::parse(l, q)) return;
    const std::string &op = q["op"].s(), &p = q["p"].s();
    const auto back = [say, n = q["n"], alive](const Json &v) { if (*alive) say(n, v); };
    if (op == "open") return open(q), back(true);
    if (op == "answer") {
      const auto a = asked.extract(q["k"].i());
      return a.empty() ? void() : a.mapped()(q["ok"].yes(), q["v"]);
    }
    if (op == "devices") {
      const auto was = std::exchange(phones, {});
      for (const Json &d : q["v"].list()) phones.push_back({d["id"].s(), d["name"].s(), d["os"].s(), d["ble"].yes()});
      const auto in = [](const auto &l, const std::string &id) { return std::any_of(l.begin(), l.end(), [&](const auto &d) { return d.id == id; }); };
      for (const auto &d : was) if (!in(phones, d.id)) all["a"].host->down(d.id);
      for (const auto &d : phones) if (!in(was, d.id)) all["a"].host->up(d.id);
      return back(true);
    }
    if (op == "event") return all["a"].host->event(q["name"].s(), q["v"], q["p"].s()), back(true);
    if (op == "stream") return all["a"].host->stream(q["p"].s(), q["v"], [back](bool ok, const Json &v) { back(ok ? Json{{"ok", true}, {"value", v}} : Json{{"ok", false}, {"error", v}}); });
    if (op == "pressed") return app->pressed(q["key"].s()), back(true);
    if (op == "phoneFile") {
      const auto f = all["a"].host->phoneFile(q["p"].s(), q["dev"].s(), q["name"].s());
      return back(f.path.empty() ? Json() : Json{{"path", f.path}, {"html", f.html}});
    }
    if (op == "raw") return all["a"].host->message(q["m"], q["from"].s()), back(true);
    if (op == "sent") return back(std::exchange(sent, Json::List{}));
    if (op == "away" || op == "here") {
      const std::string &id = q["on"].s();
      std::vector<std::string> met;
      for (const auto &x : all) if (x.first != id && !away.count(x.first)) met.push_back(x.first);
      op == "away" ? (void)away.insert(id) : (void)away.erase(id);
      for (const auto &x : met) for (const auto &[one, other] : {std::pair(id, x), std::pair(x, id)}) op == "away" ? all[one].host->down(other) : all[one].host->up(other);
      return back(true);
    }
    Computer &c = all[q["on"].s()];
    plug::PluginHost &h = *c.host;
    if (op == "run") h.run(p, [back](const std::string &e) { back(e); });
    else if (op == "stop") h.stop(p, [back] { back(true); });
    else if (op == "stopAll") h.stopAll([back] { back(true); });
    else if (op == "call") h.call(p, q["f"].s(), q["args"], [back](bool ok, const Json &v) { back(ok ? Json{{"ok", true}, {"value", v}} : Json{{"ok", false}, {"error", v}}); });
    else if (op == "view") h.view(p, back);
    else if (op == "surface") h.surface(p, q["kind"].s(), q["what"].s(), back);
    else if (op == "state") h.state(p, back);
    else if (op == "set") back(h.setSettings(p, q["v"]));
    else if (op == "allow") back(h.allow(p, q["dev"].s(), q["how"].s()));
    else if (op == "grant") back(h.grant(p, q["cap"].s(), q["how"].s()));
    else if (op == "guard") h.guard(p, "screen", "why", false, [back](bool ok, bool once) { back(Json::List{ok, once}); });
    else if (op == "say") c.answer ? c.answer(q["v"].s()) : void(), back(true);
    else if (op == "message") met(q["from"].s(), c.id) ? h.message(q["m"], q["from"].s()) : void(), back(true);
    else if (op == "keptAccess") c.access.set(p, q["v"]), back(true);
    else if (op == "kept") back(Json{{"settings", c.settings}, {"access", c.access}, {"grants", c.grants}, {"secrets", c.secrets}, {"asked", std::exchange(c.asked, Json::List{})}});
  });
  *alive = false;
}
