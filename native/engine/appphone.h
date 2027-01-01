// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's Calls, Messages, Photos and Files (phonehub.h) in TwinDesk without Node.js.
#pragma once
#include "appcallwin.h"
#include "board.h"
#include "phonehub.h"
#include "phoneout.h"
#include "receive.h"

namespace td {

class AppPhone {
public:
  struct Hooks {
    std::function<void(const Json &)> page;   // an answer, for our window
    std::function<int()> window;              // its number
    std::function<void()> unasked;
    std::function<void()> asked;              // files come that were asked for here
    std::function<void(const std::vector<std::string> &, const std::string &batch, std::function<void(bool)>)> files;
    std::function<void()> bluetooth;          // this computer's settings of it
    std::function<void()> called;             // a call came, changed or ended
    std::function<void(const Json &)> call;   // it itself, null: over
    std::function<bool()> taken;              // an iPhone's call has the call window
    std::function<bool()> adb;                // the phone is reached with it now
    std::function<void(const std::string &line, int ms, Adb::Done)> shell;
    std::function<std::unique_ptr<PhoneHub::Sound>(std::function<void()> change)> sound; // a call's, over TwinDesk's connection
    // Shared folders, Internet over USB, the phone's internet here, the backups, and what's dragged off the pages.
    std::function<void(adb::Args, int ms, Adb::Done)> run;
    std::function<std::string(const std::string &id)> serial, cable; // on USB: the one its session goes through; whichever way that goes
    std::function<void(bool on, std::function<void(bool ok)>)> wifi; // through Bluetooth, Wi-Fi for the folder, or not any more
    std::string key, cert, computer;          // the session server's; this computer's own name
    std::function<void(const std::string &batch, const Receive::Expect &)> expect;
    std::function<Json(const std::string &batch)> progress;
    std::function<void(const std::string &batch)> stopBatch;
    std::function<bool()> busy;               // files of the person's own are coming
    std::function<std::vector<std::pair<std::string, int64_t>>(const std::string &id)> recent; // what came from a phone, newest first
  };
  // The strip of files of a phone's window (phoneout.h). It outlasts the window a while: an app may still be reading a copy.
  class Tray {
  public:
    struct Window {
      std::function<std::string()> device;
      std::function<int()> id;
      std::function<void(const Json &)> show;
      std::function<bool()> adb;
      std::function<void(const std::string &from, const std::string &to, std::function<void(bool ok)>)> pull;
    };
    void handle(const Json &m) {
      if (m["a"].is("up")) ups_++;
      it_->handle(m);
    }
    bool owns(const std::string &path) const { return it_->owns(path); }
    void close() { shut_ = true, it_->close(); }

  private:
    friend class AppPhone;
    std::unique_ptr<PhoneTray> it_;
    int ups_ = 0;
    bool shut_ = false; // nothing more is said to its window
  };
  AppPhone(AppPart part, Board &board, AppCallWin &window, std::string &no, Hooks h);
  ~AppPhone();
  AppPhone(const AppPhone &) = delete;
  AppPhone &operator=(const AppPhone &) = delete;

  void welcome(); // the session
  void closed();
  static bool ours(const std::string &t);
  void message(const Json &m); // one of those

  void act(const Json &r); // what the pages ask
  std::weak_ptr<Tray> tray(Tray::Window w); // for one more window
  void arrived() { for (const auto &t : std::vector<std::shared_ptr<Tray>>(trays_)) t->it_->arrived(); } // files came
  bool waits(const std::string &name, const std::function<void(const Json &)> &answer);
  Json view() const { return hub_->view(); }
  bool quiet() const { return hub_ && hub_->quietCall(); }
  bool busy() const { return hub_ && hub_->call().kind() == Json::Object; } // with a call

private:
  void copy(const std::string &bytes);
  void changed() { if (hub_) hub_->changed(); }
  void trays() { for (const auto &t : std::vector<std::shared_ptr<Tray>>(trays_)) t->it_->changed(); }
  template <class H> void common(H &o);
  void parts(); // made with the first phone
  void folder(std::function<void(const std::string &)> then); // the person picks one; "": none
  std::unique_ptr<PhoneHub::Out> out();
  std::unique_ptr<PhoneHub::Backup> photos(), contacts();
  void expect(const std::string &batch, const std::string &dir, std::function<void(bool ok, const std::vector<std::string> &placed)> done);
  void drag(const std::vector<std::string> &files, const std::string &thumb, int window, std::function<bool()> still); // still: the button is down yet
  std::string file(const char *name) const { return (p_.data / name).u8string(); }
  bool ble() const { const auto c = p_.peer(); return c && c->ble; }
  void popup();
  std::optional<PhoneHub::Peer> peer() const;
  const AppPart p_;
  Board &board_;
  AppCallWin &window_;
  std::string &no_;
  const Hooks h_;
  Json s_; // settings.hub: the hub changes it in place
  int session_ = 0, ups_ = 0; // ups_: the button came up over a drag
  bool parts_ = false;
  std::optional<PhoneHub::Peer> here_;
  std::unique_ptr<PhoneHub> hub_;
  std::vector<std::shared_ptr<Tray>> trays_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// A picture's size from its first bytes, before anything decodes it: a few KB can become gigabytes. JPEG, PNG and WebP; nothing: another.
std::optional<std::pair<int, int>> pictureSize(std::string_view b);

} // namespace td
