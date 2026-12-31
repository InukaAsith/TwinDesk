// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// debuglocal for debuglocal.js: this system, with stand-ins for its programs; an op a line in, its answer a line out.
#include "../crypto.h"
#include "../debuglocal.h"
#include "../disk.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Disk disk(loop);
  std::unique_ptr<AppLog> log;
  std::unique_ptr<DebugLocal> local;
  Json env, said = Json::List{};
  const auto out = [](const Json &j) { std::cout << j.text() << std::endl; };
  std::string kind, install;

  const auto begin = [&](const Json &m) {
    env = m;
    local.reset(), log.reset();
    log = std::make_unique<AppLog>(m["logs"].s(), AppLog::Options{});
    DebugLocal::System s;
    s.platform = m["platform"].s(), s.version = "3.2.1", s.exe = "/opt/TwinDesk", s.data = m["data"].s(), s.root = m["root"].s(), s.pid = m["pid"].s(), s.ppid = m["ppid"].s(), s.wayland = m["wayland"].yes();
    s.name = [] { return "me"; }, s.edition = [&] { return env["edition"].s(); };
    s.peers = [&] {
      std::vector<DebugLocal::Peer> l;
      for (const auto &p : env["peers"].list()) l.push_back({p["id"].s(), p["name"].s(), p["address"].s(), int(p["port"].num())});
      return l;
    };
    s.saveVerbose = [&](const Json &v) { said.push(Json::List{"verbose", v["tags"]}); };
    s.updates = [&] { return env["updates"]; };
    s.relaunch = [&] { said.push(Json::List{"relaunch"}); };
    s.away = [&](std::function<std::function<void()>()> job) { disk.run(std::move(job)); };
    if (m["fullkvm"]) s.fullkvm = [&](const std::function<void(Json, std::string)> &done) { done(env["fullkvm"], env["fullkvm"]["error"].s()); };
    if (m["self"].yes()) {
      s.updateKind = [&](const std::function<void(std::string)> &done) { done(kind); };
      s.updateFits = [&](const std::string &f) { const size_t at = f.rfind('.'); return at != f.npos && f.substr(at) == (kind == "win" ? ".exe" : kind == "mac" ? ".dmg" : kind == "deb" ? ".deb" : ".AppImage"); };
      s.install = [&](const std::string &file, int quitMs, const std::function<void(std::string)> &done) { said.push(Json::List{"install", std::filesystem::u8path(file).filename().u8string(), quitMs}), done(install); };
    }
    local = std::make_unique<DebugLocal>(loop, *log, s);
    local->part("one", [] { return Json{{"a", 1}}; });
    out(true);
  };
  const auto answered = [&](DebugAnswer a) {
    if (!a.error.empty()) return out(Json{{"error", a.error}, {"said", std::exchange(said, Json::List{})}});
    out(Json{{"data", a.data}, {"bin", a.bin.empty() ? "" : sha256Hex(a.bin)}, {"said", std::exchange(said, Json::List{})}});
  };
  const auto made = [](const Json &b) { std::string s; for (int k = 0; s.size() < size_t(b["n"].num()); k++) s += sha256Hex(b["of"].s() + std::to_string(k)); return s.substr(0, size_t(b["n"].num())); };
  std::thread in([&] {
    std::string l;
    while (std::getline(std::cin, l)) {
      auto m = std::make_shared<Json>();
      if (!Json::parse(l, *m)) abort();
      loop.post([&, m] {
        const std::string op = (*m)["op"].s();
        const Json &args = (*m)["args"];
        if ((*m)["path"]) setenv("PATH", (*m)["path"].s().c_str(), 1);
        kind = (*m)["kind"].s(), install = (*m)["install"].s();
        if (op == "begin") return begin(args);
        if (op == "hello") return local->hello(answered);
        if (op == "files") return local->files([&](const std::vector<DebugFile> &f, const std::string &) { Json::List o; for (const auto &x : f) o.push_back(Json{{"name", x.name}, {"size", x.size}}); answered({o, "", ""}); });
        if (op == "read") return local->read(args["file"].s(), args["from"].num(), args["len"].num(), answered);
        if (op == "granted") return out(local->granted(args["op"].s(), args["args"]));
        if (op == "puts") { // several on their way at once
          auto left = std::make_shared<size_t>(args.list().size());
          auto all = std::make_shared<Json::List>();
          for (const auto &a : args.list()) local->act("put", a["args"], made(a["bin"]), [&, left, all](const DebugAnswer &x) {
            all->push_back(x.error.empty() ? x.data["done"] : Json(x.error));
            if (!--*left) out(*all);
          });
          return;
        }
        local->act(op, args, (*m)["bin"] ? made((*m)["bin"]) : "", answered);
      });
    }
    loop.stop();
  });
  loop.run();
  in.join();
  local.reset();
}
