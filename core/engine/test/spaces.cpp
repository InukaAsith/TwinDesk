// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// macspaces.cpp and displayshots.cpp behind spaces.js's words.
#include "../displayshots.h"
#include "../js.h"
#include "world.h"
using namespace td;
using namespace td::spaces;

namespace {
struct State : World {
  std::map<std::string, Who> conns;
  std::map<std::string, std::string> socks; // by name, for their address
  std::shared_ptr<Session> session;
  Who current;
  bool enabled = true, mesh = false, offer = false;
  Json target, names = Json::List{}, sample;
  std::unique_ptr<SpaceSwitch> sw;
  std::unique_ptr<SpaceLook> look;
  std::unique_ptr<DesktopRefresh> refresh;
  std::unique_ptr<DisplayShots> shots;
  const void *sock(const Json &n) { return n.s().empty() ? nullptr : &(socks[n.s()] = n.s()); }
  Who conn(const Json &n) const { const auto c = conns.find(n.s()); return c == conns.end() ? nullptr : c->second; }
  std::string name(const Who &c) const { for (const auto &[k, v] : conns) if (v == c) return k; return ""; }
};

std::vector<preview::Shot> shotsOf(const Json &l) {
  std::vector<preview::Shot> o;
  for (const Json &x : l.list()) o.push_back({x.at(0).s() + "\n" + x.at(1).s(), "", int64_t(x.at(2).num())});
  return o;
}
Json pure(const std::string &f, const Json &q) {
  const Json &a = q.at(2), &b = q.at(3), &c = q.at(4), &d = q.at(5);
  if (f == "dir") return dirOf(a);
  if (f == "absolute") return absoluteRequest(a);
  if (f == "viewed") return viewedDisplay(a);
  if (f == "resolve") return resolveTarget(a, b);
  if (f == "token") return viewToken(a);
  if (f == "same") return sameView(a, b);
  if (f == "fence") return fenceView(a, b);
  if (f == "switch") return planSwitch(a, b);
  if (f == "select") return planSelect(a, b);
  if (f == "catalog") return desktopCatalog(a, b, c, d.yes());
  if (f == "offer") return catalogOffer(a, b["mesh"].yes(), !b.has("remote") || b["remote"].yes(), b["held"].yes());
  if (f == "spaces") return offerSpaces(a, b);
  if (f == "hold") return spaceHold(a);
  if (f == "finger") return finger(a);
  if (f == "gens") {
    Slot s;
    Json o = Json::List{};
    for (const Json &k : a.list()) o.push(noteGeneration(s, js::str(k)));
    return o;
  }
  if (f == "targets") return preview::currentTargets(a);
  if (f == "current") return preview::currentSpaceId(a, b.s());
  if (f == "choose") return preview::choose(a, shotsOf(b), int64_t(c.num()), d.yes());
  if (f == "due") { const auto v = preview::dueIn(a, shotsOf(b), int64_t(c.num())); return v ? Json(*v) : Json(); }
  if (f == "epoch") return preview::askEpoch(a);
  if (f == "jpeg") {
    const std::string j = preview::decodeJpeg(a);
    return j.empty() ? Json() : Json(Json::List{js::base64(j), preview::acceptJpeg(j, b, c)});
  }
  return "?";
}
} // namespace

int main() {
  std::unique_ptr<State> w;
  const Json none(std::initializer_list<std::pair<std::string, Json>>{});
  return questions([&](const std::string &op, const Json &q) -> Json {
    if (op == "pure") return pure(q.at(1).s(), q);
    if (op == "new") {
      if (w) for (auto &[k, f] : std::map(w->asked)) f("", Json()); // to nobody
      w.reset(), w = std::make_unique<State>();
      State *x = w.get();
      x->mesh = q.at(1).yes();
      const Request ask = [x](const char *cmd, Json args, Done d) { x->ask(cmd, std::move(args), std::move(d)); };
      const auto authorize = [x](const Who &c) { return x->mesh ? meshGate([x] { return x->session; }, c) : streamInputGate(c, [x] { return x->current; }); };
      const auto reply = [x](const Who &c, const Json &m) { x->say({"to", x->name(c), m}); };
      const auto view = [x](const Who &) { return x->target.is("broken") ? unread() : x->target; };
      x->sw = std::make_unique<SpaceSwitch>(x->clock, SpaceSwitch::Hooks{ask, [x] { return x->enabled; }, authorize, view, reply, [x] { return x->names; }, [x] { return x->offer; }});
      x->look = std::make_unique<SpaceLook>(x->clock, ask, [x] { x->say({"changed", x->look->current()}); });
      x->refresh = std::make_unique<DesktopRefresh>(*x->look, DesktopRefresh::Hooks{authorize, [view](const Who &c) { const Json v = view(c); return v.kind() == Json::Bool ? v : viewToken(v); }, reply});
      DisplayShots::Hooks h;
      h.request = ask, h.cancelShot = [x] { x->say({"send", "displayShotCancel"}); };
      h.locked = [x, none](Done d) { x->ask("locked", none, std::move(d)); }, h.look = [x, none](Done d) { x->ask("look", none, std::move(d)); };
      h.sample = [x]() -> std::optional<DisplayShots::Sample> {
        if (x->sample.kind() != Json::Object) return {};
        return DisplayShots::Sample{x->conn(x->sample["conn"]), x->sample["sharing"].yes(), !x->sample.has("input") || x->sample["input"].yes(), x->sample["catalog"], x->sample["capture"], x->sample["viewGen"]};
      };
      h.send = reply;
      x->shots = std::make_unique<DisplayShots>(x->clock, h);
    } else if (op == "conn") {
      Who &c = w->conns[q.at(1).s()];
      if (!c) c = std::make_shared<Conn>();
      const Json &v = q.at(2);
      c->authed = v["authed"].yes(), c->released = v["released"].yes(), c->open = v["open"].yes(), c->ws = w->sock(v["ws"]), c->alt = w->sock(v["alt"]), c->device = v["device"].s();
    } else if (op == "session") {
      const Json &v = q.at(1);
      if (!w->session) w->session = std::make_shared<Session>();
      *w->session = {v["connected"].yes(), v["linkUp"].yes(), v["hostUp"].yes(), w->conn(v["link"]), w->conn(v["ctx"])};
    } else if (op == "state") {
      const Json &v = q.at(1);
      w->enabled = v["enabled"].yes(), w->offer = v["offer"].yes(), w->current = w->conn(v["current"]), w->target = v["target"], w->names = v["names"];
    } else if (op == "who") return Json(Json::List{w->name(meshSource(w->session, w->sock(q.at(1)))), w->name(preview::outbound(w->session)), preview::authorizeWant(w->conn(q.at(2)), w->conn(q.at(3)))});
    else if (op == "switch") w->sw->message(q.at(2), w->conn(q.at(1)));
    else if (op == "refresh") w->refresh->message(q.at(2), w->conn(q.at(1)));
    else if (op == "look") w->look->refresh({q.at(1).yes(), {}, {}, {}, {}});
    else if (op == "sample") w->sample = q.at(1);
    else if (op == "watch") w->shots->watch(w->conn(q.at(1)), q.at(2));
    else if (op == "cancel") w->shots->cancel(q.at(1).yes());
    else if (op == "kick") w->shots->kick();
    else if (op == "answer") w->answer(q);
    w->clock.forward(op == "tick" ? q.at(1).i() : 10); // who asked is looked at every 5 ms
    return std::exchange(w->log, Json(Json::List{}));
  });
}
