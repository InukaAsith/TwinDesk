// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/adb.cpp for adb.js: one op a line in, what came of it out, with the op's number.
#include "../adb.h"
#include "lines.h"
#ifndef _WIN32
#include <sys/stat.h>
#endif

using namespace td;

namespace {

struct Hand final : Clock { // moved by hand, for the QR code
  int64_t at = 1000000;
  int next = 0;
  std::map<int, std::pair<int64_t, std::function<void()>>> timers;
  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override { return timers[++next] = {at + ms, std::move(fn)}, next; }
  void cancel(int id) override { timers.erase(id); }
  void pass(int64_t ms) {
    for (const int64_t until = at + ms;;) {
      auto n = timers.end();
      for (auto i = timers.begin(); i != timers.end(); ++i) if (i->second.first <= until && (n == timers.end() || i->second.first < n->second.first)) n = i;
      if (n == timers.end()) return void(at = until);
      const auto fn = std::move(n->second.second);
      at = n->second.first, timers.erase(n);
      fn();
    }
  }
};

Json of(const adb::Service &s) {
  Json o{{"name", s.name}, {"type", s.pairing ? "pairing" : "connect"}, {"address", s.address}, {"port", s.port}};
  if (s.ttl >= 0) o.set("ttl", s.ttl);
  return o;
}
template <class L> Json all(const L &l) {
  Json o = Json::List{};
  for (const auto &x : l) o.push(of(x));
  return o;
}
Json all(const std::vector<adb::Device> &l) {
  Json o = Json::List{};
  for (const auto &d : l) o.push(Json{{"serial", d.serial}, {"state", d.state}});
  return o;
}
Json of(const Adb::Result &r) { return Json{{"code", r.code}, {"out", r.out}, {"err", r.err}}; }
adb::Sys sys(const Json &m) { return m.is("mac") ? adb::Mac : m.is("windows") ? adb::Windows : adb::Linux; }
bool file(const std::string &p) {
  struct stat s;
  return ::stat(p.c_str(), &s) == 0;
}

} // namespace

int main(int argc, char **argv) {
  setvbuf(stdout, nullptr, _IOLBF, 65536);
  Loop loop;
  std::unique_ptr<Adb> a;
  std::unique_ptr<AdbTrack> track;
  std::unique_ptr<AdbMdns> heard;
  Hand clock;
  std::unique_ptr<AdbQr> qr;
  Json now; // what the QR's phone does
  lines(loop, [&](const std::string &line) {
    Json m;
    if (!Json::parse(line, m)) return;
    const std::string &op = m["op"].s();
    const double id = m["id"].num();
    const auto say = [id](Json r) { printf("%s\n", Json{{"id", id}, {"r", std::move(r)}}.text().c_str()); };
    const auto done = [say](const Adb::Result &r) { say(of(r)); };
    const auto answer = [say](bool ok, const std::string &text) { say(Json{{"ok", ok}, {"text", text}}); };
    adb::Args args;
    for (const Json &x : m["args"].list()) args.push_back(x.s());
    if (op == "find") {
      std::set<std::string> there;
      for (const Json &x : m["there"].list()) there.insert(x.s());
      const auto is = [&](const std::string &p) { return there.count(p) > 0; };
      const adb::Places p{sys(m["sys"]), [&](const char *n) { return m["env"][n].s(); }, m["home"].s(), m["app"].s(), m["resources"].s(), is, [&](const std::string &p) { return m["version"][p].s(); }};
      say(Json{{"bin", adb::find(p)}, {"server", adb::server(p, is)}});
    } else if (op == "adb") { // with the stand-in
      const std::string bin = m["bin"].s();
      Adb::Options o;
      o.where = {sys(m["sys"]), [bin](const char *n) { return !strcmp(n, "ADB") ? bin : std::string(); }, "/nohome", "/noapp", "", file, {}};
      o.exists = file, o.port = int(m["port"].num());
      a = std::make_unique<Adb>(loop, o);
      say(true);
    } else if (op == "run") a->run(args, done, int(m["ms"].num()), m["input"].kind() == Json::String ? std::optional<std::string>(m["input"].s()) : std::nullopt);
    else if (op == "devices") a->devices([say](const std::vector<adb::Device> &l) { say(all(l)); });
    else if (op == "pair") a->pair(m["address"].s(), int(m["port"].num()), m["code"].s(), answer);
    else if (op == "connect") a->connect(m["address"].s(), int(m["port"].num()), answer);
    else if (op == "forward") a->forward(m["serial"].s(), m["name"].s(), [say](const std::string &e, int port) { say(e.empty() ? Json(port) : Json(e)); });
    else if (op == "mdns") a->mdns([say](const std::vector<adb::Service> &l) { say(all(l)); });
    else if (op == "gone") a.reset(), say(true);
    else if (op == "listed") say(all(adb::listed(m["text"].s(), sys(m["sys"]))));
    else if (op == "track") {
      track = std::make_unique<AdbTrack>(loop, int(m["port"].num()));
      track->onChange = [say, &track] { say(track->list() ? all(*track->list()) : Json()); };
      track->ensure(), track->ensure();
    } else if (op == "ensure") track->ensure();
    else if (op == "heard") { // packets, as hex
      heard = std::make_unique<AdbMdns>(loop);
      for (const Json &x : m["packets"].list()) {
        std::string b;
        for (size_t k = 0; k + 1 < x.at(0).s().size(); k += 2) b += char(std::stoi(x.at(0).s().substr(k, 2), nullptr, 16));
        heard->message(b, x.at(1).s());
      }
      say(all(heard->known()));
    } else if (op == "qr") {
      now = m["now"];
      const auto said = std::make_shared<Json>(Json::List{});
      clock = {};
      AdbQr::Hooks h;
      h.random = [&](size_t n) { std::string b; for (size_t k = 0; k < n; k++) b += char(m["seed"].i() * int64_t(k + 1) + int64_t(n)); return b; };
      h.mdns = [&, said](auto fn) {
        said->push("mdns");
        const Json &x = now["phone"];
        std::vector<adb::Service> l{{"other", true, "10.0.0.9", 1, -1}};
        if (clock.at >= x["at"].num()) l.push_back({qr->text().substr(16, 17), x["pairing"].yes(), "10.0.0.5", 4000, -1});
        const auto go = [fn, l] { fn(l); };
        clock.after(int(now["slow"].num()), go);
      };
      h.pair = [&, said](const std::string &ip, int port, const std::string &code, const Adb::Answer &fn) {
        said->push(Json::List{"pair", ip, port, code});
        clock.after(100, [&, fn] { fn(now["ok"].yes(), now["text"].s()); });
      };
      h.paired = [said](const adb::Service &s) { said->push(Json::List{"paired", s.address, s.port}); };
      h.end = [said](const std::string &why) { said->push(Json::List{"end", why}); };
      qr = std::make_unique<AdbQr>(clock, h);
      said->push(qr->text());
      clock.pass(int64_t(m["ms"].num()));
      qr->stop();
      clock.pass(5000);
      say(*said);
      qr.reset();
    }
  });
  (void)argc, (void)argv;
  return 0;
}
