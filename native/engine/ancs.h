// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone with no app on it, over Bluetooth: its notifications and calls (Apple's ANCS), what it plays (AMS) and its battery.
// shared/{ancs,ancsfeed,ancslog,ancsmanager,ancsapp}.js. The radio is a helper's (a piece of each system's): it's told what to do by
// name, and what it says comes to event(). Everything here is off until one of the four is switched on and an iPhone is known.
// On the main thread; its contacts and texts are ancspeople.h, its calls here ancscall.h.
#pragma once
#include "json.h"
#include "loop.h"
#include <map>
#include <memory>
#include <optional>
#include <set>

namespace td {

class AncsBook;
class AncsText;
class AncsCalls;
class AncsApp;

// The bytes to signals, and the writes the protocol needs.
class AncsFeed {
public:
  struct Want {
    bool notif = false, call = false, media = false, battery = false;
    bool any() const { return notif || call || media || battery; }
  };
  struct Hooks {
    std::function<void(const char *uuid, const std::string &bytes)> write;
    std::function<void(const Json &)> notif, media;            // media {none: true}: nothing
    std::function<void(const Json &call)> call;                // {name, uid, can}; null: none rings
    std::function<void(int level)> battery;
    std::function<int64_t()> now;
  };
  AncsFeed(Hooks h, Want want) : h_(std::move(h)), want_(want) {}
  void want(Want w);
  void ready();
  void closed();
  void data(const std::string &uuid, const std::string &bytes); // what one of its characteristics said
  void media(const std::string &a);
  void act(const Json &uid, bool yes); // on a notification: Answer, or its other

private:
  void subscribe();
  void source(const std::string &b);
  void attributes(const std::string &b);
  void playing(const std::string &b);
  void reset();
  const Hooks h_;
  Want want_;
  struct Asked { int category; int flags; };
  bool ready_ = false;
  std::map<uint32_t, Asked> asked_;
  std::set<uint32_t> calls_;
  std::map<std::string, std::string> apps_; // their names
  std::set<std::string> appsAsked_;
  struct { std::string title, artist, album; double duration = 0; } track_;
  struct { std::string name; bool playing = false; double elapsed = 0; int64_t at = 0; } player_;
};

// What the Calls and Messages pages list: iOS gives no history. In memory only.
class AncsLog {
public:
  struct Call {
    int id = 0;
    std::string type = "in", name, number, app;
    int64_t at = 0, dur = 0;
    Json json() const;
  };
  struct Text {
    int64_t at = 0;
    std::string text, from;
    bool mine = false, maybe = false;
  };
  struct Thread {
    std::string key, app, appName, name;
    bool sms = false;
    std::vector<Text> items;
    int unread = 0;
    int64_t at = 0;
    Json json() const;
  };
  explicit AncsLog(Clock &clock) : clock_(clock) {}
  std::shared_ptr<Call> call(Call c); // at 0: now
  void change(const std::shared_ptr<Call> &c, const std::function<void(Call &)> &fn);
  void missed(const Json &n);
  void text(const Json &n);
  void mine(const std::string &key, const std::string &text, bool maybe);
  void seen(const std::string &key);
  void clear(bool calls);
  std::shared_ptr<Thread> thread(const std::string &key) const;
  Json calls() const;
  std::vector<std::shared_ptr<Thread>> threads() const; // the newest first
  int stamp = 0, unread = 0;

private:
  Clock &clock_;
  int next_ = 0;
  std::vector<std::shared_ptr<Call>> calls_;
  std::vector<std::shared_ptr<Thread>> threads_; // as they came
};

class Ancs {
public:
  struct Hooks {
    std::function<void(const std::string &cmd, const Json &args)> helper;
    std::function<void(const Json &)> notif;   // one to show
    std::function<void()> call;                // ringing() changed
    std::function<void()> change;              // the view
    std::function<void(const Json &dev)> save; // {addr, name}: the iPhone it linked to
    std::function<std::string()> key;          // 16 hex digits nobody can guess
    bool selfRetry = false;                    // the helper tries again by itself (the Mac's)
    bool windows = false;                      // unlinked, it's whichever is paired
  };
  // settings: settings.ancs, cleaned.
  Ancs(Clock &clock, const Json &settings, Hooks h);
  ~Ancs();
  Ancs(const Ancs &) = delete;
  Ancs &operator=(const Ancs &) = delete;

  static Json clean(const Json &a);
  static Json merge(const Json &now, const Json &part); // a change from the window: mode and switches kept in step

  // The helper: it runs (again), said something, is gone.
  void up();
  void event(const std::string &name, const Json &ev);
  void exit();

  void device(std::string addr); // its Bluetooth address; "": none
  void applySettings();
  void changed() { h_.change(); }
  void scan();
  // Pairing it from here. watch: no app there, this computer shows itself as an accessory. tell: its session. → what the popup shows
  Json bond(const std::string &name, bool watch, const std::function<void(const Json &)> &tell);
  void bondStop(const std::function<void(const Json &)> &tell);

  Json view(const Json &nigh = Json::List{}) const;
  // The pages. log and contacts answer here; reply through done.
  Json act(const Json &m, std::function<void(const Json &)> done = {});
  void media(const std::string &a) { feed_.media(a); }
  void callAction(const Json &uid, bool answer) { feed_.act(uid, answer); }
  Json phoneMedia(const Json &view) const; // the app's when it says something, else this
  bool mediaButton(const Json &view, const std::string &a);

  bool linked() const { return linked_; }
  const std::string &addr() const { return addr_; }
  const std::string &name() const { return name_; }
  std::string deviceName() const; // else the one it had
  const Json &ringing() const { return ringing_; }
  bool wantsCalls() const { return want().call && !addr_.empty() && !pairing(); }
  bool running() const { return !started_.empty(); }
  std::string nameOf(const std::string &number) const;
  int stamp() const;

  AncsLog log;
  // Set once made; each may be missing.
  AncsBook *book = nullptr;
  AncsText *text = nullptr;
  AncsCalls *hands = nullptr;
  AncsApp *app = nullptr;

private:
  AncsFeed::Want want() const;
  bool pairing() const;
  void apply();
  void bonded(const Json &ev);
  void down(const std::string &why);
  Json now() const;
  Clock &clock_;
  const Json &s_;
  const Hooks h_;
  bool linked_ = false, had_ = false;
  std::string name_, why_, addr_, started_;
  Json ringing_, media_, level_, caps_, found_, pair_;
  size_t tries_ = 0;
  int timer_ = 0;
  AncsFeed feed_;
};

// The TwinDesk app on that iPhone: told how the two are linked, and given what its pages list when they ask.
class AncsApp {
public:
  struct Peer { std::string id; int session = 0; };
  struct Paired { std::string id, os, name; };
  struct Hooks {
    std::function<std::vector<Paired>()> paired;
    std::function<std::string()> mode;
    std::function<void(const Peer &, const Json &)> send;
  };
  AncsApp(Ancs &ancs, Hooks h) : ancs_(ancs), h_(std::move(h)) {}
  void client(const Peer &p, const std::string &os);
  void closed(const Peer &p);
  void ask(const Json &m, const Peer &p);
  void tell();
  bool any() const;

private:
  bool isIt(const Peer &p) const;
  Ancs &ancs_;
  const Hooks h_;
  struct Told { Peer peer; std::string was; };
  std::vector<Told> told_;
};

} // namespace td
