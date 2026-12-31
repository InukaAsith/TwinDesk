// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{iosusb,phonerelay,androidrelay,iosmesh}.cpp for iosmesh.js: a step a line in, what they did out. With an argument: a picture over real
// connections, there and here.
#include "../androidrelay.h"
#include "../iosmesh.h"
#include "hand.h"
#include "../crypto.h"
#include <iostream>

using namespace td;

namespace {
Json said = Json::List{}, env;
void say(Json::List l) { said.push(Json(std::move(l))); }

void fromHex(const std::string &h, std::string &o) {
  for (size_t k = 0; k + 1 < h.size(); k += 2) o += char(std::stoi(h.substr(k, 2), nullptr, 16));
}

struct One final : IosRun::One {
  explicit One(int id) : id(id) {}
  void write(std::string b) override { if (!shut && !over) say({"in", id, b}); }
  void letGo() override { if (!std::exchange(shut, true) && !over) say({"shut", id}); }
  void end() override { if (!over) say({"kill", id}); }
  const int id;
  IosRun::Heard heard;
  bool shut = false, over = false;
};
struct Http { // one request, or an answer of ours
  bool gone = false, picture = false, ended = false;
  size_t queued = 0;
  RelayNet::Got got;
  std::function<void(bool)> over;
};
struct Out final : RelayNet::Out {
  int id;
  std::shared_ptr<Http> h;
  Out(int id, std::shared_ptr<Http> h) : id(id), h(std::move(h)) {}
  void write(std::string b) override { if (!h->gone && !b.empty()) say({"w", id, toHex(b)}); }
  size_t waiting() const override { return h->queued; }
  void finish() override { if (!std::exchange(h->gone, true)) say({"fin", id}); }
};
struct Phone final : PhoneShow { // a scrcpy session
  Phone(int id, PhoneViews::ShowHooks h, ShowTo to) : id_(id), h(std::move(h)), to(std::move(to)) {}
  void start(std::function<void(const Scrcpy::Why *)> d) override { done = std::move(d); }
  void stop() override { say({"s", id_, "stop"}), close("stopped"); }
  bool closed() const override { return closed_; }
  void close(const std::string &why) { if (!std::exchange(closed_, true)) h.closed({why, "", Json()}); }
  void op(const char *what, Json::List a) { say({"s", id_, what, Json(std::move(a))}); }
  void touch(int a, int64_t p, double x, double y, double w, double t, double pr, int, int) override { op("touch", {a, int(p), x, y, w, t, pr}); }
  void mouse(int, double, double, double, double, int, int) override {}
  void scroll(double x, double y, double w, double t, double hs, double vs, int) override { op("scroll", {x, y, w, t, hs, vs}); }
  void key(int a, double k, double m, const std::string &) override { op("key", {a, k, m}); }
  void press(int, int, int, int) override {}
  void button(int k) override { op("tap", {k}); }
  void backOrScreenOn(int a) override { op("back", {a}); }
  void setDisplayPower(bool on) override { op("power", {on}); }
  void simple(int t) override { op("simple", {t}); }
  void text(const std::string &) override {}
  void uhidCreate(int, int, int, const std::string &, const std::string &) override {}
  void uhidInput(int, const std::string &) override {}
  const int id_;
  PhoneViews::ShowHooks h;
  ShowTo to;
  std::function<void(const Scrcpy::Why *)> done;
  bool closed_ = false;
};

struct World {
  Hand clock;
  RelayMesh mesh;
  RelayNet net;
  int runs = 0, https = 0, phones = 0, asks = 0, secrets = 0, lists = 0, gets = 0;
  std::map<int, std::weak_ptr<One>> procs;
  std::map<int, std::shared_ptr<Http>> http;
  std::map<int, std::weak_ptr<Phone>> sessions;
  std::map<int, std::function<void(bool, const std::string &)>> listing;
  std::map<int, IosLinks::Linked> asking;
  std::map<int, std::function<void(const std::string &)>> getting;
  NativeScreens all;
  std::unique_ptr<IosUsb> usb;
  std::unique_ptr<AndroidRelay> android;
  std::unique_ptr<IosMesh> ios;
  std::unique_ptr<IosDdi> ddi;
  std::unique_ptr<ScreenHost> host;
  std::map<int, std::shared_ptr<PhoneShow>> windows;
  std::map<int, std::string> udids;
  ~World() { windows.clear(), host.reset(), android.reset(), ios.reset(), ddi.reset(), usb.reset(); }

