// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// FileBox with two real sender/receiver stacks over an in-process message channel.
#include "../filebox.h"
#include <cassert>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <unistd.h>

using namespace td;
namespace fs = std::filesystem;
namespace {
struct End {
  Loop &loop;
  std::string id;
  fs::path dir;
  End *other = nullptr;
  Json settings{{"acceptFromMac", true}, {"edgeDrag", false}, {"dropToMac", true}};
  std::shared_ptr<int> socket = std::make_shared<int>(0);
  std::unique_ptr<FileBox> box;
  bool mesh = false;
  int batches = 0;
  std::string target() const { return mesh ? other->id : ""; }
  void start(End &peer, bool mac, bool several) {
    other = &peer, mesh = several;
    fs::create_directories(dir / "in");
    FileBox::Hooks h;
    h.system = mac ? Receive::Os::Mac : Receive::Os::Linux, h.home = dir.string();
    h.settings = [this]() -> const Json & { return settings; };
    h.device = [this](const std::string &) {
      FileBox::Device d;
      d.session = [] { return std::optional<FilesSession>(); };
      d.socket = [this] { return socket; };
      d.peer = [this] { return Receive::Peer{other->id, other->id}; };
      d.send = [this](const Json &m) {
        loop.post([this, m] { other->box->message(m, other->target(), other->socket.get()); });
        return true;
      };
      d.ble = [] { return false; };
      d.backlog = [] { return int64_t(0); };
      return d;
    };
    if (mesh) {
      h.selected = [this] { return target(); };
      h.devices = [this] { return std::vector<std::string>{target()}; };
    }
    h.change = h.active = h.dragged = [] {};
    h.busy = [](bool) {};
    h.log = [](const std::string &) {};
    h.driven = [] { return false; };
    h.reveal = h.open = [](const std::string &) {};
    h.show = [](const auto &) {};
    h.came = [this](const std::string &, const Receive::Ended &e) { assert(e.ok); ++batches; };
    box = std::make_unique<FileBox>(loop, dir.string(), (dir / "in").string(), "", "", std::move(h));
  }
  void send() {
    const auto tree = dir / id / "sub";
    fs::create_directories(tree);
    std::ofstream(tree / "empty");
    std::ofstream(tree / "café") << std::string(300000, id[0]);
    box->sending(target()).send({(dir / id).string()});
  }
  void check() {
    const auto tree = dir / "in" / other->id / "sub";
    assert(fs::file_size(tree / "empty") == 0);
    std::ifstream f(tree / "café");
    assert(std::string(std::istreambuf_iterator<char>(f), {}) == std::string(300000, other->id[0]));
  }
};
void run(const fs::path &root, bool mesh, bool both) {
  Loop loop;
  End a{loop, "a", root / "first"}, b{loop, "b", root / "second"};
  a.start(b, true, mesh), b.start(a, both, mesh);
  a.box->connected(a.target()), b.box->connected(b.target());
  a.box->grantAsked(a.target());
  auto &asked = a.box->receive(a.target()).asked;
  assert(asked.grantId());
  a.socket = std::make_shared<int>(1);
  assert(!asked.allow({1, "b"}, Json{{"drop", "send"}, {"batch", "a"}}));
  a.send(), b.send();
  std::function<void()> tick = [&] {
    if (!a.batches || !b.batches || !a.box->view()["sent"].at(0)["ok"].yes()) return void(loop.after(20, tick));
    a.check(), b.check();
    assert(a.box->view()["defaultFolder"].is((a.dir / "Downloads").string()));
    if (both) assert(!a.box->peerDragOf(a.target()) && !b.box->peerDragOf(b.target()));
    a.box->clearRecent();
    assert(a.box->view()["recent"].list().empty() && a.box->view()["sent"].list().empty());
    loop.stop();
  };
  loop.after(20, tick);
  loop.run();
  a.box->closed(a.target()), b.box->closed(b.target());
}
}
int main() {
  alarm(55);
  char base[] = "/tmp/twindesk-files-XXXXXX";
  assert(mkdtemp(base));
  for (bool multi : {false, true}) for (bool both : {false, true}) run(fs::path(base) / (std::to_string(multi) + std::to_string(both)), multi, both);
  fs::remove_all(base);
  std::cout << "FileBox: simultaneous files in four sessions, one and several devices\n";
}
