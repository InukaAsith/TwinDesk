// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This Mac's apps on the other devices, in AppPcApps' place (apppcapps.h): each window on its own and Move windows (appwindows.h's
// MacApps, one a device), and for an app that shows them cut out of this Mac's picture, where they are in it (mac/apps.js).
#pragma once
#include "appmaccut.h"
#include "apppart.h"
#include "appwindows.h"
#include "kvminput.h"
#include "screens.h"

namespace td::mac {

class OwnApps {
public:
  struct Hooks {
    bool several = false;
    KvmInput *input = nullptr;
    std::function<Screens &(const std::string &id)> screens;
    std::function<std::string()> selected;
    std::function<bool(const std::string &id)> select;
    std::function<void(const std::string &id, const Json &)> send;
    std::function<std::optional<AppPeer>(const std::string &id)> peer;
    std::function<bool(double wid)> returnWindow;
    std::function<bool(const std::string &id)> returnFocused;
    // The Mac's
    std::function<void(const char *reason, bool on, std::function<void()> then)> hold; // the virtual display
    std::function<std::string()> virtualId;
    std::function<Json()> file;       // the Mac's settings.json: apps.onVirtual, virtual.enabled
    std::function<bool()> sharing;
    std::function<void(bool)> share;
    std::function<Json()> stream;     // state.pcScreen: its size, which monitor
  };
  OwnApps(AppPart part, Hooks h);
  ~OwnApps();
  OwnApps(const OwnApps &) = delete;

  void welcome(const std::string &id);
  void closed(const std::string &id);
  bool message(const Json &m, const std::string &id);
  void helperSaid(const std::string &) {}
  void helperReady();
  void windowState(const std::string &id, int session, const std::string &status, const std::string &error);
  void moveWindow(const Json &ev, const std::string &to);
  void modeChanged() {}
  void power(const std::string &) {}
  std::string kdeCapture() const { return ""; }
  void changed(const std::string &section);
  void allowed();
  bool waits(const std::string &name, const Json &a, std::function<void(const Json &)> answer);
  void bringBack();
  bool canAdopt() const { return true; }
  bool adopt(const std::string &app);
  void unadopt(const std::string &app);
  size_t moved() const;
  Json view() const;
  void shutdown();
  void sharingChosen() { if (cut_) cut_->chosen(); }

private:
  std::string key(const std::string &id) const { return h_.several ? id : ""; }
  std::optional<AppPeer> now() const { return h_.several && h_.selected().empty() ? std::nullopt : h_.peer(h_.several ? h_.selected() : ""); }
  bool may(const std::string &id) const { return h_.several ? p_.may && p_.may(id, "apps", true) : p_.settings()["pcApps"]["allow"].yes(); }
  apps::MacApps &unit(const std::string &id);
  apps::MacApps *there(const std::string &id) const;
  apps::MacApps *selected() const { return there(h_.several ? h_.selected() : ""); }
  Json displays() const;
  const Json *display(const std::string &id) const; // "": the main one

  const AppPart p_;
  const Hooks h_;
  std::unique_ptr<apps::MeshMoves> moves_;
  std::map<std::string, std::unique_ptr<apps::MacApps>> units_;
  std::set<std::string> holds_; // whose moved windows need the virtual display
  std::unique_ptr<CutApps> cut_;
  std::pair<double, double> cursor_{0, 0};
  bool over_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td::mac
