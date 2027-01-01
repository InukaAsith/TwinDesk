// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The receiver (receive.cpp) for receive.js: an order a line, an answer a line; what it did meanwhile with "state".
#include "../receive.h"
#include "lines.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Disk disk(loop);
  std::unique_ptr<Partials> partials;
  std::unique_ptr<Transfers> tx;
  std::unique_ptr<Receive::Shared> shared;
  std::unique_ptr<Receive> r;
  FileReceiver fx;
  Json set{{"accepts", true}};
  Json::List sent, said;
  bool up = true;
  double conn = 1;
  std::string os, dir;
  int went = 0;
  const auto list = [](const std::vector<std::string> &l) {
    Json::List o;
    for (const auto &x : l) o.push_back(x);
    return Json(o);
  };
  const auto ended = [&](const char *what) {
    return [&, what](const Receive::Ended &e) { said.push_back(Json::List{what, e.batch, e.kind, e.to, e.flick, e.ok, e.files, e.count, list(e.placed)}); };
  };
  const auto start = [&](const Json &o) {
    r = nullptr, shared = nullptr, tx = nullptr, partials = nullptr;
    os = o["os"].s(), dir = o["dir"].s();
    set = Json{{"accepts", true}};
    sent.clear(), said.clear();
    up = true;
    partials = std::make_unique<Partials>(loop, places::join(dir, "partials.json"), Partials::Hooks{[&] { return loop.now(); }, [&](const std::string &) { return set.has("room") ? int64_t(set["room"].num()) : -1; }});
    tx = std::make_unique<Transfers>(loop, Transfers::Hooks{});
    shared = std::make_unique<Receive::Shared>(loop, disk, *partials, *tx);
    Receive::Hooks h;
    h.send = [&](const Json &m) { sent.push_back(m); };
    h.accepts = [&] { return set["accepts"].yes(); };
    h.folder = [&] { return places::join(dir, "in"); };
    h.peer = [&] { return Receive::Peer{os == "mac" && !up ? "" : "PC", os == "mac" && !up ? "" : "Pé"}; };
    h.connected = [&] { return up; };
    h.relayDir = [&](const std::string &to, const std::string &batch) { return to == "phone" ? places::join(dir, "relay-" + batch) : ""; };
    h.batch = ended("batch"), h.backup = ended("backup");
    h.show = [&](const std::vector<std::string> &l, bool pasted) { said.push_back(Json::List{"show", list(l), pasted}); };
    h.reveal = [&] { return set["reveal"].yes(); };
    h.clipReceived = [&] { return set["clip"].yes(); };
    h.toClipboard = [&](const std::vector<std::string> &l) { said.push_back(Json::List{"clip", list(l)}); };
    h.under = [&](std::function<void(std::string)> go) { go(set["under"].s()); };
    h.point = [&](const Json &, std::function<void(std::string)> go) { loop.post([go, d = places::join(dir, "point")] { go(d); }); };
    h.flickOpen = [&] { return set["flick"].yes(); };
    h.front = [&](std::function<void(Receive::Front)> go) { go({set["front"].s(), set["app"]}); };
    h.into = [&](const std::vector<std::string> &l, const Json &app) { said.push_back(Json::List{"into", list(l), app}); };
    if (os == "windows") h.flickShow = [&](const std::string &d, const std::vector<std::string> &l) { said.push_back(Json::List{"flickShow", d, list(l)}); }; // the others have none (filebox.cpp), as today's
    h.dragPath = [&](const Json &m) { return m["rel"].kind() == Json::String ? places::join(places::join(dir, "drag"), m["rel"].s()) : ""; };
    h.dragArrived = [&](const Json &f, bool ok) { said.push_back(Json::List{"arrived", f["id"], ok}); };
    h.open = [&](uint64_t c) { return up && double(c) == conn; };
    r = std::make_unique<Receive>(*shared, places::join(dir, os == "mac" ? "macshare-incoming" : "incoming"), h, os == "windows" ? Receive::Os::Windows : os == "mac" ? Receive::Os::Mac : Receive::Os::Linux, places::join(dir, "home"));
    fx = r->receiver();
  };
  const auto state = [&] {
    Json::List live, over, recent;
    for (const auto &t : tx->live()) {
      const Json p = tx->progress(t.key);
      live.push_back(Json::List{t.key, t.dir, t.kind, t.peer, t.peerName, t.name, t.root, t.ctl, t.files, t.bytes, t.filesDone, t.bytesDone, p["moved"], p["now"]});
    }
    for (const auto &f : tx->finished) over.push_back(Json::List{f.dir, f.peer, f.peerName, f.name, f.files, f.bytes, f.moved, f.filesDone, f.state, f.error, f.path});
    for (const auto &x : r->recent()) recent.push_back(Json::List{Receive::shown(x, os == "windows" ? Receive::Os::Windows : os == "mac" ? Receive::Os::Mac : Receive::Os::Linux), list(x.all)});
    partials->save();
    return Json{{"sent", sent}, {"said", said}, {"view", r->view()}, {"recent", recent}, {"live", live}, {"over", over}, {"busy", r->busy()}, {"went", went}};
  };
  const auto answer = [&](const Json &o) -> Json {
    const std::string op = o["op"].s(), &id = o["id"].s(), &batch = o["batch"].s();
    const Json &m = o["m"];
    if (op == "start") return start(o), Json();
    if (op == "stop") return r = nullptr, shared = nullptr, tx = nullptr, partials = nullptr, Json();
    if (op == "state") return state();
    if (op == "set") return set.set(o["k"].s(), o["v"]), Json();
    if (op == "offer") return r->offer(m, {up ? uint64_t(conn) : 0, "PC"}), Json();
    if (op == "chunk") return r->chunk(m), Json();
    if (op == "bytes") return r->chunk(id, int64_t(o["seq"].num()), std::string(size_t(o["n"].num()), char(o["c"].i()))), Json();
    if (op == "pressure") return r->pressure(id, [&] { went++; });
    if (op == "end") return r->end(m), Json();
    if (op == "cancel") return r->cancel(m), Json();
    if (op == "closed") return up = false, r->asked.release(uint64_t(conn)), r->closed(), Json();
    if (op == "open") return up = true, conn++, Json();
    if (op == "target") {
      Json got;
      fx.target(id, int64_t(o["size"].num()), o["rs"].yes(), [&](const Ranges::Target &t) { if (!t.path.empty()) got = Json{{"path", t.path}, {"rs", t.rs}}; });
      return got;
    }
    if (op == "untarget") return fx.untarget(id), Json();
    if (op == "moved") return fx.progress(id, int64_t(o["n"].num())), Json();
    if (op == "adopt") return fx.adopt(id), Json();
    if (op == "fail") return fx.fail(id, o["why"].s()), Json();
    if (op == "release") return r->release(), Json();
    if (op == "arm") return r->armDrag(), Json();
    if (op == "cancelDrag") return r->cancelDrag(), Json();
    if (op == "abortDrag") return r->abortDrag(id), Json();
    if (op == "asked") return os == "mac" ? void(r->asked.grant({uint64_t(conn), "PC"})) : r->askedSends(), Json();
    if (op == "expect") {
      Receive::Expect e;
      e.dir = o["dir"].s(), e.bytes = o["bytes"].num(), e.quiet = o["quiet"].yes(), e.backup = o["backup"].yes();
      if (o["on"].yes()) e.on = ended("on");
      return r->expect(batch, e), Json();
    }
    if (op == "progress") return r->progress(batch);
    if (op == "stopBatch") return r->stopBatch(batch), Json();
    if (op == "cancelIn") return r->cancelIn(id), Json();
    if (op == "clearRecent") return r->clearRecent(), Json();
    if (op == "reveal") return r->reveal(o["n"].i()), Json();
    if (op == "flickOff") return shared->flickOff = o["on"].yes(), Json();
    return "what?";
  };
  lines(loop, [&](const std::string &line) {
    Json o;
    if (Json::parse(line, o)) std::cout << answer(o).text() << std::endl;
  });
  r = nullptr;
}
