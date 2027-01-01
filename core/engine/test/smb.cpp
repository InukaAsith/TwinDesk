// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Network folders for smb.js: does what it's told, says what it would run and send. smb-test linux|mac|windows <home> <scripts>
#include "../js.h"
#include "../smb.h"
#include "lines.h"
#include <iostream>

using namespace td;

int main(int, char **argv) {
  const auto say = [](const Json &m) { std::cout << m.text() << std::endl; };
  Loop loop;
  Disk disk(loop);
  Json settings, devices = Json(std::initializer_list<std::pair<std::string, Json>>{});
  std::vector<std::string> there;
  std::string selected;
  int step = 0, next = 0;
  std::map<int, std::function<void(const Json &)>> waits;
  const auto ask = [&](Json m, std::function<void(const Json &)> done) {
    waits[++next] = std::move(done);
    m.set("n", next), say(m);
  };
  std::unique_ptr<Smb> smb;
  const auto start = [&] {
    Smb::Hooks h;
    const std::string kind = argv[1], home = argv[2];
    h.kind = kind == "mac" ? Smb::Kind::Mac : kind == "windows" ? Smb::Kind::Windows : Smb::Kind::Linux;
    h.home = home, h.data = home + "/data", h.scripts = argv[3], h.tmp = home + "/tmp", h.user = "me", h.conf = home + "/data/conf";
    h.settings = [&] { return settings; };
    h.save = [&](const Json &s) { settings = s; };
    h.seal = [](const std::string &s) { return std::optional<std::string>("S:" + s); };
    h.open = [](const std::string &s) { return s.rfind("S:", 0) ? std::nullopt : std::optional<std::string>(s.substr(2)); };
    /* 6: a name, never the same twice */ h.random = [&](size_t n) { return std::string(n, char(200 + (n == 6 ? next++ : step) % 50)); };
    h.run = [&](const std::vector<std::string> &c, int ms, std::optional<std::string> input, Smb::Done done) {
      Json l = Json::List{};
      for (const auto &a : c) l.push(a);
      ask(Json{{"run", l}, {"ms", ms}, {"input", input ? Json(*input) : Json()}}, [done](const Json &m) {
        Program::Result r;
        r.started = !m["missing"].yes(), r.code = m["code"].i(), r.out = m["out"].s(), r.err = m["err"].s();
        done(r);
      });
    };
    h.reach = [&](const std::string &host, int port, std::function<void(bool)> done) { ask(Json{{"reach", host}, {"port", port}}, [done](const Json &m) { done(m["ok"].yes()); }); };
    h.helper = [&](const std::string &op, const Json &a, int ms, std::function<void(const Json &, const std::string &)> done) { ask(Json{{"helper", op}, {"a", a}, {"ms", ms}}, [done](const Json &m) { done(m["r"], m["why"].s()); }); };
    h.wifi = [&](bool on, std::function<void(bool)> done) { ask(Json{{"wifi", on}}, [done](const Json &m) { done(m["ok"].yes()); }); };
    h.show = [&](const std::string &p) { say(Json{{"show", p}}); };
    h.send = [&](const std::string &to, const Json &m) { return say(Json{{"to", to}, {"m", m}}), true; };
    h.connected = [&] { return there; };
    h.name = [&](const std::string &id) { return devices[id]["name"].s(); };
    h.address = [&](const std::string &id) { return devices[id]["address"].s(); };
    h.ble = [&](const std::string &id) { return devices[id]["ble"].yes(); };
    h.selected = [&] { return selected; };
    smb = std::make_unique<Smb>(loop, disk, std::move(h));
  };
  lines(loop, [&](const std::string &line) {
    Json o;
    if (!Json::parse(line, o)) return;
    const Json &op = o["op"];
    const std::string id = o["id"].s();
    if (o.has("step")) step = o["step"].i();
    if (o.has("settings")) settings = o["settings"];
    if (o.has("device")) devices.set(id, o["device"]);
    if (op.is("start")) there.clear(), start();
    else if (op.is("answer")) {
      const auto f = std::move(waits[o["n"].i()]);
      waits.erase(o["n"].i());
      f(o);
    } else if (op.is("up")) there.push_back(id), smb->up(id);
    else if (op.is("down")) there.erase(std::remove(there.begin(), there.end(), id), there.end());
    else if (op.is("moved")) smb->moved(id);
    else if (op.is("msg")) smb->message(id, o["m"]);
    else if (op.is("select")) selected = id;
    else if (op.is("share")) smb->setShareOn(o["on"].yes());
    else if (op.is("choose")) smb->chooseFolder(o["path"].s());
    else if (op.is("unshare")) smb->unshare();
    else if (op.is("apply")) smb->apply();
    else if (op.is("open")) smb->open(id);
    else if (op.is("look")) say(Json{{"look", smb->view()}, {"settings", settings}, {"password", smb->password()}});
  });
}
