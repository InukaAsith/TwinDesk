// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The made-up world of clipworld.js for the C++ clipboards: its clock, its clipboard and what's done with them.
#pragma once
#include "../clip.h"
#include "../crypto.h"
#include "../history.h"
#include "../js.h"
#include <deque>
#include <iostream>

namespace td {

struct ClipWorld : Clock, Board {
  struct Timer {
    int64_t at;
    int id;
    std::function<void()> fn;
  };
  struct On { // what's on the clipboard
    std::string text;
    Look picture;
    std::vector<std::string> formats;
    Info info;
    bool files = false;
  };
  struct Asked {
    std::string what;
    std::function<void(bool)> fn; // false: it fails
  };
  Json said = Json::List{}, set, state;
  int64_t time = 1700000000000;
  int next = 0;
  std::vector<Timer> timers;
  On on;
  bool hold = false, lands = true, anew = false;
  std::deque<Asked> asked;
  bool slow = false;
  std::function<void()> opening;
  std::string quiet;

  void say(Json::List l) { said.push(std::move(l)); }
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

  void ask(const char *what, std::function<void(bool)> fn) {
    if (hold) asked.push_back({what, std::move(fn)});
    else fn(true);
  }
  void text(std::function<void(std::optional<std::string>)> fn) override {
    ask("text", [this, fn](bool ok) { fn(ok ? std::optional<std::string>(on.text) : std::nullopt); });
  }
  void remoteText(std::function<void(std::optional<std::string>)> fn) override { text(std::move(fn)); }
  void formats(std::function<void(std::vector<std::string>)> fn) override { fn(on.formats); }
  void info(std::function<void(Info)> fn) override { fn(on.info); }
  void files(std::function<void(bool)> fn) override { fn(on.files); }
  void picture(std::function<void(Look)> fn) override {
    ask("picture", [this, fn](bool) { fn(on.picture); });
  }
  void putText(const std::string &s, std::function<void(bool)> fn) override {
    ask("put", [this, s, fn](bool ok) {
      if (ok) say({"put", s});
      if (ok && lands) on = {s, nullptr, {"text/plain"}, {}, false};
      fn(ok);
    });
  }
  void putPicture(Look p, std::function<void(bool)> fn) override {
    ask("put", [this, p, fn](bool ok) {
      if (ok) {
        say({"put picture", p->look});
        on = {"", anew ? std::make_shared<const Picture>(Picture{p->png, p->w, p->h, sha256Hex(p->look), "data:" + sha256Hex(p->look)}) : p, {"image/png"}, {}, false};
      }
      fn(ok);
    });
  }
  void decode(Bytes png, std::function<void(Look)> fn) override {
    if (slow) opening = [png, fn] { fn(made(*png)); }; // it's opened only once more has happened
    else fn(made(*png));
  }
  static Look made(const std::string &png) {
    const auto s = clip::pngSize(png);
    if (!s || png.substr(24, 3) == "BAD") return nullptr;
    return std::make_shared<const Picture>(Picture{png, s->w, s->h, sha256Hex(png), "data:" + sha256Hex(png)});
  }
  void watch(bool on) override { say({"watch", on}); }

  void start(const Json &m) { // a conversation begins
    opening = nullptr, slow = false;
    timers.clear(), asked.clear(), quiet.clear();
    time = 1700000000000, next = 0, hold = anew = false, lands = true, on = {};
    state = m, set = m["set"];
  }
  // What's the same for everything in this world.
  template <class C> bool basics(C &clip, const Json &m) {
    const std::string &op = m["op"].s();
    if (op == "pass") pass(m["ms"].i());
    else if (op == "set") {
      for (const auto &[k, v] : m["set"].map()) set.set(k, v);
      if (m["apply"].yes()) clip->apply();
    } else if (op == "state") for (const auto &[k, v] : m["state"].map()) state.set(k, v);
    else if (op == "board") hold = m["hold"].yes(), lands = !m["lost"].yes(), anew = m["anew"].yes();
    else if (op == "answer") {
      for (int n = m["n"].i(); n-- && !asked.empty();) {
        const Asked a = std::move(asked.front());
        asked.pop_front();
        a.fn(!m["fails"].yes() || a.what == "picture");
      }
    } else if (op == "end") clip.reset(), pass(10000);
    else return false;
    return true;
  }
  template <class C> void common(C &clip, const Json &m) { // … for both clipboards
    const std::string &op = m["op"].s();
    if (basics(clip, m)) return;
    if (op == "copy") {
      on = {m["text"].s(), nullptr, {}, {m["concealed"].yes(), m["remote"].yes()}, m["files"].yes()};
      if (m["png"].kind() == Json::String) {
        const std::string png = js::unbase64(m["png"].s());
        on.picture = made(png);
        if (m["huge"].yes()) on.picture = std::make_shared<const Picture>(Picture{"", on.picture->w, on.picture->h, on.picture->look, on.picture->thumb});
      }
      for (const Json &f : m["formats"].list()) on.formats.push_back(f.s());
      if (m["tell"].yes()) clip->copied({on.info.concealed, on.info.remote, m["initial"].yes()});
    } else if (op == "quiet") quiet = m["text"].s();
    else if (op == "switch") clip->sendIfChanged(m["why"].s());
    else if (op == "request") clip->request();
    else if (op == "again") clip->copyHistory(size_t(m["n"].i()));
    else if (op == "clear") clip->clearHistory();
    else if (op == "kept") clip->recent([&](std::vector<clip::Item> l) { return HistoryKeeper::joined(std::move(l), m["items"], m["max"].num()); });
    else if (op == "pin") clip->pinHistory(size_t(m["n"].i()), m["on"].yes());
  }
  template <class C, class Act> void op(C &clip, const Json &m, Act act) {
    if (m["op"].is("meanwhile")) { // things that happen while a picture is being opened
      slow = true;
      for (const Json &x : m["ops"].list()) act(x);
      while (opening) std::exchange(opening, nullptr)();
      slow = false;
    } else act(m);
    std::string l;
    for (const Asked &a : asked) l += (l.empty() ? "" : " ") + a.what;
    if (clip && !m["op"].is("begin")) say({"view", clip->view(), l});
  }
};

template <class W> int converse() {
  W w;
  for (std::string l; std::getline(std::cin, l);) {
    Json m;
    if (!Json::parse(l, m)) return 2;
    w.op(w.clip, m, [&](const Json &x) { w.act(x); });
    std::cout << std::exchange(w.said, Json::List{}).text() << '\n';
  }
  return 0;
}

} // namespace td
