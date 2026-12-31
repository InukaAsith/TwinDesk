// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One computer that sends and takes files with several devices at once (filesmesh.cpp), for filesmesh.js: told what to do
// a line at a time, says what happened. meshmover.js is the JavaScript one behind the same words.
// meshmover <folder with key.pem, cert.pem> [no fx2]
#include "../crypto.h"
#include "../filesmesh.h"
#include "../net.h"
#include "lines.h"
#include <fstream>
#include <iostream>

using namespace td;

static std::string file(const std::string &p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), {});
}

struct Coming { // a file that was accepted
  std::string path;
  int64_t size = 0, got = 0, seq = 0;
  int slow = 0;
  bool taken = false;
};
struct Device {
  Json link, pairing, ctx;
};

int main(int argc, char **argv) {
  const std::string dir = argv[1], key = file(dir + "/key.pem"), cert = file(dir + "/cert.pem");
  const auto say = [](Json::List l) { std::cout << Json(std::move(l)).text() << std::endl; };
  Loop loop;
  {
    Disk disk(loop);
    Net net;
    std::unique_ptr<Fx2> fx2;
    if (argc < 3) fx2 = std::make_unique<Fx2>(loop, 2000, true), fx2->listen(key, cert);
    std::map<std::string, Device> devices;
    std::map<std::string, Coming> files; // by id, whoever sends them, as the receivers have them
    std::string selected;
    bool bytes = false;
    FilesMesh all(loop, disk, net, fx2.get());
    all.onFallback = [&](const std::string &a, const std::string &b, const std::string &why) { say({"fallback", a, b, why}); };
    all.active = [&] { bytes = true; };

    const auto deliver = [&](const std::string &s, const Json &m) {
      const auto x = files.find(m["id"].s());
      if (!m["t"].is("file.end") || x == files.end()) return say({"deliver", s, m});
      say({"end", s, x->first, double(x->second.got), sha256Hex(file(x->second.path)) == m["sha256"].s()});
      files.erase(x);
    };
    const auto ensure = [&](const std::string &s) -> FilesMesh::Session & {
      Files::Hooks h;
      h.session = [&, s]() -> std::optional<FilesSession> {
        const Device &d = devices[s];
        if (d.link.kind() == Json::Object) return FilesMesh::guest(FilesMesh::token(d.link), FilesMesh::fx2Port(d.link), "ip", d.pairing["address"].s(), d.pairing["port"].i(), d.pairing["fp"].s());
        if (d.ctx.kind() == Json::Object) return FilesMesh::host(d.ctx["fx"].s(), d.ctx["fx2"].i() > 0, "ip", d.ctx["address"].s());
        return {};
      };
      h.send = [&, s](const Json &m) { return say({"send", s, m}), true; };
      h.deliver = [&, s](const Json &m) { deliver(s, m); };
      h.chunk = [&, s](const std::string &id, int64_t seq, std::string &&d) {
        const auto x = files.find(id);
        if (x == files.end()) return say({"stray", s, id});
        Coming &f = x->second;
        if (seq != f.seq++ || f.taken) say({"wrong", s, id});
        std::ofstream(f.path, std::ios::binary | (seq ? std::ios::app : std::ios::trunc)).write(d.data(), std::streamsize(d.size()));
        f.got += int64_t(d.size());
      };
      h.randomHex = randomHex;
      return all.session(s, h, [&, s] { return devices[s].ctx["fx"].s(); });
    };

    WebServer web(loop, key, cert, 0);
    HttpServer http(loop, 5000, [&](const HttpServer::AskedPtr &a) { return all.request(a); }, &net);
    web.onHttp = [&](Handed &&x) { http.adopt(std::move(x)); };
    web.onSecure = [&] { all.warm(); };
    if (!web.listen(0)) return 1;
    say({"port", web.port()});

    lines(loop, [&](const std::string &line) {
      Json o;
      if (!Json::parse(line, o)) return;
      const std::string what = o["op"].s(), id = o["id"].s(), s = o.has("s") ? o["s"].s() : selected;
      const auto way = all.way([&, picked = !o.has("s"), s] { return picked ? selected : s; });
      if (what == "receivers") {
        all.pressure([&](const std::string &id, std::function<void()> go) {
          const auto x = files.find(id);
          return x != files.end() && x->second.slow && loop.after(x->second.slow, std::move(go));
        });
        FileReceiver r;
        r.target = [&](const std::string &id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply) {
          const auto x = files.find(id);
          if (x == files.end() || x->second.size != size || x->second.got || rs) return reply({});
          x->second.taken = true;
          reply({x->second.path, {}});
        };
        r.untarget = [&](const std::string &id) { files[id].taken = false, say({"untarget", "", id}); };
        r.progress = [&](const std::string &id, int64_t n) { files[id].got += n; };
        r.adopt = [&](const std::string &id) { say({"adopt", "", id, double(files[id].got)}), files.erase(id); };
        r.fail = [&](const std::string &id, const std::string &why) { say({"fail", "", id, why}), files.erase(id); };
        all.receiver(r);
      } else if (what == "link" || what == "ctx") {
        auto &x = ensure(s);
        Device &d = devices[s];
        if (what == "link") d.link = o["w"], d.pairing = o["pairing"];
        else d.ctx = o["w"];
        x.changed(d.link.kind() == Json::Object || d.ctx.kind() == Json::Object);
        say({what, s});
      } else if (what == "select") selected = s;
      else if (what == "wait") {
        all.warm(); // as a connection that comes in does: it stays a while longer
        if (!all.wait(1500, [&] { say({"wait", all.port()}); })) say({"wait", all.port()});
      } else if (what == "hello") say({"hello", all.hello()});
      else if (what == "read") say({"read", FilesMesh::token(o["w"]), FilesMesh::fx2Port(o["w"])});
      else if (what == "running") say({"running", fx2 && fx2->running()});
      else if (what == "bytes") say({"bytes", bytes}), bytes = false;
      else if (what == "accept") {
        Coming f;
        f.path = o["path"].s(), f.size = int64_t(o["size"].num()), f.slow = o["slow"].i();
        files[id] = f, say(Json::List{"accepted", id});
      } else if (what == "send") {
        const auto sent = std::make_shared<double>(0);
        way.send(id, o["path"].s(), int64_t(o["size"].num()), [=](int64_t n) { *sent += double(n); }, [=, &all](const FileError *e, const std::string &sha) {
          if (e) return say({"unsent", s, id, e->message, e->early});
          Json end{{"t", "file.end"}, {"id", id}, {"sha256", sha}};
          const Json more = all.way([s] { return s; }).endFields(id);
          for (const auto &[k, v] : more.map()) end.set(k, v);
          say({"sent", s, id, *sent, end});
        });
      } else if (what == "message") {
        if (!ensure(s).files().incoming(o["m"])) deliver(s, o["m"]);
      } else if (what == "cancel") way.cancel(id);
      else if (what == "state") {
        Json d = way.describe();
        if (d["last"].kind() == Json::Object) {
          Json l = d["last"];
          l.set("at", 0), d.set("last", l);
        }
        say({"state", d, way.usable(), way.resumable(), way.parallel(), way.parallelFor(100), way.parallelFor(1 << 20), way.endFields("none")});
      }
    });
  }
}
