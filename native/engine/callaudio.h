// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's calls heard and spoken on this computer: over Bluetooth, this computer as its hands-free ({linux,windows,mac}/callaudio.js; made
// only while Calls and its Bluetooth option are on with a phone connected), over TwinDesk's own connection (shared/callsound.js), and an
// iPhone's through the microphone and speaker picked (shared/callbridge.js). On the main thread; the programs are on theirs.
#pragma once
#include "ancscall.h"

namespace td {

class Child;

class CallAudio : public AncsCalls::Audio {
public:
  CallAudio(Clock &c, PhoneHub::AudioHooks h) : clock_(c), h_(std::move(h)) {}
  ~CallAudio() override;
  CallAudio(const CallAudio &) = delete;
  CallAudio &operator=(const CallAudio &) = delete;

protected:
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  const Json *device() const; // which of devices_ is the phone
  bool pick(); // sets id_: the one picked for it before, else the one with its Bluetooth name. No: it's said what's missing
  bool open() const { return state_ == "needs-pair" || state_ == "choose"; } // it may be paired or picked yet
  void address(const std::string &a);
  void again(std::function<void()> then); // dropped or refused: a little later, a few times
  std::string named(const char *other = "the phone") const; // the paired device, or the phone
  std::string phoneOr() const { return phone_.empty() ? "the phone" : phone_; }
  std::string soon() const;
  virtual void set(const char *state);
  Clock &clock_;
  const PhoneHub::AudioHooks h_;
  std::string phone_, id_, state_ = "starting", error_, address_;
  Json devices_ = Json::List{}; // {id, name, …}
  bool power_ = true, here_ = false, stopped_ = false;
  int tries_ = 0, timer_ = 0, gen_ = 0; // gen_: a newer start() or stop() makes older answers moot
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Linux: BlueZ connects to the phone (busctl), PipeWire plays the call; its streams are moved to the devices picked (pactl).
class CallAudioLinux final : public CallAudio {
public:
  struct Result {
    bool ok = false, missing = false, late = false; // missing: there's no such program
    std::string out, err; // err, when it failed: what it said, else ""
    std::string why;      // Node's word for it
  };
  struct Job { // one that goes on; deleted: ended
    virtual ~Job() = default;
  };
  struct Hooks {
    std::function<void(const std::vector<std::string> &command, int ms, std::function<void(const Result &)>)> run; // the answer never comes inside it
    std::function<std::unique_ptr<Job>(const std::vector<std::string> &command, std::function<void(const std::string &line)>, std::function<void(bool missing)> gone)> watch;
    std::function<bool()> adapter; // the kernel knows one
    std::function<Json()> picks = [] { return Json{{"mic", ""}, {"out", ""}}; }; // {mic, out}: names
  };
  static Hooks programs(Loop &loop); // the real ones; picks is yours

