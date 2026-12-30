// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ links (links.cpp) for links.js, a line at a time. keeper.js: today's, behind the same words.
#include "../bleinput.h"
#include "../links.h"
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

using namespace td;

int main(int, char **argv) { // linux|windows, the folder, {id, wait}
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Json set;
  Json::parse(argv[3], set);
  Loop loop;
  {
    Quiet quiet(loop);
    const Store files(argv[2]);
    const bool mac = std::string(argv[1]) == "mac";
    const MeshStore store(files, mac);
    std::set<std::string> guests, here;
    std::map<std::string, Json> seen;
    std::map<std::string, std::string> last;
    std::string near;
    int pipe = 0;
    Links::Options o;
    o.id = set["id"].s(), o.name = "Mé", o.win = std::string(argv[1]) == "windows", o.inboundWait = set["wait"].i(), o.mac = mac;
    if (mac) o.rank = [](const std::string &a, const std::vector<Iface> &) { return a.rfind("127.0.0.", 0) == 0 ? atoi(a.c_str() + 8) : 0; };
    o.guest = [&](const std::string &id) { return guests.count(id) > 0; };
    o.here = [&](const std::string &id) { return here.count(id) > 0; };
    o.resolve = [&](const std::string &id) { return seen[id]; };
    o.tailnet = [] { return false; };
    const auto idOf = [](const LinkPtr &l) { return l->pairing() ? l->pairing()["macId"] : Json(); };
    Links::Events on;
    on.add = [&](const LinkPtr &l) { say(Json::List{"add", l->pairing()}); };
    on.remove = [&](const std::string &id) { say(Json::List{"remove", id}); };
    on.closed = [&](const LinkPtr &l) { say(Json::List{"closed", idOf(l)}); };
    on.welcome = [&](const LinkPtr &l, const Json &m) { say(Json::List{"welcome", idOf(l), m}); };
    on.change = [&](const LinkPtr &l) {
      const auto &s = l->status();
      const auto *p = l->pairState();
      const std::string t = Json(Json::List{"change", idOf(l), s.state, s.message, p ? Json(Json::List{p->phase, p->id, p->route, p->error}) : Json()}).text(), who = idOf(l).text();
      if (last[who] != t) std::cout << (last[who] = t) << std::endl;
    };
    std::unique_ptr<Links> k;
    const auto fresh = [&] { k.reset(), k = std::make_unique<Links>(loop, quiet, store, o, on); };
    fresh();
    const auto ids = [&](const std::vector<LinkPtr> &l) { Json x = Json::List{}; for (const LinkPtr &i : l) x.push(idOf(i)); return x; };
    std::string in;
    fcntl(0, F_SETFL, O_NONBLOCK);
    loop.watch(0, false, [&](bool, bool) {
      char b[65536];
      const ssize_t n = read(0, b, sizeof b);
      if (n == 0) return loop.stop();
      if (n > 0) in.append(b, size_t(n));
      for (size_t e; (e = in.find('\n')) != std::string::npos; in.erase(0, e + 1)) {
        Json m;
        Json::parse(in.substr(0, e), m);
        const std::string &op = m["op"].s(), &id = m["id"].s();
        const LinkPtr l = k->get(id);
        if (op == "start") k->start();
        else if (op == "close") k->close();
        else if (op == "fresh") fresh();
        else if (op == "pair") say(Json::List{"pairing", k->startPairing({m["address"].s(), m["macName"].s(), m["id"].s(), m["route"].s(), m["port"].i()})});
        else if (op == "confirm") k->confirmCode();
        else if (op == "cancel") k->cancelPair();
        else if (op == "forget") k->forget(id);
        else if (op == "grant") {
          const std::string x = k->addGrant(m["g"]);
          say(Json::List{"grant", mac ? Json(x == "added") : Json(x)});
        }
        else if (op == "busy") k->setBusy(id, m["on"].kind() == Json::Bool ? std::optional<bool>(m["on"].yes()) : std::nullopt);
        else if (op == "in") k->inboundConnected(id);
        else if (op == "out") k->inboundDisconnected(id);
        else if (op == "parted") k->parted(id);
        else if (op == "guest") m["on"].yes() ? void(guests.insert(id)) : void(guests.erase(id));
        else if (op == "here") m["on"].yes() ? void(here.insert(id)) : void(here.erase(id));
        else if (op == "seen") seen[id] = m["v"];
        else if (op == "ble") {
          near = id, pipe = m["port"].i();
          const auto ble = std::make_shared<Link::Ble>();
          ble->near = [&](const std::string &x) { return !near.empty() && x == near; };
          ble->open = [&](const std::string &, std::function<void(int, const std::string &)> done) { loop.post([done, pipe] { done(pipe, pipe ? "" : "the pipe broke"); }); };
          k->useBle(ble);
        } else if (op == "bleInput") {
          if (m["on"].yes()) k->setBleInput([](const LinkSockPtr &a, const LinkSockPtr &c, const Json &x) { return bleRoute(a, c, x, [](const LinkSockPtr &s) { return s->open(); }); });
          else k->setBleInput(nullptr);
        } else if (op == "connect" && l) l->connect();
        else if (op == "disconnect" && l) l->disconnect();
        else if (op == "poke" && l) l->poke();
        else if (op == "send" && l) say(Json::List{"sent", l->send(m["m"])});
        else if (op == "poke all") k->poke();
        else if (op == "better") k->checkBetterAddresses();
        else if (op == "view") {
          Json v = k->view();
          v["status"].has("rtt") ? v.set("status", Json{{"state", v["status"]["state"]}, {"message", v["status"]["message"]}}) : void();
          say(Json::List{"view", v});
        }
        else if (op == "guests") say(Json::List{"guests", store.read("paired.json", "none")});
        else if (op == "list") {
          Json x = Json::List{};
          for (const LinkPtr &i : k->list()) x.push(Json::List{idOf(i), i->status().state, i->authed(), i->pairing(), k->get(idOf(i).s()) == i});
          const auto *p = k->pairState();
          say(Json::List{"list", x, p ? Json(p->phase) : Json(), o.win ? ids(k->bleMissing()) : Json(), o.win ? Json(k->bleLive()) : Json()});
        }
      }
    });
    loop.run();
    loop.unwatch(0);
  }
  return 0;
}
