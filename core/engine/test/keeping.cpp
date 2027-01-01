// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Names and places (places.cpp) and half-received files (partials.cpp) for keeping.js: a question a line, an answer a line.
#include "../partials.h"
#include "../places.h"
#include "lines.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  double clock = 0, room = -1;
  std::unique_ptr<Partials> all;
  std::map<std::string, std::unique_ptr<Partials::Part>> parts;
  std::map<std::string, std::function<void()>> moves;
  places::Paths seen;
  const auto strings = [](const Json &l) {
    std::vector<std::string> o;
    for (const Json &x : l.list()) o.push_back(x.s());
    return o;
  };
  const auto list = [](const auto &l) {
    Json::List o;
    for (const auto &x : l) o.push_back(x);
    return Json(o);
  };
  const auto part = [&](const Partials::Part *p) { return p ? Json(Json::List{p->tmp(), double(p->held()), p->accept(), double(p->need())}) : Json(); };
  const auto answer = [&](const Json &o) -> Json {
    const std::string op = o["op"].s(), &p = o["p"].s(), &from = o["from"].s(), &id = o["id"].s();
    const Json &rs = o["rs"];
    const auto size = int64_t(o["size"].num());
    if (op == "names") {
      Json::List l;
      for (const Json &n : o["l"].list()) {
        const std::string &s = n.s();
        l.push_back(Json::List{places::safeName(s, false), places::safeName(s, true), places::macName(s), places::capName(s), list(places::safeRel(s, false)), list(places::safeRel(s, true)), list(places::macRel(s)),
            places::base(s, false), places::base(s, true), places::dir(s, false), places::dir(s, true), places::ext(places::base(s, false)), places::absolute(s, false), places::absolute(s, true), places::lower(s)});
      }
      return l;
    }
    if (op == "unique") {
      places::Paths r;
      for (const auto &x : strings(o["reserved"])) r.insert(places::key(x, o["fold"].yes()));
      return places::unique(p, o["name"].s(), r, o["fold"].yes());
    }
    if (op == "inBatch") return places::inBatch(p, strings(o["rest"]), seen, o["fold"].yes());
    if (op == "place") return places::place(p, o["to"].s()).substr(0, 6);
    if (op == "write") return places::write(p, o["text"].s());
    if (op == "sweep") {
      const auto keep = strings(o["keep"]);
      return places::sweep(p, o["plain"].yes(), int64_t(o["now"].num()), {keep.begin(), keep.end()});
    }
    if (op == "received") {
      places::Received r;
      if (o.has("redirect")) r.redirect(o["redirect"].s(), int64_t(o["until"].num()));
      return Json::List{r.folder(o["chosen"].s(), "down", 1000), r.folder(o["chosen"].s(), "down", 3000)};
    }
    if (op == "small") return Json::List{Partials::fileId(o["root"].s(), o["rel"].s()), list(Partials::unpack(o["ranges"], size)), Partials::whyFailed(o["why"].s()), Partials::big(size)};
    // ---- half-received files
    if (op == "clock") return clock = o["at"].num(), Json();
    if (op == "room") return room = o["free"].num(), Json();
    if (op == "start") {
      parts.clear(), moves.clear(), all = nullptr;
      all = std::make_unique<Partials>(loop, p, Partials::Hooks{[&] { return int64_t(clock); }, [&](const std::string &) { return int64_t(room); }});
      return {};
    }
    if (op == "offer") return part((parts[id] = all->offer(from, rs, size, o["final"].s(), o["name"].s(), o["root"].s())).get());
    if (op == "part") return part(parts[id].get());
    if (op == "open") {
      std::string path;
      Json how;
      return parts[id]->open(path, how) ? Json(Json::List{path, how}) : Json();
    }
    if (op == "bad") {
      std::vector<int> l;
      for (const Json &x : o["l"].list()) l.push_back(x.i());
      return parts[id]->bad(l), Json();
    }
    if (op == "placing") return parts[id]->placing = o["on"].yes(), Json();
    if (op == "keep") return parts[id]->keep(), Json();
    if (op == "discard") return parts[id]->discard(), Json();
    if (op == "done") return parts[id]->done(o["final"].s()), Json();
    if (op == "whole") return all->whole(from, rs, size);
    if (op == "arrived") return all->arrived(from, rs, size, o["final"].s()), Json();
    if (op == "move") return moves[id] = all->move(from, rs), Json();
    if (op == "moved") return moves[id](), Json();
    if (op == "moving") return all->moving(from, rs, [] {});
    if (op == "forget") return all->forget(from, o["root"].s()), Json();
    if (op == "paths") return list(all->paths());
    if (op == "prune") return all->prune(), Json();
    if (op == "fits") return all->fits(p, int64_t(o["need"].num()), o["but"].s());
    if (op == "save") return all->save(), Json();
    if (op == "keepBatch") {
      const Json &b = o["b"];
      all->keepBatch(from, o["root"].s(), [&](Partials::Batch &x) {
        if (b.has("dir")) x.dir = b["dir"].s(), x.name = b["name"].s(), x.ctl = b["ctl"].yes(), x.files = b["files"].num(), x.bytes = b["bytes"].num(), x.peerName = b["peerName"].s();
        x.state = b["state"].s(), x.error = b["error"].s(), x.live = b["live"].yes(), x.moved = b["moved"].num(), x.filesDone = b["filesDone"].num();
        for (const auto &t : b["tops"].list()) x.tops->emplace_back(t.at(0).s(), t.at(1).s()), x.placed->push_back(t.at(1).s());
      });
      return {};
    }
    if (op == "batches") {
      Json::List l;
      for (const auto &b : all->batches()) l.push_back(Json::List{b->from, b->root, b->dir, double(b->tops->size()), list(*b->placed), b->name, b->state, b->error, b->filesDone, b->moved, b->live, double(b->at)});
      return l;
    }
    if (op == "dropBatch") return all->dropBatch(from, o["root"].s()), Json();
    return "what?";
  };
  lines(loop, [&](const std::string &line) {
    Json o;
    if (Json::parse(line, o)) std::cout << answer(o).text() << std::endl;
  });
}
