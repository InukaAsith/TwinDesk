// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/deck-sys.js: the Deck's way into this computer. Its rule stays: nothing here looks like malware to an antivirus. No
// command line is ever built, and on Windows no other program is started at all:
//   Windows, Mac: every step is TwinDesk's own helper; websites, files and scripts open as a double-click opens them.
//   Linux: the desktop's own tools, run directly with their arguments, never through a shell.
#pragma once
#include "deck.h"

namespace td {

class DeckSystem : public DeckSys {
public:
  struct Hooks {
    std::string platform; // mac, win, linux
    bool x11 = false; // Linux: not on Wayland, which keeps other apps' windows to itself
    std::function<void(const char *cmd, Json args, int ms, Reply)> request; // the helper
    std::function<bool(const std::vector<std::string> &codes)> press; // Decks::press
    std::function<void(const std::vector<std::string> &command, int ms, Reply)> run; // Linux: what it says, as a text
    std::function<bool(const std::string &tool)> which; // … whether it's in PATH
    std::function<void(Reply)> apps; // … desktopapps.h: [{id, name, icon, entry}]
    std::function<std::string(const Json &entry)> launch; // … "" or why not
    std::function<void(const std::string &url, Reply)> openUrl; // in the browser, or its app
    std::function<void(const std::string &path, Reply)> openPath; // as a double-click
    std::function<int(const std::string &path)> there; // where a link leads: 0 nothing, 1 a folder or another thing, 2 a file
    std::function<Json()> displays;
    std::function<int64_t()> now;
    std::function<int(int ms, std::function<void()>)> after;
    // This computer (deckhost.h).
    std::function<bool()> thermal; // Linux: whether it says how hot it is
    std::function<void(std::function<void(const std::vector<std::pair<std::string, double>> &)>)> zones; // … each thermal zone's kind and °C. May take some ms: not on the main thread
    std::function<std::pair<double, double>()> cpu; // since it started: idle, all; the same unit
    std::function<double()> load, ram; // when that says nothing: 0–1; memory in use, 0–1
  };
  explicit DeckSystem(Hooks h) : on_(std::move(h)), linux_(on_.platform == "linux"), mac_(on_.platform == "mac"), win_(on_.platform == "win") {}
  ~DeckSystem() override { *alive_ = false; }

  Json caps() override;
  Json displays() override { return on_.displays(); }
  Json perf(const Json &state) override;
  std::vector<std::string> winKeys(const std::string &what) override;
  void ask(const char *what, Json args, Reply done) override;

private:
  using Args = std::vector<std::string>;
  using Then = std::function<void(const Json &)>;
  Reply then(Reply done, Then fn); // it failed: done says so; else fn goes on
  void request(const char *cmd, Json args, int ms, Reply done) { on_.request(cmd, std::move(args), ms, std::move(done)); }
  void run(Args a, Reply done, int ms = 8000) { on_.run(a, ms, std::move(done)); }
  void press(const std::vector<std::string> &codes, const Reply &done);
  void audio(Reply done);
  void volume(const Json &o, Reply done);
  void mix(Reply done);
  void mixSet(const Json &o, Reply done);
  void spotify(const Json &o, Reply done);
  void bt(Reply done);
  void wins(Reply done);
  void desks(Reply done);
  void deskGo(const std::string &id, Reply done);
  void sys(const std::string &what, Reply done);
  void state(Reply done);
  void apps(Reply done);
  void icons(std::shared_ptr<Json::List> l, size_t from, Reply done);

  const Hooks on_;
  const bool linux_, mac_, win_;
  Json caps_, apps_; // kept for a while
  int64_t capsAt_ = 0, appsAt_ = 0;
  std::pair<double, double> cpuWas_{-1, -1};
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
