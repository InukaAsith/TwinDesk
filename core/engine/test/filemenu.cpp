// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// filemenu.h by a script (filemenu.js): a line in, what came of it out.
#include "../filemenu.h"
#include "../jstext.h"
#include "../places.h"
#include <iostream>

using namespace td;
using namespace td::filemenu;

static Command command(const Json &l) {
  Command o;
  for (const Json &x : l.list()) o.push_back(x.s());
  return o;
}
static Peers peers(const Json &l) {
  Peers o;
  for (const Json &x : l.list()) o.push_back({x["id"].s(), x["name"].s()});
  return o;
}
static Json list(const Command &l) {
  Json o = Json::List{};
  for (const auto &x : l) o.push(x);
  return o;
}

int main() {
  std::unique_ptr<Linux> lin;
  std::unique_ptr<Windows> win;
  Json items, did = Json::List{}, args;
  bool classic = false;
  std::map<std::string, Json> links;
  for (std::string line; std::getline(std::cin, line);) {
    Json m, out;
    Json::parse(line, m);
    const std::string &op = m["op"].s();
    if (op == "argv") {
      const Command a = command(m["argv"]);
      const Sent s = sent(a, command(m["self"]));
      const auto t = td::filemenu::td(a);
      out = Json{{"ours", s.ours}, {"to", s.to}, {"paths", list(s.paths)}, {"td", t && !t->what.empty() ? Json{{"what", t->what}, {"folder", t->folder}} : Json()}, {"link", phoneLink(a)}};
    } else if (op == "linux") lin = std::make_unique<Linux>(command(m["launcher"]), Linux::Places{m["data"].s(), m["config"].s(), m["path"].s()});
    else if (op == "sync") { const bool w = lin->want(peers(m["peers"])); out = Json{{"why", w ? lin->work() : ""}, {"wrote", w}}; }
    else if (op == "clean") out = Json{{"clean", clean(m["m"])}, {"names", list(names(m["m"]))}};
    else {
      if (m.has("items")) items = m["items"];
      if (m.has("classic")) classic = m["classic"].yes();
      if (m.has("args")) args = m["args"];
      if (op == "windows") {
        Windows::Hooks h;
        h.t = [](const std::string &k, const Json &v) { std::string s = "T:" + k; if (const size_t at = s.find("{name}"); at != s.npos) s.replace(at, 6, v["name"].s()); return s; };
        h.items = [&]() -> const Json & { return items; };
        h.run = [&](Command c, std::function<void(bool, const std::string &)> done) {
          const bool in = c[0] == "import";
          did.push(in ? Json{{"import", js::base64(places::read(c[1]))}} : Json{{"reg", list(c)}});
          done(true, "");
        };
        h.link = [&](const Json &l, std::function<void(const Json &)> done) {
          const std::string &p = l["path"].s();
          if (l["op"].is("read")) return done(Json{{"args", places::read(p)}});
          did.push(Json{{"link", places::base(p)}, {"how", l["op"]}, {"o", l["o"]}});
          places::write(p, l["o"]["args"].s()), done(true);
        };
        h.package = [&](const Json &a, std::function<void(const Json &)> done) { did.push(Json{{"package", a}}), done(m["package"]); };
        h.classicMenu = [&](std::function<void(bool)> done) { done(classic); };
        h.log = [](const std::string &) {};
        h.exe = m["exe"].s(), h.icon = m["exe"].s(), h.args = command(args), h.sendTo = m["sendTo"].s(), h.temp = m["temp"].s(), h.mark = m["mark"].s(), h.root = m["root"].s(), h.msix = m["msix"].s(), h.arch = "x64";
        win = std::make_unique<Windows>(h), win->start();
      } else if (op == "devices") win->devices(peers(m["peers"]), peers(m["peers"]));
      else if (op == "apply") win->apply();
      else if (op == "labels") win->labels();
      out = Json{{"did", std::exchange(did, Json(Json::List{}))}, {"mark", win ? places::read(m["mark"].s()) : ""}};
    }
    std::cout << out.text() << std::endl;
  }
}
