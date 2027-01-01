// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The whole Deck on the system this runs on, with a made-up helper: a device comes, gets its layout, the state, the windows and the
// apps, taps a tile, and all of it ends while questions are open. What each piece says is held against today's in the other tests.
#include "../deckhere.h"
#include "../js.h"
#include <iostream>
using namespace td;

#define CHECK(x) if (!(x)) return std::cerr << "FAIL deckhere: " #x "\n" << last << "\n", 1

extern "C" const char *__lsan_default_suppressions() { return "leak:libfontconfig"; } // what drawing an app's SVG brings along keeps a little

static std::string last; // what came last

int main() {
  Loop loop;
  Json settings{{"deckObs", Json{{"port", 1}, {"pass", "plain:x"}}}}, log = Json::List{};
  std::vector<std::string> asked, opened;
  int keys = 0;
  DeckHere::Hooks h;
  h.get = [&](const char *k) { return settings[k]; };
  h.set = [&](const char *k, Json v) { settings.set(k, std::move(v)); };
  h.send = [&](const char *cmd, Json) { return keys += std::string(cmd) == "inject", true; };
  h.request = [&](const char *cmd, Json, int, DeckHere::Reply r) { asked.push_back(cmd), loop.post([r] { r("", Json{{"windows", Json::List{}}, {"apps", Json::List{Json{{"id", "a.b"}, {"name", "One"}}}}}); }); };
  h.clipboard = [](auto f) { f("copied"); };
  h.changed = [] {};
  h.displays = [] { return Json::List{Json{{"id", "1"}, {"name", "One"}, {"main", true}, {"x", 0}, {"y", 0}, {"w", 1000}, {"h", 700}}}; };
  h.open = [&](const std::string &to, bool url, DeckHere::Reply r) { opened.push_back((url ? "url " : "file ") + to), r("", Json()); };
  h.seal = [](const std::string &s) { return "plain:" + s; };
  h.unseal = [](const std::string &s) { return s.compare(0, 6, "plain:") ? "" : s.substr(6); };
  auto here = std::make_unique<DeckHere>(loop, h);
  Json who{{"os", "android"}, {"name", "Pixel"}};
  Json layout;
  CHECK(Json::parse(R"({"spaces":[{"id":"s","kind":"tiles","name":"S","pages":[{"id":"p","cols":4,"rows":2,"tiles":[
    {"id":"web","x":0,"y":0,"action":{"k":"url","url":"example.com"}},{"id":"obs","x":1,"y":0,"action":{"k":"obs","what":"record"}},
    {"id":"key","x":2,"y":0,"action":{"k":"keys","combo":"Mod+KeyS"}},{"id":"use","x":3,"y":0,"action":{"k":"widget","what":"quota"}}]}]}]})", layout));
  here->decks.save(layout);
  auto deck = here->decks.add({[&](Json m) { last = m.text().substr(0, 300), log.push(std::move(m)); }, [&] { return who; }});
  deck->client();
  const auto said = [&](const char *t, const char *id = nullptr) -> Json {
    for (const Json &m : log.list()) if (m["t"].is(t) && (!id || m["id"].is(id))) return m;
    return Json();
  };
  const auto until = [&](auto ready) { // up to 20 s
    const int64_t end = loop.now() + 20000;
    std::function<void()> look = [&] { ready() || loop.now() > end ? loop.stop() : void(loop.after(20, look)); };
    look(), loop.run();
    return ready();
  };
  for (const char *t : {"deck.hello", "deck.state", "deck.apps", "deck.wins"}) deck->message(Json{{"t", t}});
  for (const char *id : {"web", "obs", "key"}) { // one after the other: it's busy until then, and a moment longer
    loop.after(500, [&] { loop.stop(); }), loop.run();
    deck->message(Json{{"t", "deck.run"}, {"id", id}});
    CHECK(until([&] { return js::truthy(said("deck.done", id)); }));
  }
  CHECK(until([&] { return js::truthy(said("deck.layout")) && js::truthy(said("deck.state")) && js::truthy(said("deck.apps")) && js::truthy(said("deck.wins")); }));
  CHECK(said("deck.done", "web")["ok"].yes() && opened == std::vector<std::string>{"url https://example.com/"});
  CHECK(!said("deck.done", "obs")["ok"].yes() && said("deck.done", "obs")["why"].s().find("OBS isn’t running") == 0);
  CHECK(said("deck.done", "key")["ok"].yes() && keys == 4);
  const auto [idle, all] = host::cpu();
  CHECK(all > 0 && idle > 0 && idle < all);
  CHECK(host::ram() > 0 && host::ram() < 1);
  // Gone with everything open: nothing comes to anybody.
  for (const char *t : {"deck.state", "deck.apps", "deck.wins"}) deck->message(Json{{"t", t}});
  const size_t was = log.list().size();
  deck.reset(), here.reset();
  loop.after(300, [&] { loop.stop(); }), loop.run();
  CHECK(log.list().size() == was);
  std::cout << "deckhere: ok (" << asked.size() << " asked of the helper)\n";
}
