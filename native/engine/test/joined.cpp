// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files whole: two devices of senders, receivers, outboxes and fast files, one of them the Mac or a PC at random, sending to
// each other at once. The link is cut, either app starts anew, things are paused, moved up, go the usual way. In the end
// every file has to be there once, byte for byte, with nothing half received left. As today a receiver that starts anew has
// forgotten which small files came, and leaves those it was writing; one whose link changes kind starts files over. joined-test <folder> [rounds] [seed]
#include "../crypto.h"
#include "../drop.h"
#include "../fx2.h"
#include "../identity.h"
#include "../net.h"
#include "../places.h"
#include "../posix.h"
#include "../receive.h"
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>

using namespace td;
namespace stdfs = std::filesystem;

static std::mt19937 dice;
static int rnd(int n) { return int(dice() % unsigned(n)); }
// A folder's own files, also where its path is too long for Windows' older ways.
static stdfs::path at(const std::string &p) {
#ifdef _WIN32
  return td::file::wide(p);
#else
  return stdfs::u8path(p);
#endif
}
static std::string all(const stdfs::path &p) {
  std::ifstream f(p, std::ios::binary);
  return std::string((std::istreambuf_iterator<char>(f)), {});
}

struct Device {
  Device(Loop &l, const Identity &i, std::string dir, bool host, Receive::Os os) : loop(l), me(i), dir(std::move(dir)), host(host), os(os) {
    for (const char *n : {"in", "home", "out"}) stdfs::create_directories(at(this->dir) / n);
    start();
  }
  ~Device() { stop(); }

