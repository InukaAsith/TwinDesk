// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/deck.js: the Deck on this computer. A phone or a TwinDesk Web device shows the tiles, this computer keeps the
// layout (settings.deck, deckmodel.h) and runs them. The words between the two (deck.*) are described there.
// Decks is all of them, with this computer's Deck page; Deck is one device's session. It waits for nothing: whatever asks
// the system is a hook that answers later, on the same thread.
#pragma once
#include "json.h"
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace td {

// What the Deck asks of the system (shared/deck-sys.js, decksys.h).
class DeckSys {
public:
  using Reply = std::function<void(const std::string &why, const Json &)>; // why "": it worked
  virtual ~DeckSys() = default;
  virtual Json caps() = 0;
  virtual Json displays() = 0; // [{id, name, main, x, y, w, h}], in the coordinates wins and frame use
  virtual Json perf(const Json &state) = 0; // {cpu, ram, temp?}
  virtual std::vector<std::string> winKeys(const std::string &what) = 0; // Linux: the desktop's own keys for it
  // audio | volume {input?, level?, mute?} | setDefault {id, input} | mix | mixSet {name, level?, mute?} | spotify {what, uri?} | bt |
  // btRadio {on} | btConnect {id, on} | bright | setBright {id, level} | wins | frame {wid, x, y, w, h} | desks | deskGo {id} |
  // deskMove {wid, id} | winOp {wid, op} | sys {what} | state | apps | openApp {id} | open {path} | script {path} | url {url}
  virtual void ask(const char *what, Json args, Reply done) = 0; // done may come inside the call
};

class Deck;

class Decks {
public:
  using Reply = DeckSys::Reply;
  struct Hooks {
    std::string platform; // mac, win, linux
    std::function<Json(const char *key)> get; // settings: deck, deckOff, deckObs, deckGitHub
    std::function<void(const char *key, Json v)> set; // … kept at once
    std::function<bool(const char *cmd, Json args)> send; // the helper; false: it isn't running
    std::function<void(const char *cmd, Json args, Reply)> request;
    std::function<void(std::function<void(const std::string &text)>)> clipboard;
    std::function<void()> changed;
    std::function<int(int ms, std::function<void()>)> after;
    std::function<void(int)> cancel;
    // OBS Studio (obs.h), the coding agents and GitHub (deckagents.h); missing: none.
    std::function<void(Reply)> obsState; // never fails: {on: false, why}
    std::function<void(const std::string &what, const std::string &name, Reply)> obsRun;
    std::function<void()> obsClose;
    std::function<void(bool quota, Reply)> agents;
    std::function<void(const std::string &repo, const std::string &branch, Reply)> build;
    std::function<std::string(const std::string &)> seal; // a password as it's kept
  };
  struct Session {
    std::function<void(Json)> send;
    std::function<Json()> current; // {os, name, transport} of the device that's there, or null
    bool web = false; // TwinDesk Web's
  };
  Decks(Hooks h, DeckSys &sys) : on_(std::move(h)), sys_(sys) {}
  ~Decks();
  Decks(const Decks &) = delete;

  std::unique_ptr<Deck> add(Session s); // one device's; gone with it. All of them before this

  bool isOn() const { return !on_.get("deckOff").yes(); }
  Json layout() const;
  Json can();
  Json view(); // {on, near, surface, layout, can, caps, platform}, null: nobody here

  // This computer's Deck page.
  Json save(const Json &layout);
  void turn(bool on);
  void exec(const Json &action, Reply done);
  void apps(Reply done) { sys_.ask("apps", Json(), std::move(done)); }
  void state(bool obs, bool mix, Reply done);
  void board(bool pictures, Reply done); // plugins ask too
  bool press(const std::vector<std::string> &codes) const; // false: the helper isn't running
  bool gitHub(const Json *token); // null: only asks; Json(): takes it out; "" keeps it. → whether there's one
  Json obsConfig();
  void setObs(const Json &v, Reply done);

private:
  friend class Deck;
  Deck &any();
  const Hooks on_;
  DeckSys &sys_;
  std::vector<Deck *> all_;
  std::unique_ptr<Deck> own_; // when the page needs one and no device is here
};

class Deck {
public:
  ~Deck();
  Deck(const Deck &) = delete;

  void client(); // a device is there
  void closed();
  void message(const Json &m); // deck.*; the others are passed over
  void switched(); // the page's switch
  bool nigh() const; // `near` is a word of Windows'
  const Json &surface() const { return surface_; } // {name} of the device with a Deck, or null
  static bool ours(const std::string &t) { return t.compare(0, 5, "deck.") == 0; }

  static constexpr int kRunGap = 40, kSetGap = 60, kRest = 300, kArrangeWait = 400;

private:
  friend class Decks;
  using Reply = DeckSys::Reply;
  struct Slide {
    double value = 0;
    bool waits = false, busy = false;
    int timer = 0;
  };
  struct Arrange;
  Deck(Decks &d, Decks::Session s);
  template <class F> auto mine(F f); // called only while we're there
  Json current() const { return s_.current ? s_.current() : Json(); }
  bool phone() const;
  bool ble() const { return current()["transport"].is("ble"); }
  bool live() const { return surface_.kind() != Json::Null && d_.isOn(); }
  void send(Json m) { if (s_.send) s_.send(std::move(m)); }
  void done(const std::string &id, const std::string &why, bool ok);
  void offer();
  void off();
  void layout();
  void run(const std::string &id);
  void set(const std::string &id, double value, const std::string &app, const Json &mute);
  void slide(const std::string &key, const Json &action, double value);
  void slideNow(const std::string &key, const Json &action);
  void pushState(bool obs = false, bool mix = false);
  void state(bool obs, bool mix, Reply done);
  void exec(const Json &action, Reply done);
  void steps(std::shared_ptr<const Json> all, size_t n, Reply done);
  void sys(const char *what, Json args, Reply done) { d_.sys_.ask(what, std::move(args), std::move(done)); }
  void win(const std::string &what, Reply done);
  void wins();
  void board(bool pictures, Reply done);
  void icons(const Json &all, Reply done);
  Json sets();
  void place(const Json &m);
  void arrange(const Json &m);
  void look(std::shared_ptr<Arrange> a, int again);
  void put(std::shared_ptr<Arrange> a, size_t left);
  void open(std::shared_ptr<Arrange> a, size_t n);
  void launch(const std::string &key, Reply done);

  Decks &d_;
  const Decks::Session s_;
  Json surface_;
  bool asked_ = false, busy_ = false, winsBusy_ = false;
  std::map<std::string, Slide> slides_;
  int rest_ = 0; // all of them at rest: the levels are told again
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
