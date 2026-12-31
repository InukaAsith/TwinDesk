// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The senders (drop.cpp) for sending.js: an order a line, an answer a line; what they did meanwhile with "state".
#include "../drop.h"
#include "../crypto.h"
#include "../places.h"
#include "lines.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Disk disk(loop);
  Json set;
  Json::List sent, said;
  std::unique_ptr<Transfers> tx;
  std::unique_ptr<Outbox> box;
  std::unique_ptr<FileSenders> all;
  std::unique_ptr<TransferQueue> queue;
  FileSender *s = nullptr;
  FileDrop *pc = nullptr;
  FileSend *mac = nullptr;
  bool up = false;
  std::map<std::string, std::pair<Files::Bytes, Files::Done>> going; // fast files
  std::map<std::string, FileDrop::Drag> drags;
  FileSender::Fast fast;
  fast.usable = [&] { return set["fast"].yes(); };
  fast.resumable = [&] { return set["resume"].yes(); };
  fast.parallelFor = [&](int64_t size) { return !set["fast"].yes() ? 1 : size < 1024 * 1024 ? 5 : 2; };
  fast.send = [&](const std::string &id, const std::string &, int64_t size, Files::Bytes bytes, Files::Done done, const Json &rs) {
    going[id] = {std::move(bytes), std::move(done)};
    sent.push_back(Json{{"t", "fx"}, {"id", id}, {"size", size}, {"rs", rs["have"]}});
  };
  fast.cancel = [&](const std::string &id) {
    const auto x = going.find(id);
    if (x == going.end()) return;
    const auto done = std::move(x->second.second);
    going.erase(x);
    const FileError e{"Cancelled"};
    done(&e, "");
  };
  fast.endFields = [&](const std::string &) { return set["resume"].yes() ? Json{{"segs", 3}} : Json(); };
  const auto say = [&](Json m) { // a chunk by its hash: they'd be long lines
    if (m["t"].is("file.chunk")) m.set("data", toHex(sha256(m["data"].s())));
    sent.push_back(std::move(m));
    return true;
  };
  const auto stop = [&] { s = nullptr, pc = nullptr, mac = nullptr, queue = nullptr, all = nullptr, box = nullptr, tx = nullptr, going.clear(), drags.clear(); };
  const auto start = [&](const std::string &os) {
    stop();
    sent.clear(), said.clear();
    set = Json{{"allowed", true}};
    up = false;
    tx = std::make_unique<Transfers>(loop, Transfers::Hooks{});
    Outbox::Hooks o;
    o.peer = [&](const std::string &) { return up ? Outbox::Peer{"PC", "Pé"} : Outbox::Peer(); };
    o.hours = [&] { return set["hours"].num(24); };
    o.send = [&](const std::string &d, const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done) { all->hand(d, e, std::move(wanted), std::move(done)); };
    box = std::make_unique<Outbox>(loop, disk, "", o);
    all = std::make_unique<FileSenders>(FileSenders::Hooks{[] { return "PC"; }, {}});
    FileSender::Hooks h;
    h.send = [&](const Json &m) { return up && say(m); };
    h.connected = [&] { return up; };
    h.peer = [&] { return up ? Outbox::Peer{"PC", "Pé"} : Outbox::Peer(); };
    h.fast = [&] { return &fast; };
    h.behind = [&] { return set["behind"].yes(); };
    h.allowed = [&] { return set["allowed"].yes(); };
    h.batch = [&](const FileSender::Progress &b) { if (b.done) said.push_back(Json::List{"batch", b.name, b.kind, b.files, b.bytes, b.items, b.flick, b.ok}); };
    h.dragEnded = [&](const std::string &d) { said.push_back(Json::List{"drag", d}); };
    if (os == "mac") all->add("PC", std::make_unique<FileSend>(loop, disk, *tx, *box, "", h));
    else all->add("PC", std::make_unique<FileDrop>(loop, disk, *tx, *box, "", h));
    s = all->find("PC"), pc = dynamic_cast<FileDrop *>(s), mac = dynamic_cast<FileSend *>(s);
    TransferQueue::Hooks q;
    q.pause = [&](const std::string &b, const std::string &why) { all->pause(b, why); };
    q.cancel = [&](const std::string &b) { all->cancelBatch(b); };
    q.reorder = [&] { all->reorder(); };
    q.abandon = [&](const std::string &, const std::string &root) { all->abandon("PC", root); };
    q.connected = [](const std::string &) { return false; };
    queue = std::make_unique<TransferQueue>(*tx, *box, nullptr, q);
  };
  const auto items = [](const FileSender::Plan &p) {
    Json::List i, d, l;
    for (const auto &x : p.items) i.push_back(Json::List{x.name, x.dir, x.size});
    for (const auto &x : p.dirs) d.push_back(x);
    for (const auto &x : p.list) l.push_back(Json::List{x.path, x.rel, x.size});
    return Json::List{i, d, l, p.bytes};
  };
  const auto answer = [&](const Json &o) -> Json {
    const std::string op = o["op"].s(), &id = o["id"].s();
    std::vector<std::string> paths;
    for (const auto &p : o["paths"].list()) paths.push_back(p.s());
    if (op == "start") return start(o["os"].s()), Json();
    if (op == "stop") return stop(), Json();
    if (op == "set") return set.set(o["k"].s(), o["v"]), Json();
    if (op == "up") return up = true, (mac ? mac->opened() : void()), s->connected(), Json();
    if (op == "closed") return up = false, s->closed(), Json();
    if (op == "message") return s->message(o["m"]), Json();
    if (op == "plan") return o["mac"].yes() ? items(FileSend::planOf(paths)) : items(FileDrop::planOf(paths));
    if (op == "batch") return s->sendBatch(paths, o["kind"].s(), id, [&](const FileSender::Sent &x) { said.push_back(Json::List{"sent", x.name, x.files, x.bytes, x.items.size()}); }), Json();
    if (op == "send") return s->send(paths, [&](const std::string &how) { said.push_back(Json::List{"send", how}); }), Json();
    if (op == "drop") return pc->drop(paths, o["at"], o["release"].yes()), Json();
    if (op == "drag") {
      if (mac) mac->startDrag(FileSend::planOf(paths));
      else pc->prepareDrag(paths, [&](const FileDrop::Drag &d) { d.id.empty() ? said.push_back("no drag") : pc->begin(d); });
      return Json();
    }
    if (op == "cancelRelease") return pc->cancelRelease(), Json();
    if (op == "cancelDrag") return mac->cancelDrag(id, o["tell"].yes()), Json();
    if (op == "forgetDrag") return mac->forgetDrag(id), Json();
    if (op == "cancel") return s->cancel(), Json();
    if (op == "act") return queue->act(o["what"].s(), o["n"].num(-1) >= 0 ? queue->view().at(size_t(o["n"].num()))["id"].s() : ""), Json();
    if (op == "fx") {
      const auto x = going.find(id);
      if (x == going.end()) return false;
      if (o["n"].num() > 0) return x->second.first(int64_t(o["n"].num())), true;
      const auto done = std::move(x->second.second);
      going.erase(x);
      const FileError e{o["error"].s(), o["early"].yes()};
      return done(e.message.empty() ? nullptr : &e, o["sha"].s()), true;
    }
    if (op == "state") {
      Json::List live, over;
      for (const auto &t : tx->live()) {
        Json p = tx->progress(t.key);
        live.push_back(Json::List{t.key, t.dir, t.kind, t.peer, t.peerName, t.name, t.root, t.files, t.bytes, t.filesDone, t.bytesDone, p["moved"], p["now"]});
      }
      for (const auto &f : tx->finished) over.push_back(Json::List{f.name, f.files, f.bytes, f.moved, f.filesDone, f.state, f.error});
      return Json{{"sent", sent}, {"said", said}, {"view", s->view()}, {"live", live}, {"over", over}, {"queue", queue->view()}};
    }
    return "what?";
  };
  lines(loop, [&](const std::string &line) {
    Json o;
    if (Json::parse(line, o)) std::cout << answer(o).text() << std::endl;
  });
  stop();
}