  CallAudioLinux(Clock &c, PhoneHub::AudioHooks h, Hooks sys) : CallAudio(c, std::move(h)), s_(std::move(sys)) {}
  ~CallAudioLinux() override;
  Json view() const override;
  void start(const std::string &phone) override;
  void stop() override;
  void phone(const std::string &name) override;
  void unpair() override;
  void check() override;
  void idle() override;
  void transfer(bool here) override;
  void mute(bool on) override;
  static std::vector<int64_t> streams(const Json &list, const std::string &address); // the call's, never its music
  static std::string device(const Json &list, const std::string &want); // pactl's name of the one the page calls `want`; "": not there

private:
  using Then = std::function<void(const Result &)>;
  void busctl(std::vector<std::string> args, Then then, int ms = 10000);
  void profile(const std::string &path, const char *what, Then then, int ms = 10000);
  void set(const char *state) override;
  void info(int gen);
  void connect(const std::string &path, int gen);
  void follow(const std::string &path, int gen);
  void look(const std::string &path, int gen);
  void unfollow();
  void retry();
  void microphone(bool on);
  void routes();
  void route();
  void move(const std::string &want, const char *devices, const char *streams, const char *how, const char *other, std::function<void(bool)> then);
  void list(const char *what, std::function<void(const Json &)> then);
  const Hooks s_;
  std::unique_ptr<Job> follow_, routes_;
  int routeTimer_ = 0, poll_ = 0; // poll_: no gdbus, a look now and then instead
  bool moved_ = false;  // a call's sound went to a picked one: back to the default when nothing is
  bool parked_ = false; // moved to the phone for this call
  bool forgetting_ = false;
  std::string micIs_ = "@DEFAULT_SOURCE@"; // the one muted
  std::optional<bool> micWas_; // its mute before ours
};

// What our own helper says and is told, on Windows and the Mac (macshare-calls): one JSON object a line. Deleted: its stdin ends, it lets
// the phone go, then exits.
struct CallLine {
  virtual ~CallLine() = default;
  virtual void say(const Json &m) = 0;
};
using CallLines = std::function<std::unique_ptr<CallLine>(std::function<void(const Json &)> said, std::function<void()> gone)>; // may be deleted in either
CallLines callProgram(Loop &loop, const std::string &program);

class CallAudioWindows final : public CallAudio {
public:
  struct Hooks {
    CallLines line;
    std::function<bool()> there; // the helper and its package
    // scripts/calls-register.ps1, {ok} or {error}: the package for this user, again when its version or place changed (force).
    std::function<void(bool force, std::function<void(const Json &)>)> package;
    std::string certificate; // for a dev build's message
    bool guard = false;      // connected only while a call can be heard and spoken here (an iPhone's)
    std::function<Json()> picks = [] { return Json{{"mic", ""}, {"out", ""}}; };
    std::function<void(const std::string &)> log;
  };
  // package, the real one. scripts: windows/scripts; msix: the package; root: where TwinDesk is, its helper in it.
  static std::function<void(bool, std::function<void(const Json &)>)> registers(Loop &loop, const std::string &scripts, const std::string &msix, const std::string &root);
  // The same for any package of ours: force, or remove.
  using Packages = std::function<void(bool force, bool remove, std::function<void(const Json &)>)>;
  static Packages packages(Loop &loop, const std::string &scripts, const std::string &name, const std::string &version, const std::string &msix, const std::string &root);
  static const char *const kLimit; // said under Calls' switch: what no app can change
  // no: Windows said it, kept by the app: not asked again until it restarts.
  CallAudioWindows(Clock &c, PhoneHub::AudioHooks h, Hooks sys, std::string &no);
  Json view() const override;
  void start(const std::string &phone) override;
  void stop() override;
  void phone(const std::string &name) override;
  void unpair() override;
  void check() override;
  void idle() override;
  void transfer(bool here) override { say(Json{{"cmd", "audio"}, {"here", here}}); }
  void mute(bool on) override { say(Json{{"cmd", "mute"}, {"on", on}}); }
  bool line() const override { return true; }
  std::string status() const override { return status_; }
  Json who() const override { return who_; }
  void answer() override { say(Json{{"cmd", "answer"}}); }
  void end() override { say(Json{{"cmd", "end"}}); }
  void dial(const std::string &number) override { say(Json{{"cmd", "dial"}, {"number", number}}); }
  void release() override { say(Json{{"cmd", "release"}}); }

private:
  void say(const Json &m) { if (line_) line_->say(m); }
  void launch(int gen, bool force);
  void said(const Json &m);
  void info(const Json &m);
  void state(const Json &m);
  void denied(const char *how, std::string text);
  void retry();
  const Hooks s_;
  std::string &no_;
  std::unique_ptr<CallLine> line_;
  bool local_ = true;  // Windows can play calls here (not while its call devices are Bluetooth)
  bool forced_ = false; // registered again once
  bool denied_ = false;
  std::string denial_, why_, status_;
  Json who_;
};

class CallAudioMac final : public CallAudio {
public:
  struct Hooks {
    CallLines line;
    std::function<bool()> there;
  };
  CallAudioMac(Clock &c, PhoneHub::AudioHooks h, Hooks sys) : CallAudio(c, std::move(h)), s_(std::move(sys)) {}
  Json view() const override;
  void start(const std::string &phone) override;
  void stop() override;
  void phone(const std::string &name) override;
  void idle() override { if (muted_) mute(false); }
  void transfer(bool here) override { say(Json{{"cmd", here ? "here" : "phone"}}); }
  void mute(bool on) override { muted_ = on, say(Json{{"cmd", "mute"}, {"on", on}}); }

private:
  void say(const Json &m) { if (line_) line_->say(m); }
  bool launch();
  void said(const Json &m);
  const Hooks s_;
  std::unique_ptr<CallLine> line_;
  bool muted_ = false;
};

// A call's sound over TwinDesk's own connection: the phone line's, or a call or voice chat's in one app. A helper on the phone
// (native/call-sound) takes it there, a window here plays it and gives it this computer's microphone. Between calls nothing runs.
class CallSound final : public PhoneHub::Sound {
public:
  struct Job { // the helper; deleted: ended
    virtual ~Job() = default;
    virtual void letGo() = 0; // it gives the phone its volume back, then ends
  };
  struct Line { // to it; deleted: closed
    virtual ~Line() = default;
    virtual void write(const std::string &b) = 0;
    virtual size_t waiting() const = 0;
  };
  struct Window { // speakers and microphone; deleted: closed
    virtual ~Window() = default;
    virtual void mute(bool on) = 0;
    virtual void play(std::string_view pcm) = 0;
  };
  struct Ear { // what the window says. It may be deleted in `failed` and `ready`
    std::function<void(std::string_view pcm)> sound; // the microphone's
    std::function<void(const std::string &)> failed;
    std::function<void()> ready;
  };
  struct Hooks {
    std::function<bool()> adb;           // it can be used
    std::function<std::string()> serial; // the connected phone's, or ""
    std::function<std::string()> jar;    // the helper's file here, or ""
    std::function<void(const std::string &serial, const std::string &local, const std::string &remote, Adb::Done)> push;
    std::function<void(const std::string &serial, const std::string &name, std::function<void(const std::string &error, int port)>)> forward;
    std::function<void(const std::string &serial, int port)> unforward;
    std::function<std::unique_ptr<Job>(const std::string &serial, const std::string &command, const std::string &input, std::function<void(const std::string &)> out, std::function<void(const std::string &)> err, std::function<void()> gone)> shell;
    std::function<std::unique_ptr<Line>(int port, std::function<void()> up, std::function<void(std::string_view)> data)> dial;
    std::function<std::unique_ptr<Window>(Ear)> window;
    std::function<void(std::function<void(bool)>)> microphone; // may be missing: asks for the right to it (macOS)
    std::function<std::string(size_t)> random; // bytes
    std::function<void(const std::string &)> log;
  };
  // shell, dial, push, forward, unforward and random, the real ones. begin and end: AdbUse's, the phone isn't let go of under it.
  static void phone(Hooks &h, Loop &loop, Adb &adb, std::function<void(const std::string &serial)> begin, std::function<void(const std::string &serial)> end);
  static std::string jar(const std::string &server, const std::vector<std::string> &folders, const std::function<bool(const std::string &)> &exists); // beside scrcpy's server, else in these

