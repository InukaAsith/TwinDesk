// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/clip.cpp in the made-up world of clip.js: one op a line in, what came of it out.
#include "../clip.h"
#include "../crypto.h"
#include "../js.h"
#include <deque>
#include <iostream>

using namespace td;

namespace {

struct World final : Clock, Board {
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
  std::vector<Clip::Peer> peers;
  std::map<std::string, intptr_t> sockets;
  std::string quiet;
  std::unique_ptr<Clip> clip;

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
  void picture(std::function<void(Look)> fn) override {
    ask("picture", [this, fn](bool) { fn(on.picture); });
  }
  void putText(const std::string &s, std::function<void(bool)> fn) override {
    ask("put", [this, s, fn](bool ok) {
      if (ok) say({"put", s});
      if (ok && lands) on = {s, nullptr, {"text/plain"}, {}};
      fn(ok);
    });
  }
  void putPicture(Look p, std::function<void(bool)> fn) override {
    ask("put", [this, p, fn](bool ok) {
      if (ok) {
        say({"put picture", p->look});
        on = {"", anew ? std::make_shared<const Picture>(Picture{p->png, p->w, p->h, sha256Hex(p->look), "data:" + sha256Hex(p->look)}) : p, {"image/png"}, {}};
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

  void begin(const Json &m) {
    clip.reset();
    opening = nullptr, slow = false;
    timers.clear(), asked.clear(), peers.clear(), sockets.clear(), quiet.clear();
    time = 1700000000000, next = 0, hold = anew = false, lands = true, on = {};
    state = m, set = m["set"];
    const Clip::Sys sys = m["sys"].is("mac") ? Clip::Mac : m["sys"].is("windows") ? Clip::Windows : Clip::Linux;
    Clip::Hooks h;
    h.settings = [this]() -> const Json & { return set; };
    h.peers = [this] { return peers; };
    h.send = [this](const std::string &id, const Json &x) {
      const bool ok = std::any_of(peers.begin(), peers.end(), [&](const Clip::Peer &p) { return p.id == id; }) && !state["deaf"][id];
      say({ok ? "send" : "not sent", id, x});
      return ok;
    };
    h.selected = [this] { return peers.empty() ? "" : peers.front().id; };
    if (m["pairs"].kind() == Json::Object) h.consent = [this](const std::string &id, bool out) {
      const Json &p = state["pairs"][id][out ? "out" : "in"];
      return p.kind() == Json::Bool ? bool(p) : bool(set[out ? "send" : "receive"]);
    };
    h.backlog = [this](const std::string &id) { return int64_t(state["backlog"][id].num()); };
    h.ble = [this](const std::string &id) { return sockets.count(id) && bool(state["ble"][id]); }; // one that left: no
    if (sys == Clip::Mac) {
      h.socket = [this](const std::string &id) { return reinterpret_cast<const void *>(sockets.count(id) ? sockets[id] : 0); };
      h.pair = [this](const std::string &id) { return state["pairing"][id].s(); };
      h.paired = [this](const std::string &id, const std::string &p) { return state["pairing"][id].is(p); };
    }
    h.quiet = [this](const std::string &t) { return !quiet.empty() && t == quiet; };
    h.front = [this](std::function<void(std::string)> fn) { fn(state["front"].s()); };
    h.change = [this] { say({"change"}); };
    h.popup = [this](const Json &x) { say({"popup", x}); };
    h.log = [this](const std::string &x) { say({"log", x}); };
    clip = std::make_unique<Clip>(*this, *this, sys, "me", h);
    if (sys == Clip::Windows) clip->watching(m["watched"].yes());
  }

  void op(const Json &m) {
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
  void act(const Json &m) {
    const std::string &op = m["op"].s(), &id = m["id"].s();
    if (op == "begin") return begin(m);
    if (op == "here") {
      peers.push_back({id, m["name"].s(), m["mesh"].yes()});
      sockets[id] = ++next + 100;
      clip->welcome(id);
    } else if (op == "gone") {
      peers.erase(std::remove_if(peers.begin(), peers.end(), [&](const Clip::Peer &p) { return p.id == id; }), peers.end());
      sockets.erase(id);
      clip->closed(id);
    } else if (op == "forgotten") clip->forgotten(id);
    else if (op == "got") clip->message(id, m["m"], reinterpret_cast<const void *>(m["old"].yes() ? 1 : sockets[id]));
    else if (op == "pass") pass(m["ms"].i());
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
    } else if (op == "copy") {
      on = {m["text"].s(), nullptr, {}, {m["concealed"].yes(), m["remote"].yes()}};
      if (m["png"].kind() == Json::String) {
        const std::string png = js::unbase64(m["png"].s());
        on.picture = made(png);
        if (m["huge"].yes()) on.picture = std::make_shared<const Picture>(Picture{"", on.picture->w, on.picture->h, on.picture->look, on.picture->thumb});
      }
      for (const Json &f : m["formats"].list()) on.formats.push_back(f.s());
      if (m["tell"].yes() && !state["sys"].is("linux")) clip->copied(Clip::Copy{on.info.concealed, on.info.remote, m["initial"].yes()});
    } else if (op == "quiet") quiet = m["text"].s();
    else if (op == "switch") clip->sendIfChanged(m["why"].s());
    else if (op == "request") clip->request();
    else if (op == "again") clip->copyHistory(size_t(m["n"].i()));
    else if (op == "clear") clip->clearHistory();
    else if (op == "pin") clip->pinHistory(size_t(m["n"].i()), m["on"].yes());
    else if (op == "end") clip.reset(), pass(10000);
  }
};

} // namespace

int main() {
  World w;
  for (std::string l; std::getline(std::cin, l);) {
    Json m;
    if (!Json::parse(l, m)) return 2;
    w.op(m);
    std::cout << std::exchange(w.said, Json::List{}).text() << '\n';
  }
  return 0;
}
