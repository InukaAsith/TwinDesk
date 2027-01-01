// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Updates TwinDesk where it's installed (shared/selfupdate.js): downloads the release's file, checks it against the SHA-256
// GitHub gives for it, else its size, and puts it in.
//   mac       the app from the disk image, signed as this one is (so macOS keeps the permissions it gave), is swapped in once this
//             one has quit; this one is kept until the new one says it's up, and comes back if it doesn't (#204)
//   win       the release's installer, silently: one question from Windows; it closes TwinDesk and starts the new one
//   appimage  the new file replaces the one this runs from
//   deb       apt-get (else dpkg) through pkexec. Other Linux installs (AUR, Nix, a folder): not here
// All of it is on a thread of its own: a hash of 100 MB or a password prompt holds nothing up.
#pragma once
#include "fetch.h"
#include "program.h"
#include "updates.h"

namespace td {

class SelfUpdate final : public Updates::Self {
public:
  struct System {
    std::string platform; // "mac", "win", "linux"
    std::string dir; // where downloads go: "updates" in the settings folder. Everything in it is ours to delete
    std::string exe; // this program
    std::string appimage; // $APPIMAGE
    bool installed = false; // not run from the source
    std::function<void()> quit, exit; // quit: as a person does. exit: now, when something held that up for 15 s
    std::function<void(const std::string &exe)> relaunch; // start this once we've ended
    std::function<void(const std::string &)> log = [](const std::string &) {};
    int quitMs = 300; // an update asked for by another device: later, so that its answer still leaves
    // Stand-ins, for tests. The first three are asked on the thread too.
    std::function<Program::Result(const std::vector<std::string> &, int ms)> run;
    std::function<bool(const std::vector<std::string> &)> alone;
    std::function<bool(const std::string &)> there;
    bool plain = false; // http:// too
  };
  static constexpr int kStartedMs = 90 * 1000, kForceQuitMs = 15000;

  SelfUpdate(Loop &loop, Clock &clock, System s);
  ~SelfUpdate() override;

  std::string kind() const override { return kind_; } // "mac", "win", "appimage", "deb"; "deb?" before check()
  void check(std::function<void()> done) override;
  bool fits(const Json &download) const override;
  void download(const Json &download, std::function<void(double)> progress, std::function<void(const std::string &file, const std::string &error)> done) override;
  void install(const std::string &file, const std::string &version, Done done) override;
  void markStarted() override;
  void quitAfter(int ms) { s_.quitMs = ms; }
  std::string failed() const { return failed_; } // the version that didn't start, and was taken back

  static std::string swapScript(); // the Mac's

private:
  struct Away { // the way back from a thread, until we're gone
    std::mutex lock;
    Loop *loop;
  };
  struct Ran { // what the thread did
    std::string error, log, relaunch;
    bool quit = false;
  };
  // job on a thread, what it gives back on the loop
  template <class T> void apart(std::function<T()> job, std::function<void(T)> then);
  void quit();
  static Ran mac(const System &s, const std::string &dmg, const std::string &version);
  static std::string macCheck(const System &s, const std::string &app, const std::string &staged, const std::string &version);
  static Ran win(const System &s, const std::string &setup);
  static Ran appimage(const System &s, const std::string &file);
  static Ran deb(const System &s, const std::string &file);

  Clock &clock_;
  System s_;
  std::string kind_, failed_;
  std::shared_ptr<Away> away_;
  std::unique_ptr<Fetch> fetch_;
  int quitting_ = 0, forced_ = 0;
};

} // namespace td
