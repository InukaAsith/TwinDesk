// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// pads.cpp and phoneremote.cpp behind pads.js's words.
#include "../js.h"
#include "../pads.h"
#include "../phoneremote.h"
#include "world.h"
using namespace td;

namespace {
World w;
struct Fed final : pads::Driver::Feed {
  int id;
  explicit Fed(int n) : id(n) {}
  ~Fed() override { w.say({"feed end", id}); }
  void write(const std::string &b) override { w.say({"feed", id, js::base64(b)}); }
};
int feeds;
std::map<int, std::function<void(bool)>> gone;
std::shared_ptr<pads::Driver> driver(bool motion) {
  auto d = std::make_shared<pads::Driver>();
  w.say({"driver"});
  d->name = "Xbox 360 controller", d->motion = motion;
  if (motion) d->kinds = {"xbox", "ds4"};
  d->check = [](auto done) { w.ask("check", Json(), done); };
  d->install = [](auto done) { w.ask("install", Json(), [done](const std::string &why, const Json &) { done(why); }); };
  d->feed = [](const std::string &kind, bool m, std::function<void(bool)> g) {
    w.say({"feed start", ++feeds, kind, m}), gone[feeds] = std::move(g);
    return std::unique_ptr<pads::Driver::Feed>(new Fed(feeds));
  };
  return d;
}
Json settings, up, here, sent; // sent: a text more
std::string active;
bool home;

std::unique_ptr<PadShare> share;
std::unique_ptr<PhoneRemotes> remotes;

void fresh() {
  share.reset(), remotes.reset();
  w = World(), gone.clear(), feeds = 0;
}
PhoneRemote::Hooks hooks(const std::string &id, const Json &v) {
  PhoneRemote::Hooks h;
  h.phone = [id] { return up[id].yes(); };
  h.tell = [id](const Json &m) { w.say({"tell", id, m}); };
  h.helper = [](const char *what, const Json &m) { w.say({"helper", what, m}); };
  h.layout = [](auto done) { w.ask("keyLayout", Json(), [done](const std::string &why, const Json &r) { done(why.empty() ? r : Json()); }); };
  h.settings = []() -> const Json & { return settings; };
  h.put = [](const Json &r) { settings.set("remote", r); };
  h.save = [] { w.say({"saved", settings}); };
  h.change = [] { w.say({"changed", remotes ? remotes->view() : Json()}); };
  h.home = [] { return home; };
  h.laser = [](bool on) { w.say({"laser", on}); };
  if (v["driver"].yes()) h.load = [m = v["motion"].yes()] { return driver(m); };
  h.note = v["note"].s();
  return h;
}
} // namespace

int main() {
  return questions([&](const std::string &op, const Json &q) -> Json {
    w.log = Json::List{};
    const Json &v = q.at(1);
    if (op == "bytes") return Json::List{js::base64(pads::bytes(v)), js::base64(pads::motion(v)), pads::touched(pads::bytes(v))};
    if (op == "clean") return PadShare::clean(v);
    if (op == "share") {
      fresh();
      settings = v["settings"], up = v["up"], here = v["here"];
      PadShare::Hooks h;
      h.send = [](const std::string &to, const Json &m) { w.say({"send", to, m}); };
      h.connected = [](const std::string &id) { return up[id].yes(); };
      h.devices = [] { return here; };
      h.pads = [] { return settings["pads"]; };
      h.put = [](const Json &p) { settings.set("pads", p); };
      h.save = [] { w.say({"saved", settings}); };
      h.change = [] { w.say({"changed"}); };
      if (v["lane"].yes()) h.lane = [](const std::string &to, uint32_t n, const std::string &b) { w.say({"lane", to, n, js::base64(b)}); };
      if (v["driver"].yes()) h.load = [m = v["motion"].yes()] { return driver(m); };
      share = std::make_unique<PadShare>(w.clock, h);
    } else if (op == "remote") {
      fresh();
      settings = v["settings"], up = v["up"], home = v["home"].yes(), active = v["active"].s();
      PhoneRemotes::Hooks h;
      h.make = [v](const std::string &id) { return std::make_unique<PhoneRemote>(w.clock, hooks(id, v)); };
      h.wanted = [] { return js::truthy(settings["remote"]["allow"]) || js::truthy(settings["kvm"]["keyboard"]); };
      h.phones = [] { return std::vector<std::string>{"a", "b"}; };
      h.active = [] { return active; };
      h.tell = [](const std::string &id, const Json &m) { if (up[id].yes()) w.say({"tell", id, m}); };
      remotes = std::make_unique<PhoneRemotes>(h);
      for (const char *id : {"a", "b"}) remotes->unit(id);
    } else if (op == "up") up.set(v.s(), q.at(2)), q.at(2).yes() ? share ? share->hello(v.s()) : void() : remotes ? remotes->closed(v.s()) : void();
    else if (op == "home") home = v.yes(), remotes->refresh();
    else if (op == "active") active = v.s();
    else if (op == "allow") settings["remote"].is(false) ? void() : remotes->allow(v.yes());
    else if (op == "load") remotes->load();
    else if (op == "keyboard") settings.ref("kvm").set("keyboard", v);
    else if (op == "pad") remotes->pad(v.yes());
    else if (op == "kind") remotes->padKind(v.s());
    else if (op == "said") share ? share->took(q.at(2)["t"].s(), q.at(2), v.s()) : remotes->took(v.s(), q.at(2)["t"].s(), q.at(2));
    else if (op == "fast") {
      const std::string b = q.at(4).yes() ? pads::motion(q.at(3)) : pads::bytes(q.at(3));
      remotes ? remotes->fast(v.s(), uint32_t(q.at(2).num()), b) : share->fast(v.s(), uint32_t(q.at(2).num()), b);
    } else if (op == "window") share->window(v);
    else if (op == "set") share->set(v);
    else if (op == "stop") share->stop();
    else if (op == "gone") { if (gone.count(v.i())) gone[v.i()](q.at(2).yes()); }
    else if (op == "answer") w.answer(q);
    else if (op == "tick") w.clock.forward(v.i());
    return Json::List{w.log, share ? share->view() : remotes ? remotes->view() : Json(), settings};
  });
}
