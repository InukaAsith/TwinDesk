// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{phonebackup,vcard}.cpp for phonebackup.js: a step a line in, what they did and show out. The phone and its files are made up,
// the disk is real.
#include "../phonebackup.h"
#include "hand.h"
#include <fstream>
#include <iostream>

using namespace td;

namespace {
Json said = Json::List{}, env;
bool changed = false;
int uuids = 0, refs = 0, trashed = 0;
void say(Json::List l) { said.push(Json(std::move(l))); }
std::map<std::string, std::function<void(bool, const std::vector<std::string> &)>> expected;
std::map<int, std::function<void(const std::string &)>> trash;

std::optional<PhoneHub::Peer> peer() {
  const Json &p = env["peer"];
  if (p.kind() != Json::Object) return std::nullopt;
  PhoneHub::Peer o;
  o.id = p["id"].s(), o.name = p["name"].s(), o.os = p["os"].s();
  return o;
}
void send(const Json &m) { if (peer()) say({"send", m}); }

std::unique_ptr<PhotoBackup> photos(Clock &c, Loop *loop, const std::string &dir) {
  PhotoBackup::Hooks h;
  h.peer = peer, h.send = send;
  h.ble = [] { return env["ble"].yes(); };
  h.can = [] { return env["can"].yes(); };
  h.policy = [] { say({"policy"}); };
  h.change = [] { changed = true; };
  h.uuid = [] { return "u" + std::to_string(++uuids); };
  h.expect = [](const std::string &batch, const std::string &dir, std::function<void(bool, const std::vector<std::string> &)> fn) { say({"expect", batch, dir}), expected[batch] = std::move(fn); };
  h.busy = [] { return env["busy"].yes(); };
  h.trash = [](const std::string &file, std::function<void(const std::string &)> fn) { say({"trash", ++trashed, file}), trash[trashed] = std::move(fn); };
  h.choose = [](std::function<void(const std::string &)> fn) { fn(env["dir"].s()); };
  h.reveal = [](const std::string &d) { say({"reveal", d}); };
  h.log = [](const std::string &) {};
  h.file = dir + "/set/photo-backup.json", h.pictures = dir + "/Pictures";
  return std::make_unique<PhotoBackup>(c, loop, h);
}
std::unique_ptr<ContactsBackup> contacts(Clock &c, Loop *loop, const std::string &dir) {
  ContactsBackup::Hooks h;
  h.peer = peer, h.send = send;
  h.ble = [] { return env["ble"].yes(); };
  h.state = [] { return env["contacts"]; };
  h.change = [] { changed = true; };
  h.ref = [] {
    char b[24];
    refs++;
    snprintf(b, sizeof b, "%08x%08x", unsigned(refs), unsigned(refs));
    return std::string(b);
  };
  h.choose = [](std::function<void(const std::string &)> fn) { fn(env["dir"].s()); };
  h.reveal = [](const std::string &d) { say({"reveal", d}); };
  h.log = [](const std::string &) {};
  h.file = dir + "/set/contacts-backup.json", h.documents = dir + "/Documents";
  return std::make_unique<ContactsBackup>(c, loop, h);
}
void result(const Json &r) { say({"result", r}); }

// With a loop and the disk on its thread, as in the app: a pass over a few photos and a contacts backup, to their ends.
int real(const std::string &dir) {
  Loop loop;
  env = Json{{"peer", Json{{"id", "p"}, {"name", "Pixel"}, {"os", "android"}}}, {"can", true}, {"contacts", Json{{"on", true}, {"perm", "ok"}}}};
  auto p = photos(loop, &loop, dir);
  auto c = contacts(loop, &loop, dir);
  p->act(Json{{"a", "set"}, {"on", true}, {"albums", Json{{"a", "Camera"}}}});
  bool over = false;
  c->run(false, [&](const Json &r) { result(r), over = true; });
  size_t at = 0;
  std::function<void()> look = [&] {
    for (; at < said.list().size(); at++) {
      const Json x = said.at(at), &m = x.at(1);
      if (!x.at(0).is("send")) continue;
      if (m["t"].is("media.index")) {
        Json l = Json::List{};
        for (int k = 5; k; k--) l.push(Json{{"key", "i" + std::to_string(k)}, {"id", "i" + std::to_string(k)}, {"name", std::to_string(k) + ".jpg"}, {"size", k}});
        p->answer(Json{{"t", "media.index"}, {"album", m["album"]}, {"before", m["before"]}, {"items", l}});
      } else if (m["t"].is("media.backup")) {
        const std::string to = dir + "/Pictures/TwinDesk/Pixel/Camera/" + m["id"].s().substr(1) + ".jpg";
        std::ofstream(to) << std::string(size_t(m["id"].s()[1] - '0'), 'x');
        expected[m["batch"].s()](true, {to});
      } else c->answer(Json{{"t", "contacts.dump"}, {"ref", m["ref"]}, {"items", Json::List{Json{{"name", "Ann"}}, Json{{"name", "Bo"}}}}, {"next", 2}, {"done", true}});
    }
    if (over && p->view()["done"].is(5) && p->view()["state"].is("idle")) return loop.stop();
    loop.after(5, look);
  };
  loop.after(5, look);
  loop.after(20000, [&] { loop.stop(); });
  loop.run();
  const Json v = p->view();
  p.reset(), c.reset(); // what's asked of the disk is done
  std::cout << Json{{"done", v["done"]}, {"over", over}, {"said", said}}.text() << '\n';
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 2) return real(argv[2]);
  Hand clock;
  std::unique_ptr<PhotoBackup> p;
  std::unique_ptr<ContactsBackup> c;
  std::string dir;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    said = Json::List{}, changed = false;
    if (m["env"].kind() == Json::Object) env = m["env"];
    const Json &s = m["step"];
    const std::string what = s.at(0).s();
    Json text;
    if (what == "new") {
      p.reset(), c.reset(), expected.clear(), trash.clear();
      if (s.at(3)) uuids = refs = trashed = 0, clock.timers.clear(), clock.at = int64_t(s.at(4).num());
      dir = s.at(2).s();
      if (s.at(1).is("photos")) p = photos(clock, nullptr, dir);
      else c = contacts(clock, nullptr, dir);
    } else if (what == "card") text = vcard::card(s.at(1));
    else if (what == "pass") clock.pass(int64_t(s.at(1).num()));
    else if (what == "act") p ? p->act(s.at(1)) : c->act(s.at(1));
    else if (what == "stop") p ? p->stop() : c->stop();
    else if (what == "kick") p ? p->kick(s.at(1).yes()) : c->kick();
    else if (what == "answer") p ? p->answer(s.at(1)) : c->answer(s.at(1));
    else if (what == "run") c->run(s.at(1).yes(), result);
    else if (what == "placed") {
      if (const auto x = expected.find(s.at(1).s()); x != expected.end()) {
        const auto fn = x->second;
        std::vector<std::string> l;
        for (const auto &f : s.at(3).list()) l.push_back(f.s());
        expected.erase(x), fn(s.at(2).yes(), l);
      }
    } else if (what == "trashed") {
      const auto fn = trash[s.at(1).i()];
      trash.erase(s.at(1).i()), fn(s.at(2).s());
    }
    Json o{{"said", said}, {"changed", changed}, {"text", text}};
    if (p) o.set("view", p->view()), o.set("wanted", p->wanted()), o.set("on", PhotoBackup::on(dir + "/set/photo-backup.json"));
    if (c) o.set("view", c->view()), o.set("on", ContactsBackup::on(dir + "/set/contacts-backup.json"));
    std::cout << o.text() << std::endl;
  }
}
