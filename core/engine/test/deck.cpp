// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// deck.cpp behind deck.js's words: a script on stdin, what it asks the system for and tells its devices on stdout.
#include "../deck.h"
#include "../deckmodel.h"
#include <iostream>
#include <set>
using namespace td;

namespace {
struct World {
  Json log = Json::List{}, settings, caps, displays;
  bool helper = true;
  int64_t clock = 0;
  int next = 1, calls = 0;
  std::map<std::pair<int64_t, int>, std::function<void()>> timers;
  std::map<int, DeckSys::Reply> asked;
  void say(Json::List l) { log.push(std::move(l)); }
  void ask(const std::string &what, Json args, DeckSys::Reply r) { say({"ask", ++calls, what, std::move(args)}), asked[calls] = std::move(r); }
};
struct Sys : DeckSys {
  World &w;
  explicit Sys(World &x) : w(x) {}
  Json caps() override { return w.caps; }
  Json displays() override { return w.displays; }
  Json perf(const Json &st) override { return Json{{"cpu", st["cpu"].num()}}; }
  std::vector<std::string> winKeys(const std::string &k) override { return k == "min" ? std::vector<std::string>{"MetaLeft", "KeyH"} : k == "left" ? std::vector<std::string>{"MetaLeft", "ArrowLeft"} : std::vector<std::string>{}; }
  void ask(const char *what, Json args, Reply done) override { w.ask(what, std::move(args), std::move(done)); }
};
} // namespace

int main() {
  deck::now = [] { return int64_t(1790000000000); };
  std::unique_ptr<World> w;
  std::unique_ptr<Sys> sys;
  std::unique_ptr<Decks> all;
  std::map<int, std::unique_ptr<Deck>> decks;
  std::map<int, Json> here;
  for (std::string line; std::getline(std::cin, line);) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    const std::string &op = q.at(0).s();
    const Json &a = q.at(1), &b = q.at(2);
    const auto told = [&](const char *what) { return [&w, what](const std::string &why, const Json &v) { w->say({what, why, v}); }; };
    if (op == "new") {
      decks.clear(), all.reset(); // with questions still open: their answers come to nobody
      if (w) for (auto &[k, f] : w->asked) f("", Json());
      if (w) for (auto &[k, f] : w->timers) f();
      here.clear(), sys.reset(), w = std::make_unique<World>(), sys = std::make_unique<Sys>(*w);
      w->settings = b, w->caps = q.at(3), w->displays = q.at(4);
      World *x = w.get();
      Decks::Hooks h;
      h.platform = a.s();
      h.get = [x](const char *k) { return x->settings[k]; };
      h.set = [x](const char *k, Json v) {
        const std::string was = x->settings.text();
        x->settings.set(k, std::move(v));
        if (x->settings.text() != was) x->say({"kept", x->settings});
      };
      h.send = [x](const char *cmd, Json args) { return x->helper ? x->say({"send", cmd, std::move(args)}), true : false; };
      h.request = [x](const char *cmd, Json args, DeckSys::Reply r) { x->helper ? x->ask(cmd, std::move(args), std::move(r)) : r("TwinDesk’s helper isn’t running", Json()); };
      h.clipboard = [](std::function<void(const std::string &)> f) { f("copied ⌘"); };
      h.changed = [x] { x->say({"changed"}); };
      h.after = [x](int ms, std::function<void()> f) { return x->timers[{x->clock + ms, x->next}] = std::move(f), x->next++; };
      h.cancel = [x](int id) { for (auto t = x->timers.begin(); t != x->timers.end(); ++t) if (t->first.second == id) return void(x->timers.erase(t)); };
      h.obsState = [x](DeckSys::Reply r) { x->ask("obsState", Json(), std::move(r)); };
      h.obsRun = [x](const std::string &what, const std::string &name, DeckSys::Reply r) { x->ask("obsRun", Json{{"what", what}, {"name", name}}, std::move(r)); };
      h.obsClose = [] {};
      h.agents = [x](bool quota, DeckSys::Reply r) { x->ask("agents", Json{{"quota", quota}}, std::move(r)); };
      h.build = [x](const std::string &repo, const std::string &branch, DeckSys::Reply r) { x->ask("build", Json{{"repo", repo}, {"branch", branch}}, std::move(r)); };
      h.seal = [](const std::string &s) { return "plain:" + s; };
      all = std::make_unique<Decks>(h, *sys);
    } else if (op == "join") {
      const int n = a.i();
      here[n] = b;
      if (decks.count(n)) decks[n]->client();
      else decks[n] = all->add({[x = w.get(), n](Json m) { x->say({"to", n, std::move(m)}); }, [&here, n] { return here[n]; }, q.at(3).yes()});
    } else if (op == "closed") here[a.i()] = Json(), decks[a.i()]->closed();
    else if (op == "msg") decks[a.i()]->message(b);
    else if (op == "answer") {
      const auto f = w->asked.find(a.i());
      if (f == w->asked.end()) w->say({"never asked", a});
      else {
        const DeckSys::Reply r = std::move(f->second);
        w->asked.erase(f);
        r(b.s(), q.at(3));
      }
    } else if (op == "tick") {
      const int64_t to = w->clock + a.i();
      while (!w->timers.empty() && w->timers.begin()->first.first <= to) {
        const auto f = std::move(w->timers.begin()->second);
        w->clock = w->timers.begin()->first.first;
        w->timers.erase(w->timers.begin());
        f();
      }
      w->clock = to;
    } else if (op == "helper") w->helper = a.yes();
    else if (op == "caps") w->caps = a;
    else if (op == "turn") all->turn(a.yes());
    else if (op == "save") all->save(a);
    else if (op == "view") w->say({"view", all->view()});
    else if (op == "exec") all->exec(a, told("did"));
    else if (op == "state") all->state(a.yes(), false, told("state"));
    else if (op == "gitHub") w->say({"token", all->gitHub(q.list().size() > 1 ? &a : nullptr)});
    else if (op == "obsConfig") w->say({"obs", all->obsConfig()});
    else if (op == "setObs") all->setObs(a, told("obsState"));
    else return 4;
    std::cout << std::exchange(w->log, Json::List{}).text() << '\n';
  }
}
