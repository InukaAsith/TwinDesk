// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The way to an Android phone through adb, by itself: {linux,windows,mac}/{,mesh/}phone-bridge.js but for the mouse and keyboard
// (phonekvm.h), with shared/{adbrest,listenerfix,clippoll}.js. It finds the phone, connects, pairs with its code, sets it up, keeps one
// control session, lets go of adb while nothing uses it, says where its sound comes from, and puts the full app on it.
// One for the phone here with a single device; one for each phone with several (`several`).
//
// It lives on the main thread. The control session and the pointer live on Input's: what goes there is in Hooks::hand, all of it
// asked for and never waited for.
#pragma once
#include "adb.h"
#include "phonekvm.h"

namespace td {

// adb's use on each phone, for all who share one Adb (its `watch`): a phone that was let go of is connected again before the next
// command on it.
class AdbUse {
public:
  AdbUse(Clock &clock, std::function<void(const std::string &address, int port, Adb::Answer)> connect, std::function<void(const std::string &serial, Adb::Done)> disconnect)
      : clock_(clock), connect_(std::move(connect)), disconnect_(std::move(disconnect)) {}
  void around(const adb::Args &args, Adb::Done done, std::function<void(Adb::Done)> go);
  void back(const std::string &serial, std::function<void()> then, bool command = false); // commands go on first
  bool out(const std::string &serial) { return by_[serial].out; }
  bool idle(const std::string &serial, int64_t ms);
  void rest(const std::string &serial, std::function<void()> then);
  // A program of ours goes on there, until the second.
  void begin(const std::string &serial) { by_[serial].busy++; }
  void end(const std::string &serial) { by_[serial].busy--, by_[serial].last = clock_.now(); }

private:
  struct Phone {
    int busy = 0, forwards = 0;
    int64_t last = 0;
    bool out = false, coming = false;
    std::vector<std::function<void()>> commands, waiting;
  };
  Clock &clock_;
  const std::function<void(const std::string &, int, Adb::Answer)> connect_;
  const std::function<void(const std::string &, Adb::Done)> disconnect_;
  std::map<std::string, Phone> by_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class PhoneBridge {
public:
  using Os = PhoneKvm::Os;
  struct Peer {
    std::string id, name, os, address, transport;
    int session = 0; // another number for each it makes
  };
  struct Calls { // the Adb's, with AdbUse around run
    std::function<bool()> available, exists, looking; // adb and scrcpy's server are there; adb is; it isn't known yet
    std::function<void()> wake;
    std::function<void(const adb::Args &, int ms, Adb::Done)> run;
    std::function<void(std::function<void(std::vector<adb::Device>)>)> devices;
    std::function<void(std::function<void(std::vector<adb::Service>)>)> mdns;
    std::function<void(const std::string &address, int port, const std::string &code, Adb::Answer)> pair;
    std::function<void(const std::string &address, int port, Adb::Answer)> connect;
  };
  static Calls of(Adb &adb);

  struct Views { // the phone's windows now (phoneview.js)
    Json list = Json::List{}; // for the page
    Json camera;              // cameraState
    bool any = false, app = false, cam = false, screen = false; // kinds that are open
    bool adb = false;         // one of them goes through adb
    bool screenSound = false, nativeSound = false; // the screen's window plays its sound
    bool a11y = false;
    std::string active;       // the app in front
  };
  struct Hand { // on Input's thread
    std::function<void(const PhoneKvm::State &)> know;
    // AdbUse::begin when it starts and end when it ended, whoever ended it: the phone isn't let go of under it.
    std::function<void(int n, const std::string &serial)> session; // starts a control-only one: started(n) or failed later, then ended(n) and copied(n)
    std::function<void(int n, bool back)> use;  // PhoneKvm::up with it
    std::function<void(int n, bool lost)> stop; // ends it; in use, it's PhoneKvm::lost or drop. ended(n) isn't told
    std::function<void()> leave;                // PhoneKvm::end(false), and what PhoneInput still had
    std::function<void(int n)> clipboard;       // asks for it
  };
  struct Hooks {
    std::function<void(const Json &)> send;                       // to the phone
    std::function<void(const std::string &text)> clip;            // it copied something: as if its app had sent it
    std::function<void(const std::string &where, const Json &)> popup; // home, driven
    std::function<void()> change;
    std::function<void(const Json &phone)> save;                  // settings.phone
    std::function<void(const Json &ids)> saveKnown;               // phone-adb-known.json
    std::function<void()> forget;                                 // what the phone said of itself was another's: Phone's reset
    std::function<void(const std::string &id)> connect;           // asks it to come back
    std::function<std::string(const std::string &id)> wired;      // its serial on the USB cable, or ""
    std::function<std::pair<bool, Json>()> finger;                // Touch ID or Windows Hello: ready, and its state for the page
    // The full app's file, fetched when there is none (shared/androidfull.js).
    std::function<void(std::function<void(double part)> progress, std::function<void(const std::string &path, const std::string &error)> done)> apk;
    std::function<void(const std::string &)> log;
    // The windows. No `views`: they aren't there yet.
    std::function<Views()> views;
    std::function<void()> closeViews, closeScreens, releasePanel;  // closeScreens: NativeScreen's; releasePanel: the Mac's
    std::function<void(bool)> sound, netSound;
    std::function<void(bool, const std::string &out)> mic, netMic;
    std::function<void(const Json &)> netLane; // its sound by the sound lane: {port, key, ms}; null: not, or no more. Said again and again. May be missing
    std::function<void(const Json &)> netAudio, netMicAudio, screenState;
  };
  struct Options {
    Os os = PhoneKvm::Linux;
    bool several = false;
    Json settings;           // phone, audio, rezume, kvm, keys
    Json known = Json::List{}; // as saveKnown last had it
    std::string serial;      // TWINDESK_ADB_SERIAL
    std::string app = "com.twindesk.android"; // the preview's ends in .preview
    int restMs = 60000;
  };
  PhoneBridge(Clock &clock, Calls adb, AdbUse &use, Options o, Hooks h, Hand hand);
  ~PhoneBridge();
  PhoneBridge(const PhoneBridge &) = delete;
  PhoneBridge &operator=(const PhoneBridge &) = delete;

  // What happens around it.
  void client(const Peer &p);                 // a device is up: this one, or (single) another that isn't a phone
  void closed(const std::optional<Peer> &now); // a session ended; now: who is here
  void transport(const Peer &p);              // the way it's reached changed
  void info(const Json &info);                // phone.info as Phone keeps it; null: gone
  void adbState(const Json &state);           // adb.state, the same
  void message(const Json &m, const Peer &from); // phone.input, adb.pair, phone.sound…, phone.mic…, phone.mirror.state, clip
  void settings(Json s);
  void looked() { kick(); } // what `available` says is known now
  void views();             // a window opened or closed: tells the phone, and sees to its sound
  void appInstall(Json state) { appInstall_ = std::move(state), changed(); }
  // The control session's, from Input's thread.
  void started(int n, const std::string *error);
  void ended(int n, const std::string &why);
  void copied(int n, const std::string &text);
  void driving(bool on);

  // What the person asks for.
  void retry();
  void pair(const std::string &code, const std::string &where);
  void paired(); // some other way: AdbQr
  void modesChanged();
  void fingerChanged() { changed(), tell(); } // what finger() says is another
  void install();
  void relayHold(bool on); // another computer shows this phone's screen through us
  void nudge();            // something else runs adb itself
  void kick();             // looks again soon
  void tellVia();

  // For the windows and the pages.
  bool ready() const { return state_ == "ready"; }
  const std::string &serial() const { return serial_; }
  void waitSerial(int ms, std::function<void(const std::string &)> done); // "": none came
  std::string via() const;
  std::string address() const; // where its wireless debugging is reached
  phonemodes::Mode mirrorVia() const;
  phonemodes::Mode soundVia() const { return phonemodes::resolve(phonemodes::picked(phone_(), "soundVia"), ready()); }
  bool need() const;
  Json view();
  Json setupView() const { return Json{{"state", state_}, {"message", message_}, {"pairing", pairing_.has_value()}}; }
  void shell(const std::string &serial, const std::string &line, int ms, Adb::Done done) { adb_.run({"-s", serial, "shell", line}, ms, std::move(done)); }

private:
  using Fin = std::function<void(const std::string *error)>;
  struct Step { // one look
    int epoch, visit;
    std::optional<Peer> peer; // who was here once adb's list was in, and in which visit
    int seen = 0;
    Json adb;
    std::string address;
    std::vector<int> ports;
    std::vector<adb::Service> services;
    bool unpaired = false;
    Fin fin;
  };
  using StepPtr = std::shared_ptr<Step>;
  // Later and from adb: not once this is gone; and the pointer's half hears what came of it.
  template <class F> auto safe(F f) {
    return [this, alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) mutable {
      if (alive.expired()) return;
      f(std::forward<decltype(a)>(a)...);
      if (!alive.expired()) tell();
    };
  }
  const Json &phone_() const { return s_["phone"]; }
  bool mac() const { return o_.os == PhoneKvm::Mac; }
  bool alone() const { return mac() && !o_.several; } // the Mac's with a single device is careful in its own way
  bool here() const { return now_ && now_->os == "android"; }
  bool current(const Peer &p) const { return p.os == "android" && (!alone() || (now_ && p.session == now_->session && !bound_.empty() && p.id == bound_)); }
  bool live(int epoch) const { return !alone() || (epoch == epoch_ && here() && now_->id == bound_); }
  bool same(int epoch) const { return o_.several || epoch == epoch_; }
  const char *inputMode() const { return phonemodes::inputPicked(phone_()) == phonemodes::Native ? "phone" : phonemodes::inputPicked(phone_()) == phonemodes::ByAdb ? "adb" : "auto"; }
  bool tvAdb() const;
  bool rezumeApps() const;
  bool knows() const { return now_ && isKnown(now_->id); }
  bool isKnown(const std::string &id) const { return std::find(known_.begin(), known_.end(), id) != known_.end(); }
  std::string cable() const { return now_ && h_.wired ? h_.wired(now_->id) : ""; }
  Views seen() const { return h_.views ? h_.views() : Views(); }

  void set(const std::string &state, const std::string &message = "");
  void changed();
  void tell(); // the pointer's half, when something of it changed
  void tellPhone();
  void log(const std::string &s) { if (h_.log) h_.log("[phone] " + s); }
  void soon(int ms, int epoch); // kicks
  void switchPhone(const std::string &id);
  void stopAll();
  void dropControl();
  void sessionEnded(const std::string &why);
  void setKnown(bool on);
  void sound();
  void soundReset() { net_.on = net_.asked = net_.waiting = false, net_.error.clear(); }
  void checkInput(const std::string &serial, int epoch, std::function<void()> then);

  void poll();
  void polled(int epoch);
  void step(StepPtr s);
  void tv(StepPtr s);
  void tvPort(StepPtr s, size_t k);
  void found(StepPtr s, const std::string &serial);
  void tcp(StepPtr s);
  void wireless(StepPtr s);
  void port(StepPtr s, size_t k);
  void missed(StepPtr s);
  void find(const std::string &address, std::function<void(const std::string &)> then);
  void setUp(const std::string &serial, int epoch, std::function<void()> then);
  void tcpip(const std::string &serial, int epoch, std::function<void(bool restarts)> then);
  void control(Fin fin);

  // Only while something uses it (Connection › Keep ADB connected off).
  bool wanted();
  void rest(std::function<void(bool rests)> then);
  bool slow();
  void restStop() { resting_ = back_ = false, usedAt_ = clock_.now(), turn_ = 0; }

  void installed(const char *state, const std::string &message, Json words = Json());
  void installing(int epoch, const std::string &serial, const Peer &c, const std::string &apk);
  void unbound(); // its notification access is on but not running
  void clipped(const std::string &text);
  void clipPoll();

  Clock &clock_;
  const Calls adb_;
  AdbUse &use_;
  const Options o_;
  const Hooks h_;
  const Hand hand_;
  Json s_;
  std::string state_ = "off", message_, serial_, bound_;
  std::optional<Peer> now_;
  int epoch_ = 0, visits_ = 0; // of the phone; of its sessions
  Json info_, adbState_;
  std::vector<std::string> known_;
  std::vector<std::string> setupDone_, tcpipDone_;
  std::map<std::string, int> lastPort_;
  std::optional<adb::Service> pairing_;
  int64_t pairedAt_ = INT64_MIN / 2;
  int misses_ = 0, blockedTurn_ = 0;
  bool canPair_ = false, blocked_ = false, setup_ = false, polling_ = false, phoneInput_ = false, typesThere_ = false, driving_ = false;
  int relayHeld_ = 0;
  Json install_, appInstall_;
  int kick_ = 0, poll_ = 0;

  int sessions_ = 0, control_ = 0, starting_ = 0; // control_: the session in use
  std::string startingOn_;
  int startEpoch_ = 0;
  Fin startFin_;

  struct {
    bool asked = false, on = false, waiting = false;
    std::string error;
  } net_, iosMic_;
  Json lane_; // where its sound lane is, as it said

  bool resting_ = false, back_ = false, waking_ = false, asked_ = false;
  int64_t usedAt_, nudged_ = INT64_MIN / 2;
  int turn_ = 0;

  int unboundTimer_ = 0;
  std::map<std::string, int64_t> givenAgain_;
  bool clipWatch_ = false;
  int clipTimer_ = 0;
  std::string lastClip_;

  std::string told_; // PhoneKvm's state, in words
  std::map<std::string, std::string> logged_;
  struct Waiting {
    int id;
    std::function<void(const std::string &)> done;
  };
  std::vector<Waiting> waiting_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