  void start() {
    disk = std::make_unique<Disk>(loop);
    net = std::make_unique<Net>();
    fx2 = std::make_unique<Fx2>(loop, 200);
    if (host) fx2->listen(me.keyPem, me.certPem), fx2->need("test", true); // it runs from the start
    Files::Hooks f;
    f.session = [this] { return session; };
    f.send = [this](const Json &m) { return send(m); };
    f.deliver = [this](const Json &m) { got(m); };
    f.chunk = [this](const std::string &id, int64_t seq, std::string &&d) { recv->chunk(id, seq, std::move(d)); };
    f.randomHex = randomHex;
    files = std::make_unique<Files>(loop, *disk, *net, f, fx2.get());
    if (host) {
      web = std::make_unique<WebServer>(loop, me.keyPem, me.certPem, 0);
      http = std::make_unique<HttpServer>(loop, 5000, [this](const HttpServer::AskedPtr &a) { return files->request(a); }, net.get());
      web->onHttp = [this](Handed &&x) { http->adopt(std::move(x)); };
      if (!web->listen(0)) throw std::runtime_error("no port");
    }
    partials = std::make_unique<Partials>(loop, places::join(dir, "partials.json"), Partials::Hooks{[this] { return loop.now(); }, [](const std::string &) { return -1; }});
    tx = std::make_unique<Transfers>(loop, Transfers::Hooks{});
    const Outbox::Peer them{host ? "guest" : "host", "Pé"};
    const auto peer = [this, them] { return session ? them : Outbox::Peer(); };
    Outbox::Hooks o;
    o.hours = [] { return 24; };
    o.peer = [peer](const std::string &) { return peer(); };
    o.paired = [them] { return them; };
    o.send = [this](const std::string &d, const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done) { senders->hand(d, e, std::move(wanted), std::move(done)); };
    box = std::make_unique<Outbox>(loop, *disk, places::join(dir, "outbox.json"), o);
    fast = FileSender::fast(*files);
    FileSender::Hooks s;
    s.send = [this](const Json &m) { return send(m); };
    s.connected = [this] { return session.has_value(); };
    s.peer = peer;
    s.fast = [this] { return &fast; };
    s.behind = [] { return rnd(20) == 0; };
    s.batch = [this](const FileSender::Progress &p) { if (p.done) over++; };
    senders = std::make_unique<FileSenders>(FileSenders::Hooks{[] { return "x"; }, {}});
    if (os == Receive::Os::Mac) senders->add("x", std::make_unique<FileSend>(loop, *disk, *tx, *box, "", s));
    else senders->add("x", std::make_unique<FileDrop>(loop, *disk, *tx, *box, "", s));
    shared = std::make_unique<Receive::Shared>(loop, *disk, *partials, *tx);
    Receive::Hooks r;
    r.send = [this](const Json &m) { send(m); };
    r.accepts = [] { return true; };
    r.folder = [this] { return places::join(dir, "in"); };
    r.peer = [peer] { return Receive::Peer{peer().id, peer().name}; };
    r.connected = [this] { return session.has_value(); };
    recv = std::make_unique<Receive>(*shared, places::join(dir, os == Receive::Os::Mac ? "macshare-incoming" : "incoming"), r, os, places::join(dir, "home"));
    files->pressure([this](const std::string &id, std::function<void()> go) { return recv->pressure(id, std::move(go)); });
    files->receiver(recv->receiver());
    shared->clean(places::join(dir, "incoming"), places::join(dir, "in"));
    TransferQueue::Hooks q;
    q.pause = [this](const std::string &b, const std::string &why) { senders->pause(b, why); };
    q.cancel = [this](const std::string &b) { senders->cancelBatch(b); };
    q.reorder = [this] { senders->reorder(); };
    q.abandon = [this](const std::string &, const std::string &root) { senders->abandon("x", root); };
    q.connected = [this](const std::string &) { return session.has_value(); };
    q.ctl = [this](const std::string &, const std::string &root, const std::string &op) { recv->ctl(root, op); };
    q.cancelIn = [this](const std::string &, const std::string &root) { recv->cancelIn(root); };
    queue = std::make_unique<TransferQueue>(*tx, *box, partials.get(), q);
  }
  void stop() { // the app closes
    session.reset();
    queue = nullptr, senders = nullptr, recv = nullptr, shared = nullptr, box = nullptr, http = nullptr, web = nullptr, files = nullptr, fx2 = nullptr, net = nullptr, tx = nullptr, partials = nullptr, disk = nullptr;
  }
  void closed() {
    if (!session) return;
    session.reset(), run++;
    files->reset();
    senders->selected()->closed();
    recv->closed();
  }
  bool send(const Json &m) {
    if (!session) return false;
    Device *o = other;
    loop.post([o, m, r = o->run] { if (o->session && o->run == r && !o->files->incoming(m)) o->got(m); });
    return true;
  }
  void got(const Json &m) {
    const std::string &t = m["t"].s();
    if (t == "file.offer") recv->offer(m);
    else if (t == "file.chunk") recv->chunk(m);
    else if (t == "file.end") recv->end(m);
    else {
      if (t == "file.cancel") recv->cancel(m);
      senders->selected()->message(m);
    }
  }

  Loop &loop;
  const Identity &me;
  const std::string dir;
  const bool host;
  const Receive::Os os;
  Device *other = nullptr;
  std::optional<FilesSession> session;
  int run = 0, over = 0, anew = 0, asked = 0; // asked: picked, and not on the list yet
  FileSender::Fast fast;
  std::unique_ptr<Disk> disk;
  std::unique_ptr<Net> net;
  std::unique_ptr<Fx2> fx2;
  std::unique_ptr<Files> files;
  std::unique_ptr<WebServer> web;
  std::unique_ptr<HttpServer> http;
  std::unique_ptr<Partials> partials;
  std::unique_ptr<Transfers> tx;
  std::unique_ptr<Outbox> box;
  std::unique_ptr<FileSenders> senders;
  std::unique_ptr<Receive::Shared> shared;
  std::unique_ptr<Receive> recv;
  std::unique_ptr<TransferQueue> queue;
  std::map<std::string, std::string> named;
  std::multiset<std::string> sent; // what has to come: the files' hashes
};

