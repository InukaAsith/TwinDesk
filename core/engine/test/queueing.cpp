// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What waits to go, and the Files page's list (outbox.cpp), for outbox.js: an order a line, an answer a line.
#include "../outbox.h"
#include "../places.h"
#include "lines.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Disk disk(loop);
  int64_t clock = 0;
  Json set;
  Json::List said;
  std::map<std::string, std::string> up; // device -> its name
  std::string selected;
  int looking = 0;
  std::map<std::string, int> n; // batches, by device
  std::unique_ptr<Partials> partials;
  std::unique_ptr<Transfers> tx;
  std::unique_ptr<Outbox> box;
  std::unique_ptr<TransferQueue> queue;
  const auto peer = [&](const std::string &d) {
    const std::string id = d.empty() ? selected : d;
    return up.count(id) ? Outbox::Peer{id, up[id]} : Outbox::Peer();
  };
  // Stands in for the sender: looks at the files on a thread, and puts them in the queue.
  const auto send = [&](const std::string &d, const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done) {
    looking++;
    disk.run([&, d, e, wanted, done]() -> std::function<void()> {
      auto l = std::make_shared<std::vector<Outbox::File>>();
      if (e.list) {
        for (const auto &f : *e.list) if (const auto st = places::look(f.path); st.file) l->push_back({f.path, f.rel, double(st.size)});
      } else for (const auto &p : *e.paths) if (const auto st = places::look(p); st.file) l->push_back({p, places::base(p), double(st.size)});
      return [&, d, e, wanted, done, l] {
        looking--;
        const auto to = peer(d);
        if (!wanted()) return done(Outbox::Went::Changed);
        if (l->empty()) return done(Outbox::Went::Gone);
        if (to.id.empty() || set["busy"].yes()) return done(Outbox::Went::No);
        const std::string batch = to.id + std::to_string(++n[to.id]);
        const auto &x = box->began(batch, l, e.cont, e.name, to, e.id);
        Transfers::Live t;
        t.key = batch, t.dir = "out", t.kind = "send", t.peer = to.id, t.peerName = to.name, t.name = x.name, t.root = x.cont.empty() ? batch : x.cont, t.files = x.files, t.bytes = x.bytes, t.filesDone = x.doneFiles, t.bytesDone = x.doneBytes;
        tx->start(t);
        said.push_back(Json::List{"send", batch, to.id});
        done(Outbox::Went::Yes);
      };
    });
  };
  const auto start = [&](const std::string &file) {
    queue = nullptr, box = nullptr, tx = nullptr, partials = nullptr;
    partials = std::make_unique<Partials>(loop, "", Partials::Hooks{[&] { return clock; }, {}});
    tx = std::make_unique<Transfers>(loop, Transfers::Hooks{});
    Outbox::Hooks h;
    h.hours = [&] { return set["hours"].num(NAN); };
    h.peer = peer;
    h.paired = [&] { return set["paired"].yes() ? Outbox::Peer{"P", "Paired"} : Outbox::Peer(); };
    h.devices = [&] {
      std::vector<std::string> l{""};
      for (const auto &[id, name] : up) l.push_back(id);
      return l;
    };
    h.send = send;
    h.now = [&] { return clock; };
    box = std::make_unique<Outbox>(loop, disk, file, h);
    TransferQueue::Hooks q;
    const auto say = [&](const char *what) { return [&, what](const std::string &a, const std::string &b) { said.push_back(Json::List{what, a, b}); }; };
    q.pause = say("pause"), q.abandon = say("abandon"), q.cancelIn = say("cancelIn");
    q.cancel = [say](const std::string &a) { say("cancel")(a, ""); };
    q.reorder = [say] { say("reorder")("", ""); };
    q.connected = [&](const std::string &d) { return up.count(d) > 0; };
    q.ctl = [say](const std::string &a, const std::string &b, const std::string &op) { say("ctl")(a, b + op); };
    q.show = [say](const std::string &a) { say("show")(a, ""); };
    q.open = [say](const std::string &a) { say("open")(a, ""); };
    queue = std::make_unique<TransferQueue>(*tx, *box, partials.get(), q);
  };
  const auto files = [](const Json &l) {
    std::vector<Outbox::File> o;
    for (const auto &f : l.list()) o.push_back({f["path"].s(), f["rel"].s(), f["size"].num()});
    return o;
  };
  const auto answer = [&](const Json &o) -> Json {
    const std::string op = o["op"].s(), &id = o["id"].s(), &batch = o["batch"].s();
    if (op == "reset") return said.clear(), n.clear(), up.clear(), Json();
    if (op == "start") return start(o["file"].s()), Json();
    if (op == "stop") return queue = nullptr, box = nullptr, tx = nullptr, partials = nullptr, Json();
    if (op == "written") return box->flushArrivals(), Json();
    if (op == "clock") return clock = int64_t(o["at"].num()), Json();
    if (op == "set") return set.set(o["k"].s(), o["v"]), Json();
    if (op == "up") return up[id] = o["name"].s(), box->connected(id), Json();
    if (op == "down") return up.erase(id), Json();
    if (op == "select") return selected = id, Json();
    if (op == "add") {
      std::vector<std::string> l;
      for (const auto &p : o["paths"].list()) l.push_back(p.s());
      return box->add(l, id, [&](const std::string &how) { said.push_back(Json::List{"add", how, ""}); }), Json();
    }
    if (op == "keep") {
      tx->stop(batch);
      return !box->keep(files(o["list"]), o["why"].s(), o["cont"].s(), o["name"].s(), {o["peer"].s(), o["peer"].s()}, batch, o["error"].s()).empty();
    }
    if (op == "began") return box->began(batch, std::make_shared<std::vector<Outbox::File>>(files(o["list"])), "", "", {}), Json();
    if (op == "arrived") return box->arrived(batch, o["rel"].s()), Json();
    if (op == "ended") return box->ended(batch), tx->finish(batch, "done", "", o["path"].s()), Json();
    if (op == "in") {
      partials->keepBatch("A", id, [&](Partials::Batch &b) { b.dir = "d", b.name = o["name"].s(), b.peerName = "Aé", b.ctl = o["ctl"].yes(), b.files = 3, b.bytes = 99, b.moved = 7, b.live = o["live"].yes(); });
      Transfers::Live t;
      t.key = "in|" + id, t.dir = "in", t.kind = o["kind"].s(), t.peer = "A", t.peerName = "Aé", t.name = "in", t.root = id, t.ctl = o["ctl"].yes(), t.files = 1, t.bytes = 5;
      return o["live"].yes() ? tx->start(t) : void(tx->stop(t.key)), Json();
    }
    if (op == "act") return queue->act(o["what"].s(), o["n"].num(-1) >= 0 ? queue->view().at(size_t(o["n"].num()))["id"].s() : ""), Json();
    if (op == "state") {
      double was = 0;
      for (const auto *e : box->all()) if (e->state == "active" && (box->rank(e->batch) != e->order || std::exchange(was, e->order) > e->order)) return "out of order";
    }
    if (op == "state") return Json{{"said", said}, {"view", box->view()}, {"queue", queue->view()}, {"looking", looking}, {"last", Json::List{box->last().id, box->last().name}}};
    return "what?";
  };
  lines(loop, [&](const std::string &line) {
    Json o;
    if (Json::parse(line, o)) std::cout << answer(o).text() << std::endl;
  });
}
