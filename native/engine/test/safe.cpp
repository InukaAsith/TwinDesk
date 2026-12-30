// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/safe.cpp and identity.cpp for safe.js: one thing asked per line, one answer. `system <app> <settings>`: this
// computer's own way (a Mac, Windows) instead of made-up ones.
#include "../identity.h"
#include "../js.h"
#include <iostream>
#include <memory>

using namespace td;

int main(int argc, char **argv) {
  std::unique_ptr<Safe> safe;
  Json world;
#if defined(__APPLE__) || defined(_WIN32)
  if (argc > 3) safe = std::make_unique<Safe>(Safe::here(argv[2], std::filesystem::u8path(argv[3])));
#else
  (void)argc, (void)argv;
#endif
  for (std::string line; std::getline(std::cin, line);) {
    Json m, o;
    Json::parse(line, m);
    const std::string op = m["op"].s(), v = m["v"].s();
    const auto bytes = [&](const Safe::Bytes &b) { return b ? Json(js::base64(*b)) : Json(); };
    try {
      if (op == "new") {
        world = m;
        Safe::System s;
        s.kind = m["kind"].is("mac") ? Safe::Kind::Mac : m["kind"].is("win") ? Safe::Kind::Windows : Safe::Kind::Linux;
        s.passwords = [&](bool make) {
          std::vector<std::string> l;
          for (const Json &x : world["passwords"].list()) l.push_back(x.s());
          if (l.empty() && make && world["makes"].yes()) l.push_back("made");
          return l;
        };
        const auto turn = [](std::string s) { for (char &c : s) c = char(c ^ 0x5a); return s; };
        s.protect = [&, turn](const std::string &x) { return world["dpapi"].yes() ? Safe::Bytes("\x01\x02" + turn(x)) : std::nullopt; };
        s.unprotect = [&, turn](const std::string &x) { return world["dpapi"].yes() && x.rfind("\x01\x02", 0) == 0 ? Safe::Bytes(turn(x.substr(2))) : std::nullopt; };
        s.state = std::filesystem::path(m["dir"].s()) / "Local State";
        safe = std::make_unique<Safe>(s);
        o = true;
      } else if (op == "available") o = safe->available();
      else if (op == "seal") o = bytes(safe->seal(js::unbase64(v)));
      else if (op == "open") o = bytes(safe->open(js::unbase64(v)));
      else if (op == "keep") o = safe->keep(v);
      else if (op == "unkeep") o = safe->unkeep(v);
      else {
        const Identity i = op == "pem" ? Identity::load(m["dir"].s()) : Identity::load(m["dir"].s(), *safe);
        o = Json{{"key", i.keyPem}, {"cert", i.certPem}, {"fp", i.fp}, {"note", i.note}};
      }
    } catch (const std::exception &e) {
      o = Json{{"error", e.what()}};
    }
    std::cout << Json(Json::List{o}).text() << std::endl;
  }
}
