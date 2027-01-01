// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// dragin.cpp and fm.cpp for dragin.js: an order a line, an answer a line; what they did meanwhile with "state".
#include "../crypto.h"
#include "../dragin.h"
#include "../fm.h"
#include "../places.h"
#include "lines.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Disk disk(loop);
  std::unique_ptr<DragIn> d;
  std::unique_ptr<FileManager> fm;
  FileReceiver fx;
  Json set;
  Json::List sent, said, told;
  std::string dir;
  int went = 0;
  const auto list = [](const std::vector<std::string> &l) {
    Json::List o;
    for (const auto &x : l) o.push_back(x);
    return Json(o);
  };
  const auto start = [&](const Json &o) {
    const bool windows = o["os"].is("windows");
    d = nullptr;
    set = Json{{"accepts", true}, {"edge", true}, {"driven", true}};
    sent.clear(), said.clear();
    dir = o["dir"].s();
    DragIn::Hooks h;
    h.send = [&](const Json &m) { sent.push_back(m); };
    h.accepts = [&] { return set["accepts"].yes(); };
    h.edge = [&] { return set["edge"].yes(); };
    h.driven = [&] { return set["driven"].yes(); };
    h.under = [&](std::function<void(std::string, bool)> go) { loop.after(5, [go, f = set["under"].s(), t = set["desktop"].yes()] { go(f, t); }); };
    h.changed = [] {};
    h.log = [&](const std::string &l) { said.push_back(Json::List{"log", l}); };
    h.helper = [&](const char *cmd, const Json &m) { said.push_back(Json::List{cmd, m}); };
    h.pasted = [&](const DragIn::Pasted &p) { said.push_back(Json::List{"pasted", p.batch, p.files, p.count, p.ok}); };
    h.folder = [&] { return places::join(dir, "in"); };
    h.popup = [&](const std::string &n) { said.push_back(Json::List{"popup", n}); };
    h.show = [&](const std::vector<std::string> &l) { said.push_back(Json::List{"show", list(l)}); };
    d = std::make_unique<DragIn>(loop, disk, places::join(dir, "drag"), h, windows ? DragIn::Os::Windows : DragIn::Os::Linux);
    fx = either([&](const std::string &id) { return d->has(id); }, d->receiver(), FileReceiver{[](const std::string &, int64_t, bool, std::function<void(Ranges::Target)> reply) { reply({}); }, [](const std::string &) {}, [](const std::string &, const std::vector<int> &) {},
                                                                                               [](const std::string &, int64_t) {}, [](const std::string &) {}, [](const std::string &, const std::string &) {}});
  };
  const auto answer = [&](const Json &o) -> Json {
    const std::string op = o["op"].s(), &id = o["id"].s();
    const Json &m = o["m"];
    if (op == "start") return start(o), Json();
    if (op == "stop") return d = nullptr, Json();
    if (op == "clean") return DragIn::clean(disk, places::join(o["dir"].s(), "drag")), Json();
    if (op == "state") return Json{{"sent", sent}, {"said", said}, {"view", d->view()}, {"dragging", d->dragging()}, {"went", went}};
    if (op == "set") return set.set(o["k"].s(), o["v"]), Json();
    if (op == "drag") return d->start(m), Json();
    if (op == "dragCancel") return d->cancelled(m), Json();
    if (op == "offer") return d->mine(m) ? (d->offer(m), Json(true)) : Json(false);
    if (op == "chunk") return d->chunk(m), Json();
    if (op == "bytes") return d->chunk(id, int64_t(o["seq"].num()), std::string(size_t(o["n"].num()), char(o["c"].i()))), Json();
    if (op == "pressure") return d->pressure(id, [&] { went++; });
    if (op == "end") return d->end(m), Json();
    if (op == "cancel") return d->cancel(m), Json();
    if (op == "closed") return d->closed(), Json();
    if (op == "target") return fx.target(id, int64_t(o["size"].num()), o["rs"].yes(), [&, id](const Ranges::Target &t) { told.push_back(Json{{"id", id}, {"path", t.path}}); }), Json();
    if (op == "told") return std::exchange(told, {});
    if (op == "untarget") return fx.untarget(id), Json();
    if (op == "moved") return fx.progress(id, int64_t(o["n"].num())), Json();
    if (op == "adopt") return fx.adopt(id), Json();
    if (op == "fail") return fx.fail(id, o["why"].s()), Json();
    if (op == "expectHome") return d->expectHome(), Json();
    if (op == "release") return d->release(), Json();
    if (op == "home") return d->home(), Json();
    if (op == "helper") return d->helperSaid(o["name"].s(), m), Json();
    if (op == "helperGone") return d->helperGone(), Json();
    if (op == "paste") return d->startPaste(o["batch"].s(), m, o["dir"].s());
    // ---- fm
    if (op == "fm") {
      set = o;
      FileManager::Hooks h;
      h.x11 = [&] { return set["x11"].yes(); };
      h.helper = [&](const char *cmd, std::function<void(const Json &)> fn) {
        said.push_back(Json::List{"helper", cmd});
        loop.post([fn, w = set["window"]] { fn(w); });
      };
      h.reveal = [&](const std::string &p) { said.push_back(Json::List{"reveal", p}); };
      said.clear();
      fm = std::make_unique<FileManager>(loop, o["desktop"].s(), h);
      return Json();
    }
    if (op == "look") {
      const auto got = [&](const FileManager::Window &w) { told.push_back(w.there ? Json{{"app", w.app}, {"title", w.title}, {"fm", w.manager}, {"desktop", w.desktop}, {"folder", w.folder}} : Json()); };
      return o["at"].yes() ? fm->at(got) : fm->front(got), Json();
    }
    if (op == "show") {
      std::vector<std::string> l;
      for (const Json &x : o["paths"].list()) l.push_back(x.s());
      return fm->show(l), Json();
    }
    if (op == "said") return said;
    return "what?";
  };
  lines(loop, [&](const std::string &line) {
    Json o;
    if (Json::parse(line, o)) std::cout << answer(o).text() << std::endl;
  });
  d = nullptr, fm = nullptr;
}
