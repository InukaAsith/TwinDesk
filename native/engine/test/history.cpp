// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// history.cpp in the made-up world of history.js: an op a line in, what's kept and shown out.
#include "../history.h"
#include <iostream>

using namespace td;

namespace {

struct World {
  std::mutex lock;
  std::condition_variable wake;
  std::deque<std::function<void()>> posts;
  int64_t time = 0;
  std::atomic<bool> refuses{false};
  std::atomic<int> asked{0}; // the keychain, to open
  clip::Recent recent;
  Json set, notes = Json::List{};
  std::unique_ptr<HistoryKeeper> keeper;
  int changes = 0;

  void post(std::function<void()> f) {
    std::lock_guard<std::mutex> g(lock);
    posts.push_back(std::move(f)), wake.notify_one();
  }
  void settle() { // everything asked so far is done
    settleOnce(), settleOnce(); // what came back may have asked for more
  }
  void settleOnce() {
    bool over = false;
    keeper->after([&] { over = true; });
    while (!over) {
      std::unique_lock<std::mutex> g(lock);
      wake.wait(g, [&] { return !posts.empty(); });
      const auto f = std::move(posts.front());
      posts.pop_front(), g.unlock(), f();
    }
  }
  std::string turn(std::string s) {
    if (refuses) throw std::runtime_error("no keychain");
    for (char &c : s) c = char(c ^ 0x5a);
    return s;
  }
  void show(Json l) { notes = std::move(l), keeper->fresh(notes); }
  void begin(const Json &m) {
    keeper.reset(), posts.clear();
    recent = {}, notes = m["notes"], set = m["set"];
    HistoryKeeper::Hooks h;
    h.post = [this](std::function<void()> f) { post(std::move(f)); };
    h.now = [this] { return time; };
    h.clips = [this] { return recent.all(); };
    h.putClips = [this](auto fn) { recent.put(fn(recent.all())); };
    h.size = [this] { return set["historySize"].num(); };
    h.notifs = [this] { return notes; };
    h.putNotifs = [this](Json l) { show(std::move(l)); };
    h.change = [this] { changes++; };
    keeper = std::make_unique<HistoryKeeper>(m["dir"].s(), HistKeep::Wrap{[this](const std::string &s) { return turn(s); }, [this](const std::string &s) { return asked++, turn(s); }}, h);
  }
  Json act(const Json &m) {
    const std::string &op = m["op"].s();
    time = int64_t(m["now"].num()), refuses = m["refuses"].yes();
    Json got;
    if (op == "begin") begin(m);
    else if (op == "copy") {
      clip::Item i;
      i.dir = m["dir"].s(), i.at = double(time), i.text = m["text"].s(), i.picture = m["picture"].yes();
      recent.add(std::move(i), set);
      if (!recent.all().empty()) keeper->remembered(recent.all().front());
    } else if (op == "note") {
      Json l = Json::List{m["item"]};
      for (const Json &x : notes.list()) if (l.list().size() < 50 && !x["id"].is(m["item"]["id"].s())) l.push(x);
      show(std::move(l));
    } else if (op == "gone") {
      auto &l = notes.items();
      if (!l.empty()) l.pop_back();
      show(notes);
    } else if (op == "pin") recent.pin(size_t(m["n"].i()), true);
    else if (op == "clear clips") keeper->cleared(HistoryKeeper::Clip), recent.clear();
    else if (op == "clear notes") keeper->cleared(HistoryKeeper::Notifs), notes = Json::List{};
    else if (op == "act") for (const Json &r : m["l"].list()) keeper->act(r, [&](const Json &v) { got = v; });
    if (op == "end") {
      keeper.reset(); // what's asked is written still
      return {};
    }
    if (!m["quick"].yes()) settle();
    Json clips = Json::List{};
    for (const clip::Item &i : recent.all()) clips.push(Json{{"dir", i.dir}, {"at", i.at}, {"text", i.text}, {"size", i.size}, {"pinned", i.pinned}, {"picture", i.picture}});
    return Json{{"got", got}, {"view", keeper->view()}, {"clips", clips}, {"notes", notes}, {"asked", asked.load()}};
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
