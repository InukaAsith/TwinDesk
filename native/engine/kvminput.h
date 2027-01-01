// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The crossing (meshkvm.h, kvm.h) on input's own thread (input.h), joined to its helper, its lanes and, with several devices,
// the layout. A mouse move goes helper → crossing → lane, and on the other computer lane → crossing → helper, and never through
// the main thread. This is the main thread's side: what it knows it leaves here (know, change, message), what comes of it is
// told to it later (Hooks, all on the main thread). engine/test/kvminput.cpp measures it with the main thread stopped.
//
// The helper is input's own copy of the program: the radio, the clipboard and the windows are asked of the main thread's, so no
// picture and no long list comes this way.
#pragma once
#include "helper.h"
#include "input.h"
#include "kvm.h"
#include <atomic>
#include <set>

namespace td {

class KvmInput {
public:
  using Mode = MeshKvm::Mode;
  struct Device { // with one device: only `phone…` and the drags count
    bool in = true, out = true;         // the pair's Mouse and keyboard: it drives us, we drive it
    bool phone = false;                 // driven from here (phone-bridge.js)
    bool phoneReady = true;
    bool takesDrags = false;            // the Mac's
    bool connected = false, mesh = true; // its session is up; an app for several devices
    bool online = false;                // connected, or here through another device
    bool endsChain = false;             // a phone
  };
  struct State { // what the crossing asks and may not wait for
    std::map<std::string, Device> devices; // paired, or known through those
    std::set<std::string> blocked;      // the sides a phone's window in front reaches
    bool dragSides = false, arming = false; // the Mac's
    MeshKvm::Drag carried;              // the other device's drag that's here; id empty: none
    Json accel = kNone;                 // Linux's: the desktop's mouse acceleration, when it's not the one read here (desktopinput.h)
    bool flickOff = false;
    Json phones = kNone;                // { id: displays } of the phones connected here
  };
  struct Line { // a session's: set from any thread, as often as it likes
    std::atomic<double> heard{0}, queued{0}; // when it last said something; bytes waiting for it
  };
  struct Seen { // how it is, as of the last `change`
    Mode mode = MeshKvm::Home;
    std::string partner;
    bool keyboardOnly = false, linked = false, paused = false, locked = false, peerDrags = false, passing = false;
    double rtt = -1; // the lane's; -1: none up
    Json view = kNone, layout = kNone; // for the window; layout: LayoutSync::state, several devices
  };
  // As MeshKvm::Hooks' of the same name, but on the main thread, later. Any may be left out.
  struct Hooks {
    std::function<void(const std::string &id, const Json &m)> send;
    std::function<void(const std::string &section, const Json &v)> save; // settings: kvm, layout, layoutDisplays
    std::function<void(const std::string &id)> select;
    std::function<void(const std::string &id, bool on)> busy;
    std::function<void(const Json &m, const std::string &id)> phone; // without Options::phone
    // Files that cross with the pointer: kvm.take or kvm.home said how many paths; what can't be read is found out here.
    std::function<void(const MeshKvm::Drag &, const std::vector<std::string> &paths, const std::string &to)> begin;
    std::function<void(const std::string &id)> unsent, dragBack, forgetDrag;
    std::function<void()> dragHere, dragPlaced, dragCancel, dragDrop, dragGone;
    std::function<void()> fileKeysReset, clipboard, releaseInput;
    std::function<void(const Json &ev, const std::string &to)> moveWindow;
    std::function<void(const Json &)> flick, strip;
    std::function<void(Side side, bool leaving)> flash;
    std::function<void(const std::string &arg)> missionControl;
    std::function<void(std::function<void()> none)> launcher; // none: may be called at once or later, from the main thread
    std::function<void(const std::string &list)> numbers;
    std::function<void(const Seen &)> change;
    std::function<void(bool on, bool here, bool ble)> linked;
    std::function<void(bool on, Mode)> lock;
    std::function<void(Mode, Mode was)> where;
    std::function<void(const std::string &name, const Json &m)> event; // the helper's, but for the input itself
    std::function<void(bool running, const std::string &error)> helper;
    std::function<void(const std::string &)> log;
  };
  struct Options {
    MeshKvm::Os os = MeshKvm::Linux;
    bool several = true;     // Multi-device; false: Kvm, one device
    std::string self;
    Json settings;           // kvm, keys and files; layout and layoutDisplays with several
    Json displays = Json::List{}; // ours, checked
    std::string selected;
    bool dockSwipes = true, gestureKeys = false; // the Mac's
    State state;
    Helper::Options helper;  // its functions run on input's thread
    std::function<std::unique_ptr<Helper>(Loop &loop, Helper::Options o)> makeHelper; // on input's thread; none: a Helper. Full KVM: a FullKvmHelper
    // What drives a phone (appandroid.cpp's Hand), made and let go of on input's thread. What it returns takes the place of Hooks::phone;
    // `back`: what it answers for the phone, which the crossing gets after what's running now.
    using Bridge = std::function<void(const Json &m, const std::string &id)>;
    std::function<Bridge(Loop &loop, Bridge back)> phone;
    std::function<bool(const Json &ev)> fileKeys; // on input's thread, at once: copy and paste of files, among the keys while driving
    std::function<void()> fileKeysReset; // there too; else Hooks::fileKeysReset is told
  };
  KvmInput(Loop &main, Options o, Hooks h);
  ~KvmInput(); // nothing more is told; shutdown first
  KvmInput(const KvmInput &) = delete;
  KvmInput &operator=(const KvmInput &) = delete;

