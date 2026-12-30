// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The queue of what's sent (outbox.cpp) for outbox.js: an order a line, its answer a line. The clock is the test's.
#include "../outbox.h"
#include <iostream>

using namespace td;

namespace {
struct Still final : Clock {
  int64_t t = 0;
  int n = 0;
  std::map<int, std::pair<int64_t, std::function<void()>>> timers;
  int64_t now() override { return t; }
  int after(int ms, std::function<void()> fn) override { return timers[++n] = {t + ms, std::move(fn)}, n; }
  void cancel(int id) override { timers.erase(id); }
  void to(int64_t at) {
    t = at;
    for (auto x = timers.begin(); x != timers.end();)
      if (x->second.first <= t) {
        const auto fn = x->second.second;
        timers.erase(x), fn(), x = timers.begin();
      } else ++x;
  }
};
std::vector<Outbox::Item> items(const Json &l) {
  std::vector<Outbox::Item> o;
  for (const Json &f : l.list()) o.push_back({f["path"].s(), f["rel"].s(), f["size"].num()});
  return o;
}
} // namespace

int main() {
  Still clock;
  std::string file;
  double hours = 24, ids = 0, batches = 0;
  std::optional<Outbox::Who> peer;
  std::unique_ptr<Outbox> box;
  bool can = true;
  Json::List went;
  Outbox::Hooks h;
  h.now = [&] { return clock.t; };
  h.hours = [&] { return hours; };
  h.peer = [&] { return peer; };
  h.id = [&] { return "id" + Json::number(++ids); };
  h.go = [&](const Outbox::Entry &e) {
    if (!can) return box->left(e.id);
    std::vector<Outbox::Item> l = e.list;
    for (const std::string &p : e.paths) l.push_back({p, p.substr(p.find_last_of('/') + 1), 7});
    const std::string batch = "b" + Json::number(++batches);
    went.push_back(batch), box->began(batch, l, e.cont, e.name, {}, e.id);
  };
  for (std::string line; std::getline(std::cin, line);) {
    Json o;
    if (!Json::parse(line, o)) return 1;
    const std::string op = o["op"].s(), &id = o["id"].s(), &batch = o["batch"].s();
    if (o["t"]) clock.to(int64_t(o["t"].num()));
    went.clear();
    Json r;
    if (op == "start") box.reset(), file = o["file"].s(), ids = batches = 0, peer.reset(), hours = 24, can = true, clock.timers.clear(), box = std::make_unique<Outbox>(clock, nullptr, file, h);
    else if (op == "again") box.reset(), box = std::make_unique<Outbox>(clock, nullptr, file, h);
    else if (op == "peer") peer = o["to"] ? std::optional<Outbox::Who>({o["to"].s(), "N" + o["to"].s()}) : std::nullopt, peer ? box->connected() : void();
    else if (op == "hours") hours = o["n"].num();
    else if (op == "can") can = o["on"].yes();
    else if (op == "wait") {
      std::vector<std::string> l;
      for (const Json &p : o["paths"].list()) l.push_back(p.s());
      r = box->wait(l);
    } else if (op == "began") box->began(batch, items(o["list"]), "", o["name"].s(), {});
    else if (op == "arrived") box->arrived(batch, o["rel"].s());
    else if (op == "ended") box->ended(batch);
    else if (op == "keep") r = box->keep(batch, items(o["list"]), o["why"].s(), "", o["error"].s());
    else if (op == "move") r = box->move(id, o["how"].s());
    else if (op == "hold") r = box->hold(id);
    else if (op == "resume") r = box->resume(id);
    else if (op == "remove") box->remove(id);
    const Json view = box->view();
    Json::List all;
    for (const auto *e : box->all()) {
      Json::List l;
      for (const auto &f : e->list) l.push_back(f.rel);
      all.push_back(Json::List{e->id, e->state, e->name, e->cont, e->peer, e->peerName, e->error, e->batch, double(e->at), l, e->paths.size(), e->files, e->bytes, e->doneFiles, e->doneBytes, e->order});
    }
    std::cout << Json(Json::List{r, all, view, went, box->last() ? box->last()->id : ""}).text() << std::endl;
  }
}
