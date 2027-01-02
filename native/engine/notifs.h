// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Notifications both ways: this computer's go to the devices that show them (notif.policy), theirs show here and are kept in a list, with
// their buttons, Reply and Clear working on the phone. {windows,linux,mac}/notifs.js for one device, {windows,linux,mac}/mesh/notifs.js for
// several, shared/{notifacts,notifrules,notifpop,notif-guard,notificon}.js. Reading this computer's is the helper's on Windows and the Mac,
// notifylinux.h's on Linux. On the main thread.
#pragma once
#include "cliprules.h"
#include "notifpop.h"
#include "notifrules.h"
#include <optional>

namespace td {

class Notifs {
public:
  enum Os { Linux, Windows, Mac };
  struct Peer {
    std::string id, name;
    bool mesh = true;
  };
  struct Hooks {
    std::function<const Json &()> settings;            // settings.notifs
    std::function<void(const Json &part)> save;        // {muted}
    std::function<std::vector<Peer>()> peers;          // the connected ones; for one device: it or none
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<bool(const std::string &id, bool out)> consent; // our pair with it; may be missing: the settings' for all
    std::function<std::string(const std::string &id)> name; // of a device that isn't connected; may be missing
    std::function<std::string()> self;                 // this computer's name
    std::function<std::string(const std::string &id)> session; // the one it's connected with now
    std::function<void(bool on)> watch;                // read this computer's: said again whenever something changed
    // The system's own notification: {title, subtitle, body, icon, actions, reply (a text can be typed), toast (Windows' XML, for a code)}.
    // What happens to it goes to noted(). True: it waits for its click until it's closed (Linux' with buttons); else a minute is enough.
    std::function<bool(int id, const Json &note)> note;
    std::function<void(int id)> unnote;
    std::function<bool()> supported; // the system has them; may be missing
    std::function<void(const std::string &)> copy;     // onto the clipboard
    std::function<void(const Json &m)> click;          // {app, appName, originId}: opened
    std::function<void(const Json &m)> web;            // one of this computer's, for TwinDesk Web's devices
    std::function<void()> change;
    std::function<void(const Json &items)> fresh;      // the list has new ones, or another: for keeping it; may be missing
    std::function<void()> cleared;                     // may be missing
    std::function<void(const Json &)> removed;         // these, by the person; may be missing
  };
  // pop, codes: made by who makes this one, there longer than it. solo: one device at a time.
  Notifs(Clock &c, Os os, bool solo, std::string self, Hooks h, NotifPop *pop, notif::Codes &codes);
  ~Notifs();
  Notifs(const Notifs &) = delete;
  Notifs &operator=(const Notifs &) = delete;

  // From the links.
  void message(const std::string &from, const Json &m); // notif, notif.policy, notif.gone
  void welcome(const std::string &id);
  void closed(const std::string &id);

  // This computer's.
  void watchAgain() { watch(); } // the helper is there (again)
  void readable(bool on);
  void local(const Json &ev); // {id, app, appName, title, subtitle, body, at, icon}

  // What happened to a system's one: {what: closed | click | action, i | reply, text}.
  void noted(int id, const Json &m);

  // The page, the pop-ups, the web.
  void applySettings();
  void mute(const std::string &app, bool on);
  void want(bool on); // TwinDesk Web shows them
  Json phone(const Json &m, const std::string &from); // an iPhone's, read over Bluetooth (ancs.h); null: its app is muted
  bool act(const std::string &id, const Json &i);
  bool dismiss(const std::string &id);
  bool reply(const std::string &id, const std::string &text);
  void open(const Json &item); // a pop-up was clicked
  void clear();
  void remove(const Json &ids); // out of the list here; the device they came from keeps them
  bool takes(const std::string &id) const; // that device's are shown here
  const Json &history() const { return history_; }
  void history(Json items); // with the kept ones back
  Json view() const;

private:
  struct Live { // shown by the system
    std::string item;
    Json click; // null: nothing opens
    std::string code;
    int timer = 0;
    bool old = false; // after its minute: what's done to it still counts, but it isn't closed from here any more
  };
  enum class How { Popup, Native, None };
  const Json &cfg() const { return h_.settings(); }
  bool muted(const std::string &app) const;
  bool accepts(const std::string &id) const;
  bool sendsTo(const std::string &id) const;
  bool anyAccepts() const;
  std::string peerName() const;
  std::string nameOf(const std::string &origin, const Json &on, const std::string &from) const;
  void policy(const std::string &id);
  void watch();
  void show(const std::string &from, const Json &m);
  void showOne(const std::string &from, const Json &m);
  void showMesh(const std::string &from, const Json &m);
  Json remember(const Json &m, const std::string &origin, const std::string &on, bool direct);
  void keep(const Json &item);
  void icon(const Json &item, const Json &m);
  std::string iconOf(const std::string &app) const;
  How present(const Json &item, const Json &m, const std::string &from, const std::string &code);
  void raise(const Json &item, const Json &m, const std::string &from, const std::string &code, const Json &click);
  void gone(const std::string &id);
  void seen(const std::string &origin, const Json &m);
  bool say(const Json &item, Json m); // to the device it came from
  Json apps() const;
  Json appsFrom() const;
  const Json *find(const std::string &id) const;

  Clock &clock_;
  const Os os_;
  const bool solo_;
  const Hooks h_;
  NotifPop *const pop_;
  notif::Codes &codes_;
  clip::Pool pool_;
  notif::Guard guard_;
  notif::IconsOut iconsOut_;
  notif::IconsIn iconsIn_;
  std::set<std::string> accepts_; // they show ours
  std::optional<bool> readable_;
  bool web_ = false;
  std::vector<std::pair<std::string, Json>> apps_; // seen here, as they first came
  int sent_ = 0, shown_ = 0, notes_ = 0;
  std::map<int, Live> live_;
  struct Echo {
    std::string title, body;
    int64_t until;
  };
  std::vector<Echo> echoes_; // shown here from another device: never sent back
  Json history_ = Json::List{};                              // the newest first
  std::vector<std::pair<std::string, std::string>> icons_;   // its apps', the oldest first
  std::vector<std::string> filling_;                         // progress bars the system shows already
  std::vector<std::pair<std::string, std::vector<std::pair<std::string, std::string>>>> seen_; // each device's apps
};

} // namespace td
