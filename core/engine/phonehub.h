// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Calls, Messages, Photos and Files from a phone: shared/{phonehub,phonehub-link,textbackup,smsmanage}.js. While each is off nothing of it
// runs here or on the phone; the phone only hears which are on (hub.policy) as a session starts.
// On the main thread. The call's sound, shared folders, the internet both ways, the backups and what's dragged out are pieces of their
// own, behind the small classes here: made when first needed.
#pragma once
#include "adb.h"
#include "json.h"
#include "loop.h"
#include <map>
#include <memory>
#include <optional>
#include <set>

namespace td {

namespace smsmanage {
std::string command(const std::string &what, const std::string &thread); // for the phone's shell. "": no such
// what: read, unread, delete. serial "": it can't be reached. → {ok, error?}
void manage(const std::function<void(const std::string &line, int ms, Adb::Done)> &shell, const std::string &what, const std::string &thread, std::function<void(Json)> done);
} // namespace smsmanage

namespace textbackup {
struct Data {
  Json threads = Json::List{}, calls = Json::List{};
  int messages = 0;
};
// Asks the phone; done with an answer it takes, or null and why.
using Request = std::function<void(const Json &m, const std::string &type, std::function<bool(const Json &)> match, std::function<void(const Json *, const std::string &error)> done)>;
void collect(Request request, bool texts, bool calls, std::function<void(const Json &)> progress, std::function<void(Data *, const std::string &error)> done);
std::string file(const Data &d, const std::string &phone, int64_t at);
} // namespace textbackup

class PhoneHub {
public:
  struct Peer {
    std::string id, name, os;
    int session = 0; // another number for each time it connects
    bool phone() const { return os == "android" || os == "ios"; }
  };
  class Audio { // the calls' sound over Bluetooth (callaudio.js)
  public:
    virtual ~Audio() = default;
    virtual Json view() const = 0; // {state, here, address, canMove, canMute, …}
    virtual void start(const std::string &phone) = 0;
    virtual void stop() = 0;
    virtual void phone(const std::string &name) = 0;
    virtual void unpair() {}
    virtual void check() {}
    virtual void idle() = 0;
    virtual void transfer(bool here) = 0;
    virtual void mute(bool on) = 0;
  };
  struct AudioHooks {
    std::function<std::string()> device;
    std::function<void(const std::string &id)> save;
    std::function<void()> change;
    std::function<void(const std::string &address)> address;
  };
  class Sound { // over TwinDesk's own connection (callsound.js)
  public:
    virtual ~Sound() = default;
    virtual Json view() const = 0; // {state, app, error}
    virtual void start(const std::string &app) = 0;
    virtual void stop() = 0;
    virtual void mute(bool on) = 0;
    virtual void forget() {} // another phone: its helper isn't there yet
    virtual void chats(std::function<void(const Json &items, const std::string &error)> done) = 0;
  };
  class Part { // shared folders, Internet over USB, the phone's internet
  public:
    virtual ~Part() = default;
    virtual Json view() const = 0;
    virtual void act(const std::string &a, const Json &r) = 0;
    virtual void started() = 0;
    virtual void stopped() = 0;
    virtual void offer(const Json &) {} // the shared folders'
    virtual void message(const Json &) {} // tether.state, tether.set; phonenet.state
  };
  class Backup { // of photos, of contacts
  public:
    virtual ~Backup() = default;
    virtual Json view() const = 0;
    virtual void act(const Json &r) = 0;
    virtual void stop() = 0;
    virtual void kick(bool now) = 0;
    virtual bool wanted() const { return false; }
    virtual void answer(const Json &) {}
  };
  class Out { // dragged off the pages, videos played (phoneout.js)
  public:
    virtual ~Out() = default;
    virtual void act(const Json &r) = 0;
    virtual void reset() = 0;
    virtual bool owns(const std::string &path) = 0;
  };
  struct Hooks {
    std::function<std::optional<Peer>()> peer;  // the phone it's for, now
    std::function<void(const Json &)> send;     // to it
    std::function<bool()> followDnd;            // settings.notifs
    std::function<void()> save;                 // the settings
    std::function<void()> change;               // the view
    std::function<void(const Json &)> data;     // an answer for the window
    std::function<void(const Json &now, const Json &was)> call; // null: none
    std::function<void(const Peer &)> asked;    // files come that were asked for here: they're taken
    std::function<void()> unasked;              // no more
    std::function<std::string()> uuid;
    std::function<void(const std::string &)> log;
    // Pictures of the viewer: whether this computer can read one, then what's done with it.
    std::function<bool(const std::string &bytes)> readable;
    std::function<void(const std::string &bytes)> copy;
    std::function<void(const std::string &file, bool with)> open; // with: Windows' list of programs
    std::string temp; // the folder for temporary files
    // May be missing: this computer hasn't it.
    std::function<std::unique_ptr<Audio>(AudioHooks)> audio;
    std::function<std::unique_ptr<Sound>()> sound;
    std::function<bool()> adb;                  // the phone can be reached with it now
    std::function<void(const std::string &line, int ms, Adb::Done)> shell; // through that
    std::function<void()> btSettings;
    std::function<bool(const std::vector<std::string> &paths, const std::string &batch)> files;
    std::function<void(std::function<void(std::vector<std::string>)>)> choose;
    std::function<void(const std::string &file, const std::string &title)> share;
    std::function<std::unique_ptr<Out>()> out;
    std::function<std::unique_ptr<Backup>()> backup, contacts;
    std::function<bool()> backupOn, contactsOn; // on for a phone, as its file says: only then they're made without being asked for
  };
  // hub: settings.hub, changed in place.
  PhoneHub(Clock &clock, Json &hub, Hooks h, std::string audioLimit = "", bool audioStore = false);
  ~PhoneHub();
  PhoneHub(const PhoneHub &) = delete;
  PhoneHub &operator=(const PhoneHub &) = delete;

