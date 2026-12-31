// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plugins in the app (docs/plugins.md): what's installed and on, the store, installing, updating, and what the Plugins window
// (General › Plugins & Modules) and the main window ask. shared/plugins-app.js; the windows themselves are the app's.
// <settings>/plugins/<id>/ the plugins, plugin-data/<id>/ their files, plugins.json what's on and their settings: the same files.
// Checking, unpacking, copying and deleting are on disk threads. engine/test/plugins.js holds it against today's.
#pragma once
#include "disk.h"
#include "plughost.h"
#include "plugstore.h"

namespace td::plug {

class Plugins {
public:
  using Got = std::function<void(bool ok, std::string bytes)>; // else why not. On the loop, never inside the call
  using Answer = std::function<void(Json)>;
  struct Hooks {
    // devices, send, command, act, ask, here, stopped, gives, system, arch, version, mesh, log; the rest is filled in here.
    // act isn't asked for openPage.
    PluginHost::Hooks host;
    std::string root; // the settings' folder
    // A download; what it returns, let go, ends it. storeGet (plugget.h) is the real one.
    std::function<std::shared_ptr<void>(const std::string &url, size_t most, int ms, Got)> get;
    std::function<std::string(const std::string &)> seal, unseal; // safe.h keep, unkeep
    std::function<bool()> updates = [] { return true; }; // the app's own checks are on
    std::function<Json()> settings = [] { return Json(); }; // the app's: ui.style, ui.themeAccent
    std::function<Json()> modules = [] { return Json(); }; // modules.js view(): off, gone, atStart
    bool pro = false; // Login & UAC and Phone unlock are built in
    std::function<bool()> main = [] { return true; }; // the main window is there
    std::function<void(const Json &)> toMain = [](const Json &) {}; // "plugins-ui": {restart, changed}
    std::function<void(const Json &)> toWindow = [](const Json &) {}; // "plugins": the view
    std::function<void(const Json &)> feature = [](const Json &) {}; // "plugins-feature", to the main window: switch it
    std::function<void(const std::string &)> show = [](const std::string &) {}; // the Plugins window is open: to the front, "plugins-show" this one unless ""
    std::function<void(const Json &)> window = [](const Json &) {}; // open it: {accent, show}
    std::function<void(const Json &skins)> skins = [](const Json &) {}; // look.js setSkins; also at start, when there are any
    std::function<void(const Json &)> look = [](const Json &) {}; // actions.setLook
    std::function<void(const std::string &tab)> goTab; // none: no such place
    std::function<bool(const std::string &id)> page = [](const std::string &) { return false; }; // its own window; false: it has none
    std::function<bool(const std::string &id, const std::string &what, const Json &rect)> surface = [](const std::string &, const std::string &, const Json &) { return false; };
    std::function<void(std::function<void(const std::string &file)>)> pick = [](std::function<void(const std::string &)> r) { r(""); }; // a .tdplugin or a twindesk-plugin.json
    std::function<void()> relaunch = [] {};
    std::string store = kStore, releases = kReleases, key = kKey;
    bool dev = false; // another store: no serial kept
  };
  Plugins(Loop &loop, Disk &disk, Hooks h);
  ~Plugins();
  Plugins(const Plugins &) = delete;
  Plugins &operator=(const Plugins &) = delete;

  Json query(); // what the main window's address carries: plug, skins, themeAccent. Fixed until it loads again
  void fromMain(const Json &a, Answer r); // ipc "plugins" of the main window
  void fromWindow(const Json &a, Answer r); // of the Plugins window
  void windowClosed();
  bool openPage(const std::string &id);
  void view(Answer r);
  Json switches(); // ctx.control.plugins
  Json setOn(const std::string &id, bool on);
  void quit(std::function<void()> gone); // before the app ends

  PluginHost *host() { return host_.get(); } // none until one is on
  // From the session or the mesh.
  void up(const std::string &id) { if (host_) host_->up(id); }
  void down(const std::string &id) { if (host_) host_->down(id); }
  void message(const Json &m, const std::string &from) { if (host_) host_->message(m, from); }

private:
  using Why = std::function<void(const std::string &)>;
  void load();
  void save();
  bool may(const std::string &id) const;
  const Json &installed(const std::string &id) const { return cfg_["installed"][id]; }
  std::vector<std::string> ids() const;
  std::string dir(const std::string &id) const;
  Json manifestOf(const std::string &id) const; // null: gone from the disk
  Json contributions() const;
  bool restart() const;
  bool stale(const std::string &id) const;
  void readLooks(const std::string &id);
  Json looks() const;
  void setLooks(const std::string &id);
  PluginHost &theHost();
  void run(const std::string &id);
  void stop(const std::string &id, std::function<void()> gone = nullptr);
  void push(const std::string &id = "");
  void arm();
  void check();
  void later(int ms, std::function<void()> fn);

  void get(const std::string &url, size_t most, int ms, Got done);
  void refresh(std::function<void()> done = nullptr);
  void count(std::function<void()> done = nullptr);
  void countPage(int page, std::shared_ptr<Json> counts, std::function<void()> done);
  void putCounts();
  void keepIcons();
  Json icons();
  Json about(const std::string &id) const;
  const Json *entry(const std::string &id, bool fits = false) const; // the store's
  const Json *updateOf(const std::string &id) const;
  void install(const std::string &id, Answer r);
  void manual(Answer r);
  void place(const std::string &source, std::function<std::string(const std::string &tmp)> fill, const Json &want, Answer r);
  void uninstall(const std::string &id, Answer r);
  Json features() const;
  void feature(const std::string &id, bool on, bool gone, Answer r);
  void open(const Json &a);
  void act(const Json &a, Answer r);

  Loop &loop_;
  Disk &disk_;
  const Hooks h_;
  Json cfg_, opened_, list_, counted_, kept_; // list_: null until asked
  std::unique_ptr<PluginHost> host_;
  std::string listError_, working_, loaded_;
  bool window_ = false, isLoaded_ = false, told_ = false, quitting_ = false, armed_ = false, asking_ = false;
  std::vector<std::function<void()>> asked_; // refresh() is on its way
  std::map<std::string, Json> themes_;
  std::vector<std::string> themed_; // of themes_, in their order
  std::set<std::string> codeless_, changed_;
  std::set<int> timers_;
  std::map<int, std::shared_ptr<void>> gets_;
  int pushTimer_ = 0, mainTimer_ = 0, getSeq_ = 0;
  int64_t countedAt_ = 0;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td::plug