  CallSound(Clock &c, Hooks h, std::function<void()> change) : clock_(c), h_(std::move(h)), change_(std::move(change)) {}
  ~CallSound() override;
  CallSound(const CallSound &) = delete;
  CallSound &operator=(const CallSound &) = delete;
  Json view() const override { return Json{{"state", state_}, {"app", app_}, {"error", error_}}; }
  void start(const std::string &app) override;
  void stop() override;
  void mute(bool on) override;
  void forget() override { pushed_.clear(); }
  void chats(std::function<void(const Json &items, const std::string &error)> done) override;

private:
  struct Run;
  using Mine = std::weak_ptr<Run>;
  using Next = std::function<void(const char *code, const std::string &text)>; // code "": it's there
  void set(const char *state, const std::string &app, std::string error = "");
  void fail(const Mine &m, const std::string &code, const std::string &text);
  void drop();
  void push(const std::string &serial, Next next);
  void ready(const Mine &m);
  void line(const Mine &m, const std::string &l);
  std::string can() const { return h_.adb() ? h_.serial() : ""; }
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  Clock &clock_;
  const Hooks h_;
  const std::function<void()> change_;
  std::string state_ = "off", app_, error_, pushed_; // pushed_: the phone the helper is on
  std::shared_ptr<Run> run_; // what goes on now; another start or a stop replaces it
  bool muted_ = false;
  struct Left {
    std::unique_ptr<Job> job;
    int timer = 0;
  };
  std::map<int, Left> left_; // helpers that end, and those that list the chats
  int next_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// An iPhone's call between its line and the microphone and speaker picked: Windows plays one only through its default ones, and not at all
// with a Bluetooth headset connected. A hidden window, there only during a call.
class CallBridge final : public AncsCalls::Bridge {
public:
  struct Window { // callbridge.html; deleted: closed
    virtual ~Window() = default;
    virtual void tell(const Json &m) = 0;
  };
  // said: what its page says; closed: it went by itself. It may be deleted in either.
  using Make = std::function<std::unique_ptr<Window>(std::function<void(const Json &)> said, std::function<void()> closed)>;
  CallBridge(Make make, std::function<void()> change, std::function<void(const std::string &)> log) : make_(std::move(make)), change_(std::move(change)), log_(std::move(log)) {}
  std::string state() const override { return state_; }
  const std::string &why() const { return why_; }
  void start(const Json &want) override;
  void mute(bool on) override;
  void stop() override;

private:
  void said(const Json &m);
  void set(const std::string &state, const std::string &why = "", const Json &m = {});
  void go();
  const Make make_;
  const std::function<void()> change_;
  const std::function<void(const std::string &)> log_;
  std::unique_ptr<Window> win_;
  Json want_;
  bool ready_ = false;
  std::string state_ = "off", why_;
};

} // namespace td