  std::string hex(int n) {
    const std::string x = std::to_string(++secrets);
    return std::string(size_t(n) * 2 - x.size(), '0') + x;
  }
  PhoneViews::ShowHooks hooks(int n) {
    PhoneViews::ShowHooks h;
    h.size = [n](uint32_t w, uint32_t t) { say({"win", n, "size", int(w), int(t)}); };
    h.closed = [n](const Scrcpy::Why &w) { say({"win", n, "closed", w.text, w.key}); };
    return h;
  }
  ShowTo to(int n) {
    ShowTo t;
    t.video = [n](Scrcpy::Frame &&f) { say({"win", n, "video", f.config, f.key, double(f.pts), toHex(f.data)}); };
    return t;
  }
  void open(int n, const std::shared_ptr<PhoneShow> &s) {
    windows[n] = s;
    s->start([n](const Scrcpy::Why *e) { e ? say({"started", n, e->text, e->key}) : say({"started", n}); });
  }

  World(const Json &o) {
    clock.at = int64_t(o["at"].num());
    mesh.self = "me";
    mesh.send = [](const std::string &to, const Json &m) { return say({"send", to, m}), !env["deaf"].yes(); };
    mesh.connected = [] {
      std::vector<std::string> l;
      for (const Json &s : env["sessions"].list()) if (s["connected"].yes()) l.push_back(s["id"].s());
      return l;
    };
    mesh.session = [](const std::string &id) -> std::optional<RelayMesh::Session> {
      for (const Json &s : env["sessions"].list()) if (s["id"].is(id)) {
        RelayMesh::Session x{s["connected"].yes(), s["ble"].yes(), s["os"].s(), std::nullopt};
        if (s["way"]["address"]) x.way = RelayMesh::Way{s["way"]["host"].yes(), s["way"]["address"].s(), "", s["way"]["port"].i()};
        return x;
      }
      return std::nullopt;
    };
    mesh.log = [](const std::string &) {};
    const auto ask = [this](const char *method, const RelayMesh::Way &w, const char *path, const std::string &key) {
      say({"http", ++https, method, w.address, w.port, path, key});
      return http[https] = std::make_shared<Http>();
    };
    net.get = [ask, this](const RelayMesh::Way &w, const std::string &key, RelayNet::Got g) -> std::shared_ptr<void> {
      const auto h = ask("GET", w, ScreenHost::kPull, key);
      h->got = std::move(g);
      return std::shared_ptr<void>(h.get(), [h, id = https](void *) { if (h->picture && !h->ended && !std::exchange(h->gone, true)) say({"cut", id}); h->gone = true; });
    };
    net.post = [ask, this](const RelayMesh::Way &w, const std::string &key, std::function<void(bool)> over) -> std::shared_ptr<RelayNet::Out> {
      const auto h = ask("POST", w, NativeScreens::kPath, key);
      h->over = std::move(over);
      return std::make_shared<Out>(https, h);
    };
    IosRun run;
    run.start = [this](std::vector<std::string> c, IosRun::Heard h) -> std::shared_ptr<IosRun::One> {
      Json::List l{"run", ++runs};
      for (const auto &a : c) l.push_back(a);
      say(std::move(l));
      const auto p = std::make_shared<One>(runs);
      p->heard = std::move(h), procs[runs] = p;
      return p;
    };
    run.ask = [this](std::vector<std::string> c, int ms, std::function<void(bool, const std::string &)> done) { say({"list", ++lists, c[0], c[1], ms}), listing[lists] = std::move(done); };
    usb = std::make_unique<IosUsb>(clock, IosPlaces{"control", o["mac"].yes() ? "capture" : ""}, run, [](const std::string &) {});
    IosDdi::Hooks d;
    d.macs = [] {
      std::vector<std::string> l;
      for (const Json &s : env["sessions"].list()) if (s["connected"].yes() && s["os"].is("mac") && !s["ble"].yes()) l.push_back(s["id"].s());
      return l;
    };
    d.fetch = [this](const std::string &url, const std::string &, std::function<void(const std::string &)> done) { say({"fetch", ++gets, url}), getting[gets] = std::move(done); };
    d.disk = [](std::function<std::function<void()>()> fn) { fn()(); };
    d.randomHex = [this](int n) { return hex(n); };
    d.xcode = o["xcode"].s();
    if (o["ddi"].yes()) {
      ddi = std::make_unique<IosDdi>(clock, mesh, o["dir"].s(), d);
      return;
    }
    host = std::make_unique<ScreenHost>(clock, all, mesh, net);
    IosMesh::Hooks h;
    h.apps = [] {
      std::vector<std::string> l;
      for (const Json &a : env["apps"].list()) l.push_back(a.s());
      return l;
    };
    h.ask = [this](const std::string &udid, IosLinks::Linked done) { say({"ask", ++asks, udid}), asking[asks] = std::move(done); };
    h.links = o["links"], h.save = [](const Json &l) { say({"save", l}); }, h.change = [] { say({"change"}); }, h.ddi = o["dir"].s(), h.image = std::move(d);
    h.borrow = [this](const std::string &udid) -> std::shared_ptr<SharedShow> {
      for (const auto &[n, id] : udids) if (id == udid && windows.count(n) && !windows[n]->closed()) return std::dynamic_pointer_cast<SharedShow>(windows[n]);
      return nullptr;
    };
    ios = std::make_unique<IosMesh>(*usb, mesh, *host, std::move(h));
    android = std::make_unique<AndroidRelay>(clock, mesh, *host, [this] {
      std::vector<AndroidRelay::Phone> l;
      for (const Json &p : env["phones"].list()) {
        AndroidRelay::Phone x;
        const std::string id = p["id"].s();
        const auto now = [id]() -> const Json & {
          for (const Json &p : env["phones"].list()) if (p["id"].is(id)) return p;
          static const Json none;
          return none;
        };
        x.id = id, x.name = p["name"].s(), x.hold = [id](bool on) { say({"hold", id, on}); }, x.ready = [now] { return now()["ready"].yes(); }, x.why = [now] { return now()["why"].s(); };
        x.open = [this, id](PhoneViews::ShowHooks h, ShowTo to) -> std::shared_ptr<PhoneShow> {
          say({"open", ++phones, id});
          const auto s = std::make_shared<Phone>(phones, std::move(h), std::move(to));
          return sessions[phones] = s, s;
        };
        l.push_back(std::move(x));
      }
      return l;
    }, [] { say({"change"}); });
  }