  void start(); // the helper
  void stop();
  void shutdown(std::function<void()> then); // home, the helper ended; then: once all it had to say was told, for the sessions to end

  // The session. A lane made here may be let go of anywhere.
  LanePtr lane(Json &field); // to call another: hello's `il` in field, null: none
  LanePtr offer(const Json &il, const std::string &ip, Json &field); // called: welcome's `il` in field; none: no lane
  bool accept(const LanePtr &l, const Json &il, const std::string &ip); // on welcome's
  std::shared_ptr<Line> line(const std::string &id); // for the engine to keep up to date; "": Bluetooth's pipe
  void up(MeshKvm::Peer p);
  void down(const std::string &id);
  void message(const Json &m, const std::string &from); // kvm.*, k.*, drag.policy, layout, layout.displays

  // What changed. In the order they're called.
  void know(State s);
  void displays(Json mine);
  void change(const std::string &section, const Json &patch); // settings: kvm, keys, files. `save` comes with the whole of kvm
  void config(); // files wanted, a window in front, acceleration: the helper is told again

  const Seen &seen() const { return seen_; }
  // Anything else of it, on input's thread, waited for: a person's click, never something that comes often.
  void mesh(const std::function<void(MeshKvm &, LayoutSync &)> &fn);
  void one(const std::function<void(Kvm &)> &fn);
  void post(std::function<void()> fn) { input_.post(std::move(fn)); } // for what Options::phone made; not waited for
  // KDE's own moving (KdeMoves::Hooks cross and go); done: on the main thread.
  void windowTo(const std::string &side, double offset, std::function<void(std::optional<WindowTo>)> done);
  void windowGo(const std::string &side, double offset, std::function<void(bool)> done);
  // The input helper for others: what a viewer presses here goes by the same way.
  void helper(const std::string &cmd, Json args = kNone);
  void request(const std::string &cmd, Json args, Helper::Reply done, int ms = Helper::kRequestMs); // done: on the main thread

private:
  struct There; // all of it that lives on input's thread
  Hooks h_;
  Seen seen_;
  std::map<std::string, std::shared_ptr<Line>> lines_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true); // the main thread's: what's told late finds nobody
  Input input_;
  std::unique_ptr<There> there_;
#ifdef __linux__
  std::unique_ptr<class PointerAccel> accel_; // the main thread's: it reads files
#endif
};

} // namespace td
