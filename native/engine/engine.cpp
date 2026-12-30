// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The engine by itself, to be tried before the window is joined to it: a device finds this computer, pairs with it, sees its
// screen (TdStream only) and controls it. No Node, no window: what happens is written here and in engine.log.
//   engine [data=<folder>] [screen=<tdscreen>] [helper=<helper>] [tcp=47820] [udp=47821] [name=<name>]
// Enter, or y: a device that asks may pair. n: it may not. q: the end.
#include "crypto.h"
#include "discovery.h"
#include "helper.h"
#include "identity.h"
#include "remoteinput.h"
#include "role.h"
#include "screens.h"
#include "server.h"
#include "test/lines.h"
#include <ctime>
#ifdef _WIN32
#include "windows/text.h"
#endif

using namespace td;
namespace fs = std::filesystem;

namespace {

std::map<std::string, std::string> settings(int n, char **v) {
  std::map<std::string, std::string> o{{"tcp", "47820"}, {"udp", "47821"}};
#ifdef _WIN32
  SetConsoleOutputCP(CP_UTF8);
  wchar_t b[32768];
  const fs::path here = fs::path(std::wstring(b, GetModuleFileNameW(nullptr, b, 32768))).parent_path();
  o["data"] = (fs::path(std::wstring(b, GetEnvironmentVariableW(L"APPDATA", b, 32768))) / L"TwinDesk 4 Engine").u8string();
  o["screen"] = (here / L"app" / L"native" / L"screen" / L"out" / L"tdscreen.exe").u8string();
  o["helper"] = (here / L"app" / L"windows-helper" / L"bin" / L"macshare-winhelper.exe").u8string();
  DWORD w = 32768;
  if (GetComputerNameExW(ComputerNameDnsHostname, b, &w)) o["name"] = narrow({b, w});
#else
  char b[256] = "computer";
  gethostname(b, sizeof b - 1);
  o["name"] = b;
#endif
  o["name"] += " (4.0 engine)";
  for (int k = 1; k < n; k++) if (const char *e = strchr(v[k], '=')) o[std::string(v[k], size_t(e - v[k]))] = e + 1;
  return o;
}

} // namespace

