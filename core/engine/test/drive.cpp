// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// For drive.js: Drive's engine alone, or a computer with Drive and shared folders. drive engine | drive host <folder with key.pem, cert.pem>
#include "../crypto.h"
#include "../drivehost.h"
#include "../places.h"
#include "lines.h"
#include <atomic>
#include <iostream>

using namespace td;

static void say(const Json &m) { std::cout << m.text() << std::endl; }

static void engine(Loop &loop) {
  std::atomic<int64_t> clock{0};
  std::unique_ptr<Drive> d;
  std::map<int, Drive::Pull> pulls;
  int next = 0;
  bool refuse = false; // the Trash
  int gone = 0;
  lines(loop, [&](const std::string &line) {
    Json o;
    if (!Json::parse(line, o)) return;
    const Json &op = o["op"];
    if (o.has("now")) clock = int64_t(o["now"].num());
    const auto back = [q = o["q"]](Json v) { say(Json{{"q", q}, {"v", std::move(v)}}); };
    if (op.is("start")) {
      Drive::Hooks h;
      h.me = o["me"].s(), h.name = o["name"].s(), h.folder = o["dir"].s(), h.index = o["index"].s(), h.watch = false, h.platform = o["platform"].s();
      h.now = [&] { return clock.load(); };
      h.trash = [&, to = o["trash"].s()](const std::string &p, std::function<void(const std::string &)> done) { done(refuse ? "no Trash" : places::over(p, places::join(to, places::base(p) + "." + std::to_string(gone++)))); };
      d = std::make_unique<Drive>(loop, std::move(h));
      d->listen([](const std::vector<drive::Entry> &l, const Drive::Range &r, int from, const std::set<std::string> &known) {
        Json e = Json::List{}, k = Json::List{};
        for (const auto &x : l) e.push(x.json());
        for (const auto &x : known) k.push(x);
        say(Json{{"changed", e}, {"from", r.from}, {"to", r.to}, {"by", from}, {"known", k}});
      });
      d->start([back](const std::string &why) { back(why); });
    } else if (op.is("stop")) d.reset(), pulls.clear(), back(true);
    else if (op.is("refuse")) refuse = o["on"].yes(), back(true);
    else if (op.is("scan")) d->scan([back] { back(true); });
    else if (op.is("merge")) d->merge(o["entries"], o["peer"].s(), 7, [&, back](Drive::Merged m) {
      Json l = Json::List{};
      for (const auto &p : m.pulls) {
        pulls[++next] = p;
        l.push(Json{{"n", next}, {"p", p.p}, {"h", p.h}, {"s", p.s}, {"m", p.m}, {"entry", p.entry.json()}, {"expect", p.expect ? Json{{"s", p.expectS}, {"m", p.expectM}} : Json()}, {"echo", p.echo}});
      }
      back(Json{{"pulls", l}, {"deferred", m.deferred}});
    });
    else if (op.is("adopt")) {
      const std::string tmp = d->temp();
      places::create(tmp, o["text"].s());
      d->adopt(pulls[o["n"].i()], tmp, [back, tmp](bool ok) { back(Json{{"ok", ok}, {"left", places::taken(tmp)}}); });
    } else if (op.is("release")) d->release(pulls[o["n"].i()]), back(true);
    else if (op.is("open")) {
      int64_t size = -1;
      const bool ok = !d->open(o["p"].s(), o["h"].s(), size).empty();
      back(ok ? Json(size) : Json());
    } else if (op.is("look")) {
      Json l = Json::List{};
      for (const auto &e : d->entries(o.has("since") ? int64_t(o["since"].num()) : -1)) l.push(e.json());
      const auto s = d->status();
      back(Json{{"entries", l}, {"n", d->cursor().n}, {"status", Json{{"state", s.state}, {"files", s.files}, {"bytes", s.bytes}, {"skipped", s.skipped}, {"conflicts", s.conflicts}, {"lastSync", s.lastSync}}}});
    } else if (op.is("pure")) {
      drive::Entry a;
      Json r = Json::List{};
      for (const Json &x : o["rels"].list()) r.push(Json::List{drive::cleanRel(x), drive::holdable(x.s(), true), drive::conflictName(x.s(), o["who"].s(), int64_t(o["t"].num())), folders::safeName(x.s())});
      Json e = Json::List{};
      for (const Json &x : o["entries"].list()) e.push(drive::cleanEntry(x, a) ? a.json() : Json());
      back(Json{{"rels", r}, {"entries", e}, {"folders", folders::clean(o["folders"])}, {"serve", folders::forDevice(Json{{"folders", o["folders"]}}, "a", o["home"].s())}});
    }
  });
}

