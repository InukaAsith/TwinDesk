// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's apps on other devices and Move windows, in TwinDesk without Node.js: what linux/main.js, windows/main.js and
// their mesh/main.js make of PcApps, shared/papps-mesh.js and shared/mesh-movewin.js, and KDE's moving on Wayland. Several devices
// have an AppWindows each, on their own sessions, so windows go to more than one at once. The Mac's is MacApps, not joined yet.
#pragma once
#include "appwindows.h"
#include "apppart.h"
#include "disk.h"
#include "kdemoves.h"
#include "kvminput.h"
#include "program.h"
#include "remoteinput.h"

namespace td {

class Screens;

class AppPcApps {
#ifdef _WIN32
  static constexpr bool kWindowsHere = true;
#else
  static constexpr bool kWindowsHere = false;
#endif
public:
  struct Hooks {
    bool several = false;
    KvmInput *input = nullptr;                              // outlives this
    std::function<Screens &(const std::string &id)> screens;
    std::function<std::string()> selected;                  // several devices
    std::function<bool(const std::string &id)> select;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<std::optional<AppPeer>(const std::string &id)> peer; // connected; "": the one there is
    std::function<bool(int pid)> ours;                      // Linux: is it TwinDesk itself?
    // Copies of another computer's windows here go home by these (peerapps.h): the one with that number, the one in front.
    std::function<bool(double wid)> returnWindow;
    std::function<bool(const std::string &id)> returnFocused;
  };
  AppPcApps(AppPart part, Hooks h);
  ~AppPcApps();
  AppPcApps(const AppPcApps &) = delete;
  AppPcApps &operator=(const AppPcApps &) = delete;

  // id: "" with one device at a time.
  void welcome(const std::string &id);
  void closed(const std::string &id);
  bool message(const Json &m, const std::string &id); // true: ours
  void helperSaid(const std::string &name);
  void helperReady();
  void windowState(const std::string &id, int session, const std::string &status, const std::string &error);
  void moveWindow(const Json &ev, const std::string &to); // held with the move key, it crossed
  void modeChanged() { if (kde_) kde_->modeChanged(); }
  void power(const std::string &what);
  std::string kdeCapture() const { return kde_ ? kde_->binary() : ""; }

  void changed(const std::string &section);
  void allowed(); // a device's pair changed
  bool waits(const std::string &name, const Json &a, std::function<void(const Json &)> answer);
  void bringBack();
  bool canAdopt() const { return kWindowsHere || !wayland_; } // ReZume: an app that's open here, streamed there. One device at a time
  bool adopt(const std::string &app);
  void unadopt(const std::string &app);
  size_t moved() const;
  Json view() const;
  void shutdown(); // every window back here, while the helper is still there

private:
  struct Unit {
    std::string id;
    std::unique_ptr<RemoteInput> input;
    std::unique_ptr<apps::AppWindows> apps;
  };
  Unit &unit(const std::string &id);
  Unit *there(const std::string &id) const;
  Unit *selected() const;
  apps::AppWindows::Hooks hooks(const std::string &id);
  void kde();
  void list(std::function<void(const std::string &, const Json &)> done);
  Json area(const Json &w) const;
  std::pair<double, double> pixels(double x, double y) const; // a place on the desktop, in the helper's
  bool may(const std::string &id) const;
  bool home() const { return h_.input->seen().mode == MeshKvm::Home; }

  const AppPart p_;
  const Hooks h_;
  const bool wayland_;
  std::pair<double, double> cursor_{0, 0};
  std::unique_ptr<apps::KdeMoves> kde_; // before those that use it
  std::unique_ptr<apps::MeshMoves> moves_;
  std::map<std::string, std::unique_ptr<Unit>> units_;
  std::unique_ptr<Program> lister_; // Windows
  std::vector<std::function<void(const std::string &, const Json &)>> listing_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  bool over_ = false;
  Disk disk_; // the last here: what it still reads is waited for first
};

} // namespace td
