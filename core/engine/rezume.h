// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume: what is in use on one device, to go on with on the other (shared/rezume.js, where it's written how). A tab, a
// document, a phone's app or an app's window; offered while it's in front, taken by the other side. engine/test/rezume.js
// holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

namespace td {

class ReZume {
public:
  using S = std::string;
  using Text = std::function<void(const S &)>;
  using Yes = std::function<void(bool)>;
  struct Window { // between two computers
    std::function<bool()> canSend;
    std::function<bool(const S &app)> send;
    std::function<void(bool on, std::function<void()> done)> accept;
    std::function<void(const S &app)> stop; // "": all of ours
  };
  struct Live { // rzlive.h
    std::function<void(const S &path, std::function<void(const Json &info, const S &why)>)> share;
    std::function<void(const Json &info, std::function<void(const S &path, const S &why)>)> mount;
    std::function<void()> stop;
  };
  struct Adb { // the phone through wireless debugging
    std::function<void(Text)> front; // the app in front there
    std::function<void(const S &url, Yes)> openUrl;
  };
  struct Watch { // the Mac: called when what's in front changes
    std::function<void(std::function<void()> changed, Yes)> start;
    std::function<void()> stop;
  };
  struct Hooks {
    std::function<Json()> cfg; // settings.rezume
    std::function<void(const char *list, const Json &)> put; // its allowlists, changed
    std::function<void()> save; // … and to the disk
    std::function<void(const Json &)> send;
    std::function<Json()> peer; // {os, name} or null
    std::function<void(std::function<void(const Json &)>)> detect;
    std::function<void(const S &app, Text)> appIcon; // a data: URL
    std::function<void(const S &path, std::function<void(double)>)> size; // of a file; under 0: there is none
    std::function<void(const S &)> openUrl, openFile;
    std::function<void(const S &app, const S &name)> openPhoneApp;
    std::function<bool(const S &path, const S &batch)> sendFile;
    std::function<void(const S &batch)> expectFile;
    std::function<const Adb *()> adb; // while it's ready
    std::function<Json()> phoneApps;
    std::function<void(const Json &offer, const Json &ways, Text)> pick; // "": closed
    std::function<void(const S &app, std::function<void(const Json &)>)> position; // mediapos.h
    std::function<bool(const S &keys, std::function<void()>)> hold; // a shortcut
    std::function<void(const S &keys)> release;
    std::function<void()> change;
    std::function<void(const Json &)> offer; // a new one to show; null: none any more
    std::function<void(const S &title, const S &how)> opened;
    Text log;
    std::unique_ptr<Window> window;
    std::unique_ptr<Live> live;
    std::unique_ptr<Watch> watch;
  };
  ReZume(Clock &clock, Hooks h);
  ~ReZume();
  ReZume(const ReZume &) = delete;
  ReZume &operator=(const ReZume &) = delete;

  bool enabled() const { return cfg()["on"].yes(); }
  void welcome(), closed();
  bool message(const Json &m); // rz.*; false: none of these
  void apply(); // the settings changed
  void take(const S &how = {});
  void dismiss(const S &id = {});
  void push(Yes done = {}); // what was last in front here, there now
  void front(Yes done = {}); // … what is in front this moment: the shortcut
  void allow(const S &list, const S &app, bool on), forget(const S &list, const S &app);
  bool received(const Json &batch); // {kind, ok, placed}: true: ours
  const Json &incoming() const { return incoming_; }
  Json view();
  void shutdown();

private:
  using Done = std::function<void()>;
  Json cfg() const { return h_.cfg(); }
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void reset(bool ended);
  bool windowsOn() const, canSendWindows() const, canMirror() const;
  bool allowed(const char *list, const Json &a);
  void went(const char *list, const S &app);
  void saveSoon();
  Json policy() const;
  void hotkey(const S &want);
  void frontOnce(int64_t from, int left, Yes done);
  void timers();
  void every(int ms), askEvery();
  void poke(int64_t at);
  void tick(Done done = {});
  void looked(const Json &a, Done done);
  void clean(const Json &a, std::function<void(const Json &)> then);
  Json pickFrom(const Json &a);
  void icon(const S &app, Text then);
  void offerIt(const Json &a, bool push, Done done = {});
  void clearOut();
  void taken(const S &id, const S &how), sendWindow(const S &id, const Json &s);
  void refuse(const S &id, const S &why);
  void policyOf(const Json &m), again();
  bool shows(const Json &o) const;
  void offered(const Json &m), fill(Json &o), show(const Json &o), drop(bool quiet = false);
  Json ways(const Json &o) const;
  void takeIt(Json o, S how, bool chosen = false); // chosen: in the chooser
  void mountLive(const Json &info), failed(const S &why);
  void say(const S &message); // for the tab
  void askPhone();
  Json rows(const char *list);
  S knownIcon(const S &app);

  Clock &clock_;
  Hooks h_;
  Json theirs_; // their policy, or null
  Json out_, incoming_, seen_, last_, waiting_, wantWin_; // each as today's, or null
  std::vector<std::pair<S, Json>> sent_;
  S winOut_, message_, why_, held_, hotkeyError_;
  std::vector<S> dismissed_;
  std::map<S, S> icons_;
  std::set<S> iconAsks_;
  bool watching_ = false, busy_ = false, asking_ = false, over_ = false;
  int watchGen_ = 0, timer_ = 0, pokeTimer_ = 0, adbTimer_ = 0, saveTimer_ = 0, ttl_ = 0;
  int64_t pokeAt_ = 0, lastTick_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
