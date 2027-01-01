// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Extend on Linux: linux/vdd.js, one to one. A virtual monitor for this computer that only the other one shows:
//   GNOME on Wayland  Mutter's own (RecordVirtual), kept by a small Python process
//   Sway              a headless output
//   X11               a spare output of the graphics driver, made to count as connected: root, by a helper through pkexec
//   X11 with NVIDIA's own driver  a screen in its configuration, from the next login on
// It is on only while Extend is on. The Python and the helper are today's own words. engine/test/vdd.js holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include "pcscreen.h"
#include <deque>
#include <set>

namespace td {

class Vdd {
public:
  using Monitor = PcScreen::Monitor;
  using Found = std::function<void(std::optional<Monitor>)>;
  struct Answer {
    bool ok = false;
    std::string out, err; // err: what it said there, else what went wrong
    int code = 0;
  };
  struct Process { // Mutter's virtual monitor lives as long as it
    virtual ~Process() = default;
    virtual void end() = 0; // its stdin closes
    virtual void kill() = 0;
  };
  struct Hooks {
    // A program for what it says, ended after `ms`. pkexec by that name.
    std::function<void(const std::vector<std::string> &command, int ms, std::function<void(const Answer &)>)> run;
    std::function<std::shared_ptr<Process>(const std::vector<std::string> &command, std::function<void(const std::string &)> line, std::function<void()> gone)> start;
    std::function<void(const std::string &message, const std::string &detail, std::function<void(bool off)>)> ask; // "Switch it off", "Leave it on"
    std::function<void()> change;
    // Small files: none when it can't be read.
    std::function<std::optional<std::string>(const std::string &path)> read;
    std::function<bool(const std::string &path)> there;
    std::function<std::vector<std::string>(const std::string &folder)> names;
    std::function<void(const std::string &path, const std::string &text)> write;
    std::function<void(const std::string &path)> remove;
    std::function<void(const std::string &)> log; // may be missing
  };
  struct Here {
    bool wayland = false, packaged = false; // packaged: from a .deb, whose own files stay
    std::string swaySock, helper, policy, data, home; // data: the app's own folder
  };
  static Here here(const std::string &data, bool packaged);
  static Hooks real(Loop &loop); // all but ask and change

  Vdd(Clock &clock, Here here, Hooks hooks);
  ~Vdd();
  Vdd(const Vdd &) = delete;

  void check(std::function<void()> done = nullptr); // at start, after Install and Remove
  void install(std::function<void()> done = nullptr);
  void remove(std::function<void()> done = nullptr);
  bool addMode(int w, int h); // the size the next one gets; true: the one that's on must be made again
  void setOn(bool on, std::function<void(bool ok, std::optional<Monitor>)> done);
  void setMode(int w, int h, Found done);
  void find(Found done); // none also when it couldn't be asked
  Json view() const { return state_; }
  void join(PcScreen::Hooks &h); // Extend's part of them

  struct File {
    std::string path;
    int mode;
    std::string text;
  };
  static std::vector<File> files(const Here &h); // what the .deb installs, and Install writes
  static std::map<std::string, std::string> scripts(); // tests

private:
  struct Output {
    std::string name;
    bool connected = false, primary = false, active = false;
    double width = 0, height = 0, x = 0, y = 0;
    int id = 0, crtcs = 0;
    std::string edid;
    bool inEdid = false;
    std::vector<std::pair<int, int>> modes;
    double modeWidth = 0, modeHeight = 0; // Sway's
  };
  using Outputs = std::vector<Output>;
  struct Fault {
    std::string message;
    int code = 0;
  };
  using Next = std::function<void()>;
  using Wrong = std::function<void(const Fault &)>;
  struct Ports {
    std::vector<std::string> connected;
    std::string pick;
  };

  bool on() const { return state_["on"].yes(); }
  std::string kind() const { return state_["kind"].s(); }
  void set(std::initializer_list<std::pair<const char *, Json>> l);
  void run(std::vector<std::string> command, std::function<void(const std::string &)> ok, Wrong wrong, int ms = 10000);
  void trying(std::vector<std::string> command, Next then); // whatever comes of it
  void outputs(bool probe, std::function<void(const Outputs &)> ok, Wrong wrong);
  void swayOutputs(std::function<void(const Outputs &)> ok, Wrong wrong);
  void waitFor(std::function<void(std::function<void(bool)>)> look, int ms, std::function<void(bool)> then);
  void look(Found ok, Wrong wrong);
  void waitFound(int ms, Found then);
  void keepPrimary(const std::string &ours, const std::string &was, Next then);

  void checkMutter(Next done);
  void checkX(Next done);
  void nvCheck(const Outputs &outs, Next done);
  void offAsked(std::vector<std::string> names);
  void offEach(std::shared_ptr<std::vector<std::string>> names, size_t k);

  void turn(bool on, std::function<void(bool, std::optional<Monitor>)> done);
  void next();
  void nvOn(Found ok, Wrong wrong);
  void mutterOn(Found ok, Wrong wrong);
  void mutterOff();
  void swayOn(Found ok, Wrong wrong);
  void swayOff(Next then);
  void swayLeftover(Next then);
  void xOn(Found ok, Wrong wrong);
  void xAddMode(int w, int h, std::function<void(const std::string &name)> ok, Wrong wrong);
  void xPlace(int w, int h, Next ok, Wrong wrong);
  void xOff(Next ok, Wrong wrong);
  void xLeftover(Next then);
  void mark();
  void force(const std::string &state, const std::string &connector, Next ok, Wrong wrong);
  void layout(int w, int h, Next ok, Wrong wrong);

  bool helperReady() const;
  std::string connectorName(const Output &o) const;
  bool hasConnector(const Output &o) const;
  Outputs spareOf(const Outputs &all) const;
  Ports nvPorts() const;
  std::string markFile() const { return here_.data + "/extend-output.json"; }
  std::string swayMarkFile() const { return here_.data + "/extend-sway.json"; }
  void say(const std::string &s) const { if (on_.log) on_.log("[vdd] " + s); }
  template <class F> auto safe(F f) { // nothing once we're gone
    return [alive = alive_, f = std::move(f)](auto &&...a) { if (*alive) f(std::forward<decltype(a)>(a)...); };
  }

  Clock &clock_;
  const Here here_;
  const Hooks on_;
  Json state_;
  std::optional<Monitor> mon_;
  int w_ = 1920, h_ = 1080;
  std::shared_ptr<Process> proc_;
  std::string output_, connector_, mode_; // X11's output we drive, the kernel's name for it while it's forced, its mode
  bool gnome_ = false; // X11 under Mutter: outputs go on and off through it
  std::set<std::string> declined_;
  bool asking_ = false, turning_ = false;
  std::deque<Next> turns_; // Extend off and straight on again must not meet halfway
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