int main(int argc, char **argv) try {
  auto set = settings(argc, argv);
#ifdef _WIN32
  const std::string os = "win", word = "PC";
#else
  const std::string os = "linux", word = "computer";
#endif
  const fs::path data = fs::u8path(set["data"]);
  fs::create_directories(data);
  std::ofstream file(data / "engine.log", std::ios::app);
  const auto log = [&](const std::string &s) {
    const std::time_t t = std::time(nullptr);
    char at[32];
    std::strftime(at, sizeof at, "%H:%M:%S  ", std::localtime(&t));
    std::cout << at << s << std::endl;
    file << at << s << std::endl;
  };

#ifdef _WIN32
  Safe safe(Safe::here("TwinDesk", data));
  const Identity me = Identity::load(data, safe);
#else
  const Identity me = Identity::load(data);
#endif
  Store store(data);
  Json device = store.read("device.json", Json());
  if (device["id"].s().empty()) device = Json{{"id", randomHex(16)}}, store.write("device.json", device);

  Loop loop;
  {
    Quiet quiet(loop);
    std::unique_ptr<Pairing> pairing;
    std::unique_ptr<Server> server;
    std::unique_ptr<Screens> screens;
    std::unique_ptr<Discovery> discovery;
    RoleSwap in, out;
    std::string last = "off off";

    Helper::Options ho;
    ho.command = [&] { return std::vector<std::string>{set["helper"]}; };
    ho.log = log;
    Helper helper(loop, ho);
    helper.onReady.push_back([&] { log("Mouse and keys: ready"); });
    const auto now = [&] { return server && server->current && server->current->authed ? std::static_pointer_cast<Session>(server->current) : nullptr; };
    RemoteInput input({[] { return true; }, [&] { return now() && now()->os == "mac"; }, [&](const std::string &c, const Json &a) { helper.send(c, a); }});

    Screens::Hooks s;
    s.connected = [&] { return bool(now()); };
    s.tds = [&] { return now() && now()->tds; };
    s.address = [&] { return now() ? now()->address : ""; };
    s.transport = [&]() -> std::string { return now() && now()->ble ? "ble" : "ip"; };
    s.peerOs = [&] { return now() ? now()->os : ""; };
    s.peerName = [&] { return now() ? now()->name : ""; };
    s.send = [&](const Json &m) { for (const Json &x : out(m)) server->sendToClient(x); };
    s.inputAllowed = [] { return true; };
    s.input = [&](const Json &m, const ScreenRect &r) { input.handle(m, input.screen(r.x, r.y, r.w, r.h)); };
    s.inputRelease = [&] { input.release(); };
    s.config = [] { return PcScreen::Config{}; };
    s.log = log;
    s.change = [&] {
      if (!screens) return;
      const Json v = screens->view(), &o = v["out"], &p = v["share"];
      std::string t = p["mode"].s() + " " + p["status"].s();
      if (o["codec"]) t += ", " + o["codec"].s() + (o["hardware"].yes() ? " in hardware" : " in software");
      if (t != last) log("Screen: " + (last = t));
    };

    Server::Hooks h;
    h.preauth = [&](const SessionPtr &c, const Json &m) { pairing->message(c, m); };
    h.client = [&](const SessionPtr &c) {
      pairing->rememberReturn(c), in = out = {}, in.name = out.name = c->name;
      log("Connected: " + c->name + (c->tds ? ", with TdStream" : ", without TdStream: this program can't show it the screen"));
      if (discovery) discovery->wantProbes = false;
      screens->welcome();
    };
    h.closed = [&](const SessionPtr &c, bool) {
      pairing->closed(c);
      if (!c->authed) return;
      log("Disconnected: " + c->name);
      if (discovery) discovery->wantProbes = true;
      input.release(), screens->closed();
    };
    h.message = [&](const Json &m, const SessionPtr &, const SockPtr &sock) { for (const Json &x : in(m)) if (Screens::ours(x)) screens->message(x, sock.get()); };
    h.transport = [&](const SessionPtr &) { screens->transport(); };
    h.welcome = [&](const SessionPtr &c, Json &w) { if (c->tds) w.set("tds", 1); };
    h.noreclaim = [&](const std::string &id) { pairing->clearReturn(id); };
    h.listenError = [&](const std::string &e) { log("Can't listen: " + e); };
    h.listening = [&] {
      std::string at;
      for (const Iface &i : Ifaces::list()) at += (at.empty() ? "" : ", ") + i.address;
      log("Ready. On the tablet pick \"" + set["name"] + "\" (" + at + ", port " + std::to_string(server->port()) + ")");
      Discovery::Options o;
      o.id = device["id"].s(), o.name = set["name"], o.fp = me.fp, o.port = server->port();
      o.ports.tcp = server->port(), o.ports.udp = atoi(set["udp"].c_str());
      o.win = os == "win", o.reclaim = true, o.log = log;
      discovery = std::make_unique<Discovery>(loop, o);
      discovery->start();
    };
    h.randomHex = randomHex;
    server = std::make_unique<Server>(loop, quiet, me.keyPem, me.certPem, atoi(set["tcp"].c_str()), word, h);

    Pairing::Hooks p;
    p.change = [] {};
    p.request = [&] {
      const Json v = pairing->pendingView();
      if (v["code"].s().empty()) return;
      log(v["name"].s() + " asks to pair. The code, the same on both: " + v["code"].s());
      log("Press Enter to allow it, or n and Enter to refuse.");
    };
    p.busy = p.keep = [] { return false; };
    p.yieldTo = [] {};
    p.randomHex = randomHex;
    p.welcome = [&](Json &w) {
      Json l = Json::List{};
      for (const Iface &i : Ifaces::list()) l.push(i.address);
      w.set("lan", l), w.set("lanPort", server->port());
    };
    pairing = std::make_unique<Pairing>(*server, loop, store, Pairing::Host{device["id"].s(), set["name"], me.fp, os, word}, p);
    screens = std::make_unique<Screens>(loop, set["screen"], s);

    log("TwinDesk 4's engine by itself: no Node. The log is " + (data / "engine.log").u8string());
    helper.start();
    server->listen();
    lines(loop, [&](const std::string &l) {
      const char c = l.empty() || l[0] == '\r' ? 'y' : l[0];
      if (c == 'q') loop.stop();
      else if (pairing->pendingView()) pairing->respond(c != 'n');
    });
    input.release(), helper.stop();
    screens.reset(), discovery.reset();
    server->current = nullptr;
  }
  return 0;
} catch (const std::exception &e) {
  std::cerr << "It can't start: " << e.what() << std::endl;
#ifdef _WIN32
  std::cin.get(); // the window stays to be read
#endif
  return 1;
}