int main(int argc, char **argv) {
  const auto whole = stdfs::absolute(stdfs::u8path(argv[1])).u8string();
  const std::string base(whole.begin(), whole.end());
  const int rounds = argc > 2 ? atoi(argv[2]) : 6, seed = argc > 3 ? atoi(argv[3]) : int(time(nullptr) % 1000000);
  const bool tell = getenv("TELL") != nullptr;
  int wrong = 0, count = 0, cuts = 0, starts = 0, resumed = 0, again = 0;
  Loop loop;
  const Identity id = Identity::load(stdfs::u8path(base));
  std::string deep; // every third round in a folder with a path of more than 260 letters
  for (int i = 0; i < 5; i++) deep += "/" + std::string(60, char('a' + i));
  for (int k = 0; k < rounds; k++) {
    dice.seed(unsigned(seed + k));
    const auto dir = [&](const char *n) { return places::join(base, "r" + std::to_string(k) + n + (k % 3 == 2 ? deep : "")); };
    const Receive::Os kinds[] = {Receive::Os::Windows, Receive::Os::Linux, Receive::Os::Mac};
    Device host(loop, id, dir("a"), true, kinds[rnd(3)]), guest(loop, id, dir("b"), false, kinds[rnd(3)]);
    host.other = &guest, guest.other = &host;
    Device *const both[] = {&host, &guest};
    int64_t end = loop.now() + 90000;
    int left = 30, quiet = 0;
    const bool mixed = getenv("MIX") ? atoi(getenv("MIX")) : rnd(2);
    const auto say = [&](const std::string &s) { if (tell) std::cerr << "[" << loop.now() % 100000 << "] " << s << std::endl; };
    const auto connect = [&] {
      if (host.session || (!mixed && !(host.fx2->port() && host.fx2->ready()))) return; // just started: without its ranges, as another kind of link
      const int way = mixed ? rnd(5) : 2;
      FilesSession s;
      s.host = true, s.token = randomHex(16), s.transport = way ? "ip" : "ble", s.address = "127.0.0.1", s.fx2 = way > 1; // 0: only the usual way, 1: an older app's fast files
      host.session = s;
      s.host = false, s.port = host.web->port(), s.fx2Port = host.fx2->port(), s.fp = id.fp;
      guest.session = s;
      say("connected " + std::to_string(way));
      for (auto *d : both) {
        d->run++;
        d->fx2->need("session", true);
        d->files->reset();
        if (auto *m = dynamic_cast<FileSend *>(d->senders->selected())) m->opened();
      }
      for (auto *d : both) d->senders->selected()->connected();
    };
    const auto cut = [&] { host.closed(), guest.closed(), cuts++; };
    int made = 0;
    const auto make = [&](Device &d) { // a few files and folders, each its own
      const auto top = at(d.dir) / "out" / std::to_string(made++);
      std::vector<std::string> paths;
      for (int n = 1 + rnd(3); n; n--) {
        const auto t = top / ("f" + std::to_string(n));
        const auto put = [&](const stdfs::path &p, size_t size) {
          stdfs::create_directories(p.parent_path());
          std::string b(size, 0);
          for (size_t i = 0; i + 4 <= size; i += 4) { const uint32_t v = dice(); memcpy(&b[i], &v, 4); }
          const std::string tag = std::to_string(k) + (d.host ? "a" : "b") + std::to_string(count++);
          b = tag + b;
          std::ofstream(p, std::ios::binary) << b;
          d.sent.insert(sha256Hex(b)), d.named[sha256Hex(b)] = p.lexically_relative(at(d.dir)).u8string();
        };
        if (rnd(3)) put(t, rnd(4) ? size_t(rnd(300000)) : size_t(20000000 + rnd(30000000)));
        else for (int m = 1 + rnd(30); m; m--) put((rnd(2) ? t / stdfs::u8path("sub é") : t) / ("x" + std::to_string(m)), size_t(rnd(60000)));
        paths.push_back(places::join(d.dir, t.lexically_relative(at(d.dir)).generic_u8string())); // as a person's click gives it
      }
      say((d.host ? "host sends " : "guest sends ") + std::to_string(paths.size()));
      d.asked++;
      d.senders->selected()->send(paths, [&d](const std::string &) { d.asked--; });
    };
    std::function<void()> step = [&] {
      if (loop.now() > end) return loop.stop();
      if (left > 0) {
        left--;
        Device &d = *both[rnd(2)];
        const int what = rnd(16);
        const Json view = d.queue->view();
        const auto &items = view.list();
        if (what < 5) make(d);
        else if (what < 7) connect();
        else if (what == 7) say("cut"), cut();
        else if (what == 8 && left > 2 && !d.asked) {
          say(d.host ? "host starts anew" : "guest starts anew"), starts++;
          cut(), d.stop(), d.start(), d.run++, d.anew++;
        } else if (what < 13 && !items.empty()) {
          const Json &i = items[size_t(rnd(int(items.size())))];
          const char *const ops[] = {"pause", "stop", "resume", "top", "up", "down"};
          const char *const op = ops[rnd(6)];
          say(std::string(d.host ? "host " : "guest ") + op + " " + i["id"].s());
          d.queue->act(op, i["id"].s());
          resumed++;
        }
        return void(loop.after(rnd(4) ? rnd(150) : rnd(900), step));
      }
      connect();
      bool still = false;
      for (auto *d : both) {
        for (const auto *e : d->box->all()) if (e->state == "paused" || e->state == "stopped" || e->state == "failed") { const std::string x = e->id; d->box->resume(x); still = true; break; }
        still = still || !d->box->all().empty() || !d->tx->live().empty();
      }
      quiet = still ? 0 : quiet + 1;
      if (quiet > 5) return loop.stop();
      loop.after(100, step);
    };
    loop.after(0, step);
    loop.run();
    const bool late = loop.now() > end;
    for (auto *d : both) {
      std::multiset<std::string> came;
      Device &o = *d->other;
      std::string extra;
      const bool forgot = mixed || o.anew;
      for (const auto &f : stdfs::recursive_directory_iterator(at(o.dir))) {
        if (!f.is_regular_file()) continue;
        const auto rel = f.path().lexically_relative(at(o.dir));
        if (rel.begin()->u8string() == "out") continue;
        const std::string h = sha256Hex(all(f.path()));
        if (rel.begin()->u8string() == "in" && d->sent.count(h)) came.insert(h);
        else if (forgot && f.path().extension() == ".macshare-part" && (mixed || (f.path().stem().extension() != ".log" && !stdfs::exists(stdfs::path(f.path()).replace_extension(".log.macshare-part"))))) again++;
        else if (f.path().extension() != ".json" && f.path().extension() != ".arrived") extra += " " + std::string(rel.u8string());
      }
      std::string bad;
      size_t lost = 0, twice = 0;
      for (const auto &h : d->sent) lost += !came.count(h), tell && !came.count(h) ? void(std::cerr << "lost " << d->named[h] << std::endl) : void(), twice += came.count(h) > 1;
      if (lost) bad += " " + std::to_string(lost) + " of " + std::to_string(d->sent.size()) + " didn't come";
      if (forgot) again += int(twice);
      else if (twice) bad += " " + std::to_string(twice) + " came twice";
      if (!extra.empty()) bad += " left:" + extra;
      if (bad.empty() && !late) continue;
      wrong++;
      std::cout << "FAIL round " << k << " (" << seed + k << "), from the " << (d->host ? "host" : "guest") << " (" << int(d->os) << "→" << int(o.os) << "):" << (late ? " never done" : "") << bad << std::endl;
      if (late) std::cout << "  its queue " << Json(d->queue->view()).text().substr(0, 900) << "\n  " << d->senders->selected()->view().text().substr(0, 900) << "\n  there " << o.recv->view().text().substr(0, 600) << std::endl;
    }
    for (auto *d : both) d->stop();
    std::error_code e;
    for (const char *n : {"a", "b"}) stdfs::remove_all(at(places::join(base, "r" + std::to_string(k) + n + (k % 3 == 2 ? deep.substr(0, 61) : ""))), e);
  }
  std::cout << "joined: " << rounds << " rounds from seed " << seed << ", " << count << " files, " << cuts << " cuts, " << starts << " new starts, " << resumed << " buttons, " << (wrong ? "some WRONG" : "every file came") << " (" << again << " again, or left by an app that closed)" << std::endl;
  return wrong ? 1 : 0;
}
