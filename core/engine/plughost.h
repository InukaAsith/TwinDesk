// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Runs the plugins that are on: shared/plugin-host.js, with each plugin's script in a program of its own (plugrun.h) instead of in
// TwinDesk itself. Here is everything that isn't the script: the same plugin on the other computers, who may use it here, what the
// person allows first, its settings and what it draws. engine/test/plughost.js holds it against today's.
//
// A JSON object a line. To the script: start (its manifest and what ctx says at once), is (some of that changed), settings, call,
// peer, draw, state, a (an answer), click, revoked, stop. From it: on, failed, op, takes, draws, changed, save, secret, send, ask, do, a, log.
#pragma once
#include "child.h"
#include "plugmodel.h"
#include <set>

namespace td::plug {

using Reply = std::function<void(bool ok, Json value)>; // ok: the value; else why not. Once, on the loop

class PluginHost {
public:
  struct Device {
    std::string id, name, os;
    bool ble = false; // over Bluetooth
    bool web = false; // TwinDesk Web's: for plugins' pages on phones alone
  };
  struct Hooks {
    std::string system, arch, version;
    std::string dir, data; // <settings>/plugins, <settings>/plugin-data
    bool mesh = false;
    std::vector<std::string> command; // the program a script runs in
    std::function<std::vector<Device>()> devices = [] { return std::vector<Device>(); }; // connected now
    std::function<bool(const std::string &to, const Json &m)> send = [](const std::string &, const Json &) { return false; };
    // Kept in plugins.json, by plugin.
    std::function<Json(const std::string &id)> settings, access, grants, secrets;
    std::function<void(const std::string &id, const Json &)> saveSettings, saveAccess, saveGrants;
    std::function<void(const std::string &id, const std::string &key, const std::string &text)> saveSecret;
    std::function<Json()> here = [] { return kEmpty(); }; // name, me, language, received
    // notify {title, body, n}, open {target}, openPage, pick {folders}, clipRead, clipWrite {text}
    std::vector<std::string> gives = {"peer", "devices", "notify", "open", "files", "clipboard"}; // what a script can have so far
    std::function<void(const std::string &id, const Json &what, const Reply &)> act = [](const std::string &, const Json &, const Reply &r) { r(false, "not here"); };
    // TwinDesk's own question → once, hour, always, deny. Returns what takes it back.
    std::function<std::function<void()>(const std::string &id, const std::string &name, const std::string &cap, const std::string &why, bool all, std::function<void(const std::string &)>)> ask;
    std::function<void(const std::string &id)> stopped = [](const std::string &) {}; // its windows go
    // What a script asks of the app through today's code (plugapp.h). With `now` in args
    // its script waits for the answer: soon, but what takes work (a picture) still belongs on a thread of its own, answered back on this loop.
    std::function<void(const std::string &id, const std::string &what, const Json &args, const Reply &)> app = [](const std::string &, const std::string &, const Json &, const Reply &r) { r(false, "Not in this app"); };
    std::function<void(const std::string &name, bool on)> watch = [](const std::string &, bool) {}; // someone listens for it: event(name)
    std::function<void(const std::string &id)> ended = [](const std::string &) {}; // its program is gone, after what it still undid
    std::function<void(const std::string &id)> push = [](const std::string &) {}; // something of it changed; "": of any
    std::function<void(const std::string &id)> refreshed = [](const std::string &) {}; // ctx.refresh(): state() is another
    std::function<void(const std::string &)> log = [](const std::string &) {};
  };
  PluginHost(Loop &loop, Hooks h);
  ~PluginHost();
  PluginHost(const PluginHost &) = delete;
  PluginHost &operator=(const PluginHost &) = delete;

  // From the session or the mesh.
  void up(const std::string &id);
  void down(const std::string &id);
  void message(const Json &m, const std::string &from); // t: plugin.hi, plugin, plugin.ph, and any that wants() names
  bool wants(const std::string &type) const { return watched_.count("msg:" + type); } // a script listens for messages of that type
  void event(const std::string &name, const Json &v, const std::string &id = ""); // v: a list, what its listeners get; id: that plugin's alone
  // Bytes for its own pages (shared/plugin-stream.js): {what} → {n, size, type} or null; {n, at, len} → base64; {off: n}.
  void stream(const std::string &id, const Json &ask, const Reply &r);
  // A file of its page on phones, for a device of TwinDesk Web (shared/web/pluginnet.js); path empty: it has none for it. html: the page itself.
  struct PhoneFile {
    std::string path;
    bool html = false;
  };
  PhoneFile phoneFile(const std::string &id, const std::string &dev, const std::string &name) const;

