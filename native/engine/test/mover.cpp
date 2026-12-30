// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One computer that sends and takes files in C++ (files.cpp, fx2.cpp), for files.js: told what to do a line at a time,
// says what happened. mover.js is the JavaScript one behind the same words. mover <folder with key.pem, cert.pem> [no fx2]
#include "../crypto.h"
#include "../fx2.h"
#include <atomic>
#include <chrono>
#include <ctime>
#include <fcntl.h>
#include <fstream>
#include <iostream>
#include <unistd.h>

using namespace td;

static std::string file(const std::string &p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), {});
}

struct Coming { // a file that was accepted
  std::string path, sha;
  int64_t size = 0, got = 0, seq = 0;
  double slow = 0;
  bool taken = false, late = false, sink = false; // sink: only counted
  Json rs;
  std::ofstream out;
};

int main(int argc, char **argv) {
  const std::string dir = argv[1], key = file(dir + "/key.pem"), cert = file(dir + "/cert.pem");
  const auto say = [](Json::List l) { std::cout << Json(std::move(l)).text() << std::endl; };
  Loop loop;
  std::atomic<int64_t> longest{0};
  {
    Disk disk(loop);
    Net net;
    std::unique_ptr<Fx2> fx2;
    if (argc < 3) fx2 = std::make_unique<Fx2>(loop, 200), fx2->listen(key, cert);
    std::optional<FilesSession> session;
    std::map<std::string, Coming> files;
    bool mute = false;
    Files::Hooks h;
    h.session = [&] { return session; };
    h.send = [&](const Json &m) { return mute ? false : (say({"send", m}), true); };
    h.deliver = [&](const Json &m) {
      const auto x = files.find(m["id"].s());
      if (!m["t"].is("file.end") || x == files.end()) return say({"deliver", m});
      if (x->second.sink) return say({"end", x->first, double(x->second.got), true}), void(files.erase(x));
      x->second.out.close();
      say({"end", x->first, double(x->second.got), sha256Hex(file(x->second.path)) == m["sha256"].s()});
      files.erase(x);
    };
    h.chunk = [&](const std::string &id, int64_t seq, std::string &&d) {
      const auto x = files.find(id);
      if (x == files.end()) return say({"stray", id});
      Coming &f = x->second;
      if (seq != f.seq++ || f.taken) say({"wrong", id});
      f.got += int64_t(d.size());
      if (f.sink) return;
      if (!f.out.is_open()) f.out.open(f.path, std::ios::binary);
      f.out.write(d.data(), std::streamsize(d.size()));
    };
    h.fallback = [&](const std::string &a, const std::string &b, const std::string &why) { say({"fallback", a, b, why}); };
    h.randomHex = randomHex;
    Files fx(loop, disk, net, h, fx2.get());
    fx.pressure([&](const std::string &id, std::function<void()> go) {
      const auto x = files.find(id);
      return x != files.end() && x->second.slow > 0 && loop.after(int(x->second.slow), std::move(go));
    });
    FileReceiver r;
    r.target = [&](const std::string &id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply) {
      const auto x = files.find(id);
      if (x == files.end() || x->second.size != size || x->second.got || (x->second.rs.kind() != Json::Null) != rs) return reply({});
      x->second.taken = true;
      const Ranges::Target t{x->second.path, x->second.rs};
      if (x->second.late) loop.after(50, [=] { reply(t); });
      else reply(t);
    };
    r.untarget = [&](const std::string &id) { files[id].taken = false, say({"untarget", id}); };
    r.bad = [&](const std::string &id, const std::vector<int> &l) {
      Json::List o;
      for (const int i : l) o.push_back(i);
      say({"bad", id, o});
    };
    r.progress = [&](const std::string &id, int64_t n) { files[id].got += n; };
    r.adopt = [&](const std::string &id) { say({"adopt", id, double(files[id].got)}), files.erase(id); };
    r.fail = [&](const std::string &id, const std::string &why) { say({"fail", id, why}), files.erase(id); };
    fx.receiver(r);

    WebServer web(loop, key, cert, 0);
    HttpServer http(loop, 5000, [&](const HttpServer::AskedPtr &a) { return fx.request(a); }, &net);
    web.onHttp = [&](Handed &&x) { http.adopt(std::move(x)); };
    if (!web.listen(0)) return 1;
    say({"port", web.port()});

    const auto op = [&](const Json &o) {
      const std::string what = o["op"].s(), id = o["id"].s();
      if (what == "session") {
        const Json &s = o["s"];
        if (s.kind() == Json::Object) {
          session.emplace();
          session->host = s["host"].yes(), session->token = s["token"].s(), session->transport = s["transport"].s(), session->address = s["address"].s();
          session->fx2 = s["fx2"].yes(), session->plainToken = s["plainToken"].s();
          session->port = s["port"].i(), session->fx2Port = s["fx2Port"].i(), session->fp = s["fp"].s();
          session->plain = Files::parsePlain(s);
        } else session.reset();
        if (fx2) fx2->need("session", session.has_value());
        fx.reset();
        say({"session"});
      } else if (what == "ready") {
        if (!fx2 || !fx2->whenReady(5000, [&](bool) { say({"ready", fx2->port(), fx2->plainPort()}); })) say({"ready", fx2 ? fx2->port() : 0, fx2 ? fx2->plainPort() : 0});
      } else if (what == "running") say({"running", fx2 && fx2->running()});
      else if (what == "accept") {
        Coming f;
        f.path = o["path"].s(), f.size = int64_t(o["size"].num()), f.slow = o["slow"].num(), f.rs = o["rs"], f.late = o["late"].yes(), f.sink = o["sink"].yes();
        files[id] = std::move(f), say(Json::List{"accepted", id});
      } else if (what == "send") {
        const auto sent = std::make_shared<double>(0);
        fx.send(id, o["path"].s(), int64_t(o["size"].num()), [=](int64_t n) { *sent += double(n); }, [=, &fx](const FileError *e, const std::string &sha) {
          if (e) return say({"unsent", id, e->message, e->early});
          Json end{{"t", "file.end"}, {"id", id}, {"sha256", sha}};
          const Json more = fx.endFields(id);
          for (const auto &[k, v] : more.map()) end.set(k, v);
          say({"sent", id, *sent, end});
        }, o["rs"]);
      } else if (what == "message") {
        if (!fx.incoming(o["m"])) h.deliver(o["m"]);
      } else if (what == "cancel") fx.cancel(id);
      else if (what == "load") { // since it was asked last: the main thread's work and everyone's, in ms, and the longest something posted waited
        const auto spent = [](clockid_t c) {
          timespec t{};
          clock_gettime(c, &t);
          return double(t.tv_sec) * 1000 + double(t.tv_nsec) / 1e6;
        };
        static double mine = 0, all = 0;
        const double m = spent(CLOCK_THREAD_CPUTIME_ID), a = spent(CLOCK_PROCESS_CPUTIME_ID);
        say({"load", m - mine, a - all, double(longest.exchange(0)) / 1000});
        mine = m, all = a;
      }
      else if (what == "reset") fx.reset();
      else if (what == "mute") mute = o["on"].yes();
      else if (what == "plain") fx.setPlain(o["on"].yes());
      else if (what == "offer") {
        std::string token;
        const Json w = fx.plainOffer(true, o["wanted"].yes(), token);
        say({"offer", w, token});
        if (session) session->plainToken = token;
      } else if (what == "state") {
        Json d = fx.describe();
        if (d["last"].kind() == Json::Object) {
          Json l = d["last"];
          l.set("at", 0), d.set("last", l);
        }
        say({"state", d, fx.usable(), fx.usable2(), fx.resumable(), fx.parallel(), fx.parallelFor(100), fx.parallelFor(1 << 20)});
      }
    };
    std::atomic<bool> over{false};
    std::thread knocks([&] { // every 2 ms, as the pointer would
      while (!over) {
        loop.post([&, at = std::chrono::steady_clock::now()] { longest = std::max<int64_t>(longest, std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - at).count()); });
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
      }
    });
    std::string in;
    fcntl(0, F_SETFL, O_NONBLOCK);
    loop.watch(0, false, [&](bool, bool) {
      char b[65536];
      const ssize_t n = read(0, b, sizeof b);
      if (n == 0) return loop.stop();
      if (n > 0) in.append(b, size_t(n));
      for (size_t e; (e = in.find('\n')) != std::string::npos; in.erase(0, e + 1)) {
        Json o;
        if (Json::parse(std::string_view(in).substr(0, e), o)) op(o);
      }
    });
    loop.run();
    over = true, knocks.join();
  }
}