  void parts(std::unique_ptr<Part> share, std::unique_ptr<Part> tether, std::unique_ptr<Part> net) { share_ = std::move(share), tether_ = std::move(tether), net_ = std::move(net); }
  void changed() { h_.change(); } // a part's view
  void policy(); // what's on here, for the phone

  void client(const Peer &p) { if (p.phone()) started(); }
  void closed(const Peer &p) { if (p.phone()) stopped(); }
  void started();
  void message(const Json &m, const Peer &from);

  void act(const Json &r); // the pages
  bool copyImage(const Json &data);
  bool shareImage(const Json &data, const Json &name);
  bool openImage(const Json &data, const Json &name, bool with);
  using Request = textbackup::Request;
  void request(const Json &m, const std::string &type, std::function<bool(const Json &)> match, std::function<void(const Json *, const std::string &error)> done);
  // pick: where to, "": given up; write: false when it couldn't. → {ok, path, threads, messages, calls} or {ok: false, error or canceled}
  void textBackup(std::function<void(std::function<void(const std::string &)>)> pick, std::function<bool(const std::string &file, const std::string &text)> write, std::function<void(const Json &)> done);
  const Json &textBackupState() const { return texts_; }

  int tap(std::function<bool(const Json &)> fn) { return taps_[++nextTap_] = std::move(fn), nextTap_; } // a tray of a phone's window. true: the answer was its
  void untap(int id) { taps_.erase(id); }

  Json view() const;
  const Json &state() const { return state_; } // what the phone says it can; null: not yet
  const Json &call() const { return call_; }
  bool quietCall() const; // the phone's Do Not Disturb keeps it silent, and this computer follows that
  static std::optional<std::string> phonePath(const Json &v); // in the phone's shared storage: no way out of it

private:
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  std::optional<Peer> phone() const;
  bool on(const char *what) const;
  void stopped();
  void askMissing();
  void state(const Json &m);
  void ask(const Json &m);
  void upload(const Json &dir, const Json &paths);
  void send(const Json &m);
  void callAct(const std::string &a, const Json &m);
  void onCall(const Json &m);
  void answer(const Json &m, const char *what);
  bool tapped(const Json &m);
  std::string btDevice() const;
  void btDevice(const std::string &id);
  void applyAudio();
  Sound *sound();
  bool canLink() const;
  bool viaLink() const;
  bool soundHere() const;
  void bring(const std::string &app);
  void chatAct(const std::string &a, const std::string &pkg);
  void textAct(const std::string &a, const std::string &id);
  void audioAct(const std::string &a);
  void pairHere();
  void forget(bool fromPhone);
  void watchPair();
  void look(int64_t until);
  void unwatchPair();
  Backup *load(std::unique_ptr<Backup> &b, const std::function<std::unique_ptr<Backup>()> &make, const std::function<bool()> &on, bool ask);
  std::string picture(const Json &data) const; // its bytes; "": it isn't one
  std::string tempPhoto(const std::string &bytes, const Json &name);

  Clock &clock_;
  Json &s_;
  const Hooks h_;
  const std::string audioLimit_;
  const bool audioStore_;
  Json state_, call_, ended_, chats_, texts_;
  int unread_ = 0, pairTimer_ = 0, chatsAsked_ = 0, nextTap_ = 0, nextWait_ = 0;
  int64_t fromHere_ = 0; // answered or dialed here then: that call's sound comes here
  bool muted_ = false, pulled_ = false;
  std::set<std::string> asked_; // not twice in a session
  std::unique_ptr<Audio> audio_;
  std::unique_ptr<Sound> sound_;
  std::unique_ptr<Part> share_, tether_, net_;
  std::unique_ptr<Backup> backup_, contacts_;
  std::unique_ptr<Out> out_;
  std::map<int, std::function<bool(const Json &)>> taps_;
  struct Wait {
    std::string type;
    std::function<bool(const Json &)> match;
    std::function<void(const Json *, const std::string &)> done;
    int timer = 0;
  };
  std::map<int, Wait> waits_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Which phone the hub is for, with several: the one the Phone pages show, and one with a call on until it ends. A phone it leaves is told
// that all of it is off, so it stops sending.
class HubLink {
public:
  using Peer = PhoneHub::Peer;
  struct Hooks {
    std::function<std::optional<Peer>()> active;                     // the phone the pages show
    std::function<std::optional<Peer>(const std::string &id)> peer;  // while it's connected
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<bool()> held;                                      // the hub is busy with its phone
    std::function<void(const Peer &)> client, closed;                // for the hub
    std::function<void(const Json &, const Peer &)> message;
    std::function<void(const std::string &)> log;
  };
  HubLink(Clock &clock, Hooks h); // the phone that's there already: current(), then PhoneHub::started
  ~HubLink();

  void joined(const Peer &p);
  void left(const std::optional<Peer> &p);
  void heard(const Json &m, const Peer &p) { if (!id_.empty() && p.id == id_) h_.message(m, p); }
  void refresh(const std::string &gone = ""); // after anything that may move it
  std::optional<Peer> current() const { return id_.empty() ? std::nullopt : h_.peer(id_); }
  bool send(const Json &m) { return current() && h_.send(id_, m); }

private:
  void refresh(const std::string &gone, bool say);
  Clock &clock_;
  const Hooks h_;
  std::string id_;
  std::optional<Peer> last_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