  void run(const std::string &id, std::function<void(const std::string &error)> started = nullptr); // started: "" once its script ran
  void stop(const std::string &id, std::function<void()> gone = nullptr); // gone: its program has ended, so its folder is free
  void stopAll(std::function<void()> gone = nullptr);
  bool running(const std::string &id) const { return live_.count(id); }
  const Json &manifestOf(const std::string &id) const; // a running one's; null: it isn't

  void call(const std::string &id, const std::string &op, const Json &args, const Reply &r);
  bool setSettings(const std::string &id, const Json &partial);
  bool allow(const std::string &id, const std::string &dev, const std::string &how); // always, hour, no
  bool grant(const std::string &id, const std::string &cap, const std::string &how); // ask, hour, always, no
  void view(const std::string &id, std::function<void(Json)> r); // for the Plugins window
  void surface(const std::string &id, const std::string &kind, const std::string &what, std::function<void(Json)> r); // page, card, general
  void state(const std::string &id, std::function<void(Json)> r); // for its own pages
  void clicked(const std::string &id, int n); // a notification of its
  void hereChanged(); // the name, the language…

  // What the person allows first (a Cap with ask): done once they do, now or before. once: only this time.
  using Allowed = std::function<void(bool ok, bool once)>;
  void guard(const std::string &id, const std::string &cap, const std::string &why, bool all, Allowed done);
  bool still(const std::string &id, const std::string &cap, bool once) const; // it wasn't taken back since
  void used(const std::string &id, const std::string &cap);
  std::string granted(const std::string &id, const std::string &cap) const;

private:
  static Json kEmpty() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
  struct Guard {
    bool asking = false;
    std::function<void()> back; // takes the question back
    std::vector<Allowed> after;
    int64_t quiet = 0, used = 0;
    int timer = 0;
  };
  struct Live {
    std::string id;
    Json m;
    std::unique_ptr<Child> child;
    std::function<void(const std::string &)> started;
    std::set<std::string> ops, takes, draws, refused;
    std::map<double, Reply> waits; // what its script will answer
    std::map<std::string, Guard> guards;
    int ends = 0;
    std::set<std::string> watches;
    Json pages; // {page} or {scene}: what it has for phones
    bool phones = false;
  };
  using LivePtr = std::shared_ptr<Live>;
  struct Ending {
    LivePtr live;
    std::vector<std::function<void()>> gone;
    int timer = 0;
  };
  struct Asked {
    std::string to, plugin;
    double q;
    int timer;
  };

  LivePtr live(const std::string &id) const;
  void heard(const LivePtr &l, const Json &m);
  void ask(const LivePtr &l, Json m, Reply r, int ms = 0); // ms: no longer than that
  void fail(const LivePtr &l, const std::string &e, const std::string &why);
  void hi(const Json &m, const std::string &from);
  void sayHi(const std::string &to = "");
  void msg(const Json &m, const std::string &from);
  void changed();
  void app(const LivePtr &l, const Json &m, const Reply &r);
  void watch(const LivePtr &l, const std::string &name, bool on);
  void over(const LivePtr &l); // nothing of it is left
  void phoneMsg(const Json &m, const std::string &from);
  void tellPhones(const std::string &only = "");
  std::vector<Device> here(bool web = false) const;
  void tell(const LivePtr &l, bool peers); // its devices, and who isn't allowed
  Json devices(const Live &l) const;
  Json everyone() const;
  Json refusedOf(const std::string &id) const;
  bool mayUse(const std::string &id, const std::string &dev) const;
  void refuse(Live &l, const std::string &from);
  void revoked(const LivePtr &l, const std::string &dev);
  void ends(const LivePtr &l);
  void guardEnds(const LivePtr &l, const std::string &cap);
  void grantTo(const LivePtr &l, const std::string &cap, const std::string &how);
  Json devicesView(const Live &l) const;
  Json grantsView(Live &l) const;
  void settingRows(const Live &l, Json &cards) const;
  static bool has(const Live &l, const std::string &cap) { return asksFor(l.m, cap); }

  Loop &loop_;
  const Hooks h_;
  std::map<std::string, LivePtr> live_;
  std::vector<std::string> order_; // of live_, as they were started
  std::map<std::string, std::string> errors_; // why it stopped
  std::map<std::string, Json> peers_; // device → {plugin: version}
  std::map<std::string, std::shared_ptr<Ending>> ending_; // programs that still end
  std::map<double, Asked> asks_;
  std::set<std::string> takers_; // the devices whose TwinDesk takes files for plugins
  std::map<std::string, std::set<std::string>> watched_; // what's listened for → by whom
  std::map<std::string, std::set<std::string>> held_; // phone → who has it send its calls and messages here
  bool paged_ = false; // a plugin had something for phones: until then they get no word
  std::map<std::string, std::string> told_; // phone → what it was told is there for it
  double seq_ = 0;
  std::string said_ = "{}";
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td::plug