  Json view() const {
    Json v = Json::List{};
    if (!ios) return v;
    v.push(ios->links.links());
    for (const char *p : {"iphone-1a", "iphone-2b", "android-1", "android-2"}) v.push(ios->cableFor(p)), v.push(android->cableFor(p)), v.push(ios->links.udidOf(p));
    v.push(ios->screens()), v.push(android->screens()), v.push(usb->ddi);
    return v;
  }

  void step(const Json &s) {
    const Json &w = s.at(0), &a = s.at(1), &b = s.at(2);
    const auto frame = [](const Json &f) {
      Scrcpy::Frame x;
      x.config = f["config"].yes(), x.key = f["key"].yes(), x.pts = int64_t(f["pts"].num()), fromHex(f["data"].s(), x.data);
      return x;
    };
    if (w.is("pass")) clock.pass(a.i());
    else if (w.is("msg")) { if (ddi) ddi->message(b, a.s()); else host->message(b, a.s()) || ios->message(b, a.s()) || android->message(b, a.s()); }
    else if (w.is("welcome")) ios->welcome(a.s()), android->welcome(a.s());
    else if (w.is("closed")) ios->closed(a.s()), android->closed(a.s());
    else if (w.is("removed")) host->removed(a.s());
    else if (w.is("refresh")) android->refresh();
    else if (w.is("apps")) ios->apps();
    else if (w.is("unlink")) ios->links.unlink(a.s());
    else if (w.is("list")) usb->list([](std::vector<IosDevice> l) {
      Json o = Json::List{};
      for (const auto &d : l) {
        Json x{{"id", d.id}, {"name", d.name}, {"model", d.model}};
        if (d.control) x.set("control", *d.control);
        o.push(x);
      }
      say({"listed", o});
    });
    else if (w.is("listed")) { if (const auto fn = std::exchange(listing[a.i()], nullptr)) fn(b.yes(), s.at(3).s()); }
    else if (w.is("asked")) { if (const auto fn = std::exchange(asking[a.i()], nullptr)) fn(b["id"].s(), b["name"].s()); }
    else if (w.is("ensure")) ddi->ensure([](const std::string &d) { say({"ensured", d}); });
    else if (w.is("fetched")) { if (const auto fn = std::exchange(getting[a.i()], nullptr)) fn(b.s()); }
    else if (w.is("window")) {
      ios->usbScreen(b.s());
      IosUsbScreen::Options o;
      o.id = b.s();
      if (s.at(3).kind() == Json::Bool) o.control = s.at(3).yes();
      udids[a.i()] = o.id, open(a.i(), std::make_shared<IosUsbScreen>(*usb, o, hooks(a.i()), to(a.i())));
    } else if (w.is("relay")) hex(16), open(a.i(), std::make_shared<RelayScreen>(clock, all, mesh, net, b["host"].s(), b["id"].s(), b["os"].is("android"), hooks(a.i()), to(a.i()), hex(16)));
    else if (w.is("do")) {
      const auto x = windows.find(a.i());
      if (x == windows.end()) return;
      PhoneShow &p = *x->second;
      const Json &v = s.at(3);
      const auto n = [&](size_t k) { return v.at(k).num(); };
      if (b.is("touch")) p.touch(v.at(0).i(), int64_t(n(1)), n(2), n(3), n(4), n(5));
      else if (b.is("mouse")) p.mouse(v.at(0).i(), n(1), n(2), n(3), n(4), 0, 0);
      else if (b.is("scroll")) p.scroll(n(0), n(1), n(2), n(3), n(4), n(5));
      else if (b.is("keyCode")) p.keyCode(v.at(0).s(), v.at(1).yes());
      else if (b.is("tap")) p.button(v.at(0).i());
      else if (b.is("text")) p.text(v.at(0).s());
      else if (b.is("back")) p.backOrScreenOn(v.at(0).i());
      else if (b.is("power")) p.setDisplayPower(v.at(0).yes());
      else if (b.is("simple")) p.simple(v.at(0).i());
      else if (b.is("stop")) p.stop();
    } else if (w.is("out") || w.is("err") || w.is("exit") || w.is("never")) {
      const auto p = procs[a.i()].lock();
      if (!p || p->over) return;
      std::string t;
      if (w.is("out")) fromHex(b.s(), t), p->heard.out(t);
      else if (w.is("err")) p->heard.err(b.s());
      else p->over = true, w.is("exit") ? p->heard.done(b.kind() == Json::Number ? b.i() : -1, "") : p->heard.done(-1, b.s());
    } else if (w.is("s")) {
      const auto p = sessions[a.i()].lock();
      if (!p) return;
      const Json &v = s.at(3);
      if (b.is("size")) { if (!p->closed_) p->h.size(uint32_t(v.at(0).i()), uint32_t(v.at(1).i())); }
      else if (b.is("video")) { if (!p->closed_) p->to.video(frame(v)); }
      else if (b.is("closed")) p->close(v.s());
      else if (const auto done = std::exchange(p->done, nullptr)) {
        const Scrcpy::Why e{v.s(), "", Json()};
        if (v) p->close(v.s());
        done(v ? &e : nullptr);
      }
    } else if (w.is("get")) { // a guest of ours asks: [key, method]
      const int n = host->asked(b.s(), a.s());
      const auto h = http[++https] = std::make_shared<Http>();
      say({"head", https, n});
      if (n != 200) return;
      h->over = [this, key = a.s()](bool) { host->over(key); };
      host->open(a.s(), std::make_shared<Out>(https, h));
    } else {
      const auto h = http[a.i()];
      if (!h || (h->gone && !h->got.data)) return;
      if (h->gone) return;
      if (w.is("queued")) h->queued = size_t(b.num());
      else if (w.is("answered")) h->picture = b.is(200), h->got.answered(b.i());
      else if (w.is("data")) {
        std::string t;
        fromHex(b.s(), t), h->got.data(t);
      } else if (w.is("ended")) h->ended = true, h->got.ended();
      else if (w.is("unreached")) h->gone = true, h->got.never(b.s());
      else if (w.is("over")) h->gone = true, h->over(b.yes());
    }
  }
};

int real(int argc, char **argv) { // key, their port, their certificate: what they show comes here and goes back; "here": a guest of ours gets one
  Loop loop;
  Net thread;
  int code = 1;
  {
    const auto http = std::make_shared<HttpClient>(loop, true, 100, &thread);
    const RelayNet net = RelayNet::real(http);
    const RelayMesh::Way way{false, "127.0.0.1", argv[3], atoi(argv[2])};
    const std::string key = argv[1];
    std::shared_ptr<RelayNet::Out> out;
    std::shared_ptr<void> in;
    uint64_t got = 0;
    int frames = 0;
    Packets p;
    RelayNet::Got g;
    g.answered = [&](int s) { if (s != 200) loop.stop(); };
    g.never = [&](const std::string &why) { std::cout << why << std::endl, loop.stop(); };
    g.data = [&](std::string_view b) {
      p.feed(b, [&](uint32_t w, uint32_t h) { return out->write(Packets::size(w, h)), true; }, [&](Scrcpy::Frame &&f) { return got += f.data.size(), frames++, out->write(Packets::packet(f)), true; });
    };
    g.ended = [&] { std::cout << frames << " " << got << std::endl, out->finish(); };
    out = net.post(way, key, [&](bool never) { code = never, loop.stop(); });
    in = net.get(way, key, std::move(g));
    loop.after(20000, [&] { loop.stop(); });
    loop.run();
    out.reset(), in.reset(), http->destroy();
    loop.after(50, [&] { loop.stop(); }), loop.run();
  }
  (void)argc;
  return code;
}
int serve() { // a ScreenHost on a port of its own, plain: a phone that shows 300 pictures to whoever asks
  Loop loop;
  struct Show final : SharedShow {
    Show() : SharedShow({}, {}) {}
    void start(std::function<void(const Scrcpy::Why *)>) override {}
    void stop() override { shut({"stopped", "", Json()}); }
    void simple(int) override { asked = true; }
    void more(int n) {
      Scrcpy::Frame f;
      f.key = n % 30 == 1, f.config = !n, f.pts = n, f.data = std::string(size_t(n) * 100, char('a' + n % 26));
      if (!n) sized(1080, 2400);
      framed(std::move(f));
    }
    void touch(int, int64_t, double, double, double, double, double, int, int) override {}
    void mouse(int, double, double, double, double, int, int) override {}
    void scroll(double, double, double, double, double, double, int) override {}
    void key(int, double, double, const std::string &) override {}
    void press(int, int, int, int) override {}
    void backOrScreenOn(int) override {}
    void text(const std::string &) override {}
    void uhidCreate(int, int, int, const std::string &, const std::string &) override {}
    void uhidInput(int, const std::string &) override {}
    bool asked = false;
  };
  const auto show = std::make_shared<Show>();
  RelayMesh mesh;
  mesh.send = [](const std::string &, const Json &m) { return std::cout << m.text() << std::endl, true; }, mesh.log = [](const std::string &) {}, mesh.session = [](const std::string &) { return std::nullopt; };
  RelayNet net;
  NativeScreens all;
  int ended = 0;
  {
    ScreenHost host(loop, all, mesh, net);
    ScreenHost::Source s;
    s.find = [](const std::string &) { return "x"; }, s.use = s.current = [&](const std::string &) { return show; }, s.done = [&](const std::string &) { ended++, loop.after(100, [&] { loop.stop(); }); };
    host.add(std::move(s));
    HttpServer server(loop, 5000, [&](const HttpServer::AskedPtr &a) { return host.request(a); });
    if (!server.listen(0, true)) return 1;
    std::cout << server.port() << std::endl;
    host.message(Json{{"t", "ios.screen.want"}, {"on", true}, {"id", "p"}, {"key", std::string(32, 'a')}, {"pull", true}}, "them");
    int n = 0;
    std::function<void()> next = [&] {
      if (show->asked) for (int k = 0; k < 10 && n < 300; k++) show->more(n++);
      if (n < 300) loop.after(5, next);
      else host.message(Json{{"t", "ios.screen.want"}, {"on", false}, {"key", std::string(32, 'a')}}, "them");
    };
    loop.after(5, next), loop.after(20000, [&] { loop.stop(); });
    loop.run();
  }
  return ended == 1 ? 0 : 1;
}
} // namespace

int main(int argc, char **argv) {
  if (argc == 2) return serve();
  if (argc > 3) return real(argc, argv);
  std::unique_ptr<World> w;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    said = Json::List{}, env = m["env"];
    const Json &s = m["step"];
    if (s.at(0).is("new")) {
      w.reset(), said = Json::List{};
      w = std::make_unique<World>(s.at(1));
    } else w->step(s);
    w->clock.pass(0);
    std::cout << Json{{"said", said}, {"view", w->view()}}.text() << std::endl;
  }
}
