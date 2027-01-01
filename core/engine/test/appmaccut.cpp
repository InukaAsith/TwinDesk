// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This Mac's apps cut out of its picture (appmaccut.h, mac/apps.js): opened from another device, where their windows are in the picture,
// closed, and ReZume's, which go back where they were.
#include "../appmaccut.h"
#include <cstdio>
#include <map>

using namespace td;
static int bad = 0;
#define IS(what, got, want) do { const std::string g = (got), w = (want); if (g != w) bad++, printf("FAIL %s: %s, not %s\n", what, g.c_str(), w.c_str()); } while (0)

struct World : Clock {
  int64_t at = 1000;
  int ids = 0;
  std::map<std::pair<int64_t, int>, std::function<void()>> timers;
  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override { return timers[{at + ms, ++ids}] = std::move(fn), ids; }
  void cancel(int id) override { for (auto t = timers.begin(); t != timers.end(); ++t) if (t->first.second == id) return void(timers.erase(t)); }
  void run(int ms) {
    const int64_t end = at + ms;
    while (!timers.empty() && timers.begin()->first.first <= end) {
      auto t = timers.extract(timers.begin());
      at = t.key().first, t.mapped()();
    }
    at = end;
  }
  std::string said, asked;
  Json windows = Json::List{};
  bool connected = true, allowed = true, sharing = false, runs = true, onVirtual = false, held = false;
  std::unique_ptr<mac::CutApps> c;
  std::string take(std::string &s) { return std::exchange(s, ""); }
  World() {
    mac::CutApps::Hooks h;
    h.request = [this](const char *cmd, Json a, std::function<void(const std::string &, const Json &)> done) {
      const std::string n = cmd;
      if (n != "appWindows") asked += n + a.text() + "\n";
      if (n == "appLaunch" && !runs) return done("No such app", Json());
      done("", n == "appLaunch" ? Json{{"pid", 7}} : n == "appWindows" ? Json{{"windows", windows}} : n == "appsList" ? Json{{"apps", Json::List{Json{{"id", "a.b"}}}}} : Json());
    };
    h.send = [this](const Json &m) { said += m.text() + "\n"; };
    h.connected = [this] { return connected; }, h.allowed = [this] { return allowed; }, h.sharing = [this] { return sharing; };
    h.share = [this](bool on) { sharing = on; };
    h.target = [] { return std::optional(mac::CutApps::Area{1000, 0, 2000, 1000, 4000, 2000}); };
    h.picture = [] { return std::pair(0.0, 0.0); }, h.work = [] { return std::pair(0.0, 25.0); };
    h.hold = [this](bool on) { held = on; }, h.mayHold = [this] { return onVirtual; };
    h.alive = [this](double) { return runs; }, h.changed = [] {}, h.log = [](const std::string &) {};
    c = std::make_unique<mac::CutApps>(*this, h);
  }
  Json window(double wid, double x, double y) { return Json{{"wid", wid}, {"pid", 7}, {"title", "W"}, {"x", x}, {"y", y}, {"w", 500}, {"h", 250}}; }
};

static void opened() {
  World w;
  w.allowed = false;
  w.c->message(Json{{"t", "apps.list"}}), w.c->message(Json{{"t", "app.launch"}, {"id", "a.b"}});
  IS("off", w.take(w.said), "{\"t\":\"apps.result\",\"apps\":[],\"why\":\"off\"}\n{\"t\":\"app.launched\",\"id\":\"a.b\",\"ok\":false,\"why\":\"off\"}\n");
  w.allowed = w.onVirtual = true;
  w.c->message(Json{{"t", "apps.list"}}), w.c->message(Json{{"t", "app.launch"}, {"id", "com.apple.Siri"}}), w.c->message(Json{{"t", "app.launch"}, {"id", "a b"}});
  IS("the list, and what isn't offered", w.take(w.said), "{\"t\":\"apps.result\",\"apps\":[{\"id\":\"a.b\"}]}\n{\"t\":\"app.launched\",\"id\":\"com.apple.Siri\",\"ok\":false,\"why\":\"not offered\"}\n{\"t\":\"app.launched\",\"id\":\"a b\",\"ok\":false,\"why\":\"not offered\"}\n");
  w.asked.clear();
  w.windows = Json::List{w.window(5, 1500, 100), w.window(6, 0, 0)}; // the second is on another display
  w.c->message(Json{{"t", "app.launch"}, {"id", "a.b"}});
  IS("sharing goes on, and the display is held", std::to_string(w.sharing) + std::to_string(w.held), "11");
  w.run(3000);
  IS("opened, and its windows", w.take(w.said), "{\"t\":\"app.launched\",\"id\":\"a.b\",\"ok\":true}\n{\"t\":\"app.windows\",\"windows\":[{\"wid\":5,\"title\":\"W\",\"x\":0.25,\"y\":0.1,\"w\":0.25,\"h\":0.25,\"id\":\"a.b\"}],\"pw\":4000,\"ph\":2000}\n");
  const std::string move = "appMove{\"pid\":7,\"bounds\":{\"x\":1000,\"y\":0,\"width\":2000,\"height\":1000}}\n";
  IS("moved onto it three times", w.take(w.asked), "appLaunch{\"appId\":\"a.b\"}\n" + move + move + move);
  w.windows = Json::List{w.window(5, 1500.4, 100)}, w.run(500);
  IS("a jitter isn't sent", w.take(w.said), "");
  w.c->message(Json{{"t", "app.focus"}, {"wid", 5}}), w.c->message(Json{{"t", "app.close"}, {"wid", 5}});
  IS("focus and close", w.take(w.asked), "appFocus{\"wid\":5}\nappClose{\"wid\":5}\n");
  w.runs = false, w.windows = Json::List{}, w.run(300);
  IS("gone", w.take(w.said), "{\"t\":\"app.windows\",\"windows\":[],\"pw\":4000,\"ph\":2000}\n");
  IS("… the screen stays for a while", std::to_string(w.sharing), "1");
  w.run(8500);
  IS("… then goes off", std::to_string(w.sharing) + std::to_string(w.held) + std::to_string(w.timers.size()), "000");
}
static void rezume() {
  World w;
  w.sharing = true;
  w.windows = Json::List{w.window(5, 10, 20)};
  IS("taken", std::to_string(w.c->adopt("a.b")), "1");
  w.run(50);
  IS("onto the display", w.take(w.asked), "appLaunch{\"appId\":\"a.b\"}\nappPlace{\"wid\":5,\"x\":1040,\"y\":60}\n");
  w.windows = Json::List{w.window(5, 1040, 60)}, w.run(3000);
  w.said.clear();
  w.c->message(Json{{"t", "app.close"}, {"wid", 5}});
  IS("closed there: back where it was", w.take(w.asked), "appPlace{\"wid\":5,\"x\":10,\"y\":20}\n");
  w.run(200);
  IS("… and not in the list", w.take(w.said), "{\"t\":\"app.windows\",\"windows\":[],\"pw\":4000,\"ph\":2000}\n");
  w.windows = Json::List{w.window(5, 10, 20)};
  w.c->adopt("a.b"), w.run(10), w.take(w.asked);
  w.connected = false, w.c->closed();
  IS("the device is gone: back again", w.take(w.asked), "appPlace{\"wid\":5,\"x\":10,\"y\":20}\n");
  w.run(20000);
  IS("… and nothing goes on; the sharing was the person's", std::to_string(w.timers.size()) + std::to_string(w.sharing), "01");
}

int main() {
  opened();
  rezume();
  if (!bad) printf("The Mac's apps in its picture: all as it should be\n");
  return bad ? 1 : 0;
}