static void host(Loop &loop, const std::string &dir) {
  Disk disk(loop);
  Net net;
  std::unique_ptr<DriveHost> d;
  Json settings;
  std::map<std::string, Json> sessions;
  std::vector<std::string> there;
  int gone = 0;
  WebServer web(loop, places::read(dir + "/key.pem"), places::read(dir + "/cert.pem"), 0);
  HttpServer http(loop, 5000, [&](const HttpServer::AskedPtr &a) { return d && d->request(a); }, &net);
  web.onHttp = [&](Handed &&x) { http.adopt(std::move(x)); };
  if (!web.listen(0)) return;
  say(Json{{"port", web.port()}});
  lines(loop, [&](const std::string &line) {
    Json o;
    if (!Json::parse(line, o)) return;
    const Json &op = o["op"];
    const std::string id = o["id"].s();
    if (op.is("start")) {
      settings = o["settings"];
      DriveHost::Hooks h;
      h.me = h.name = id, h.home = o["home"].s(), h.data = o["data"].s();
      h.settings = [&] { return settings; };
      h.save = [&](const Json &s) { settings = s; };
      h.trash = [&, to = o["trash"].s()](const std::string &p, std::function<void(const std::string &)> done) { done(places::over(p, places::join(to, places::base(p) + "." + std::to_string(gone++)))); };
      h.send = [](const std::string &to, const Json &m) { return say(Json{{"to", to}, {"m", m}}), true; };
      h.session = [&](const std::string &id) -> std::optional<FilesSession> {
        const auto x = sessions.find(id);
        if (x == sessions.end()) return {};
        const Json &j = x->second;
        FilesSession s;
        s.host = j["host"].yes(), s.token = j["token"].s(), s.transport = j["transport"].s(), s.address = j["address"].s(), s.port = j["port"].i(), s.fp = j["fp"].s();
        return s;
      };
      h.peerName = [](const std::string &id) { return id; };
      h.computer = [](const std::string &id) { return id != "phone"; };
      h.connected = [&] { return there; };
      h.devices = [&] {
        std::vector<DriveHost::Device> l;
        for (const auto &x : there) l.push_back({x, x, x == "phone" ? "android" : "linux", true});
        return l;
      };
      h.stableMs = 300, h.heldMs = 300, h.log = [](const std::string &l) { say(Json{{"log", l}}); };
      d = std::make_unique<DriveHost>(loop, disk, net, std::move(h));
    } else if (!d) return; // closed: what was still on its way to it
    else if (op.is("stop")) d.reset(), say(Json{{"q", o["q"]}, {"v", settings}});
    else if (op.is("up")) sessions[id] = o["s"], there.push_back(id), d->up(id);
    else if (op.is("down")) sessions.erase(id), there.erase(std::remove(there.begin(), there.end(), id), there.end()), d->down(id);
    else if (op.is("msg")) d->message(id, o["m"]);
    else if (op.is("on")) d->setOn(o["on"].yes());
    else if (op.is("folder")) d->setFolder(o["path"].s());
    else if (op.is("action")) d->action(o["name"].s(), o["a"]);
    else if (op.is("view")) say(Json{{"q", o["q"]}, {"v", Json{{"drive", d->view()}, {"folders", d->foldersView()}}}});
  });
}

int main(int argc, char **argv) {
  Loop loop;
  argc > 2 ? host(loop, argv[2]) : engine(loop);
}
