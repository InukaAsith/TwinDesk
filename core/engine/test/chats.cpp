// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// chats.cpp in the made-up world of chats.js: an op a line in, what's sent, shown and kept out.
#include "../chats.h"
#include "../store.h"
#include <algorithm>
#include <iostream>

using namespace td;

namespace {

struct World final : Clock {
  struct Timer {
    int64_t at;
    int id;
    std::function<void()> fn;
  };
  int64_t time = 0;
  int next = 0;
  std::vector<Timer> timers;
  Json said = Json::List{}, env;
  std::vector<std::string> refs;
  std::string dir;
  std::unique_ptr<Chats> chats;

  int64_t now() override { return time; }
  int after(int ms, std::function<void()> fn) override { return timers.push_back({time + ms, ++next, std::move(fn)}), next; }
  void cancel(int id) override { timers.erase(std::remove_if(timers.begin(), timers.end(), [&](const Timer &t) { return t.id == id; }), timers.end()); }
  void pass(int ms) {
    for (const int64_t end = time + ms;;) {
      const auto t = std::min_element(timers.begin(), timers.end(), [](const Timer &a, const Timer &b) { return a.at != b.at ? a.at < b.at : a.id < b.id; });
      if (t == timers.end() || t->at > end) return void(time = end);
      time = t->at;
      const auto fn = std::move(t->fn);
      timers.erase(t);
      fn();
    }
  }
  void begin(const Json &m) {
    chats.reset(), timers.clear();
    dir = m["dir"].s();
    const bool solo = m["solo"].yes();
    Chats::Hooks h;
    h.want = [this] { return env["want"].yes(); };
    h.who = [this] { return env["who"].s(); };
    h.phone = [](const std::string &id) { return id[0] == 'p'; };
    h.send = [this, solo](const std::string &id, const Json &x) {
      if (x["t"].is("chat.pic")) refs.push_back(x["ref"].s());
      said.push(Json::List{solo ? "" : id, x});
      return !env["deaf"].is(id.c_str());
    };
    h.change = [this] { said.push("change"); };
    h.away = [](std::function<void()> job) { job(); };
    chats = std::make_unique<Chats>(*this, solo, dir, h);
  }
  Json act(const Json &m) {
    const std::string &op = m["op"].s();
    said = Json::List{}, time = int64_t(m["now"].num());
    if (m.has("env")) env = m["env"];
    Json got, file;
    if (op == "begin") begin(m);
    else if (op == "welcome") chats->welcome(m["id"].s());
    else if (op == "closed") chats->closed(m["id"].s());
    else if (op == "message") {
      Json x = m["m"];
      if (m.has("nth")) x.set("ref", refs.empty() ? "" : refs[size_t(m["nth"].i()) % refs.size()]);
      chats->message(m["id"].s(), x);
    } else if (op == "reply") got = chats->reply(m["key"].s(), m["text"], m["image"], m["remove"].yes());
    else if (op == "clear") chats->clear();
    else if (op == "sync") chats->sync();
    else if (op == "pass") pass(m["ms"].i()), file = Store(dir).read("chats.json", {});
    else if (op == "stop") chats->stop(), file = Store(dir).read("chats.json", {});
    const Json l = op == "begin" ? Json() : chats->view();
    return Json{{"got", got}, {"view", l}, {"said", said}, {"file", file}};
  }
};

} // namespace

int main() {
  World w;
  for (std::string l; std::getline(std::cin, l);) {
    Json m;
    if (!Json::parse(l, m)) return 2;
    std::cout << w.act(m).text() << std::endl;
  }
}
