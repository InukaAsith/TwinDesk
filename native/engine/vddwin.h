// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Extend on Windows: windows/vdd.js, one to one. Virtual monitors from the Virtual Display Driver (MIT; an IddCx driver, signed by SignPath
// Foundation). It's installed once, as administrator (scripts/vdd-install.ps1); after that two tasks of Windows' scheduler, which the person may run,
// switch it on and off without a prompt. One monitor is Extend's, there only while Extend is on. Share screen › Add virtual display makes more: the
// driver makes as many as its settings say when it starts, so another number restarts it. engine/test/vddwin.js holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include "pcscreen.h"

namespace td {

class VddWin {
public:
  using Monitor = PcScreen::Monitor;
  using Found = std::function<void(std::optional<Monitor>)>;
  using Next = std::function<void()>;
  using Said = std::function<void(const std::string &why, const std::string &out)>; // why: "" when it went well
  struct Hooks {
    std::function<void(const std::string &cmd, const Json &args, std::function<void(const std::string &why, const Json &)>)> helper;
    // windows/scripts/<name>.ps1, as administrator or not.
    std::function<void(const std::string &name, const std::vector<std::pair<std::string, Json>> &args, bool admin, int ms, Said)> script;
    std::function<std::string(const std::string &name)> refuse; // TwinDesk Portable: why not, else ""
    std::function<void(const std::string &url, const std::string &sha256, const std::string &file, std::function<void(const std::string &why)>)> fetch;
    std::function<void(const std::vector<std::string> &command, int ms, std::function<void(bool ok)>)> run; // schtasks
    std::function<std::optional<std::string>(const std::string &path)> read;
    std::function<bool(const std::string &path, const std::string &text)> write;
    std::function<void(const std::string &path)> remove;
    std::function<void()> change;
  };
  struct Here {
    std::string data, program, schtasks; // our own folder; the helper's .exe, which the install lets run
  };
  VddWin(Clock &clock, Here here, Hooks hooks) : loop_(clock), here_(std::move(here)), on_(std::move(hooks)) {}
  ~VddWin() { *alive_ = false; }
  VddWin(const VddWin &) = delete;

  void check(Next done = nullptr); // at start, after Install and Remove
  void install(Next done = nullptr);
  void remove(Next done = nullptr);
  void setExtras(const Json &list, Next done = nullptr); // the added ones wanted: [{slot, width, height}]
  Json extrasView() const;                               // of those on the desktop: [{slot, name, x, y, width, height}]
  bool addMode(int w, int h); // true: the driver has to start again to know it
  void setOn(bool on, std::function<void(bool ok, std::optional<Monitor>)> done, bool force = false);
  void restart(Next done);
  void setMode(const Monitor &m, int w, int h, Found done);
  void setMode(int w, int h, Found done) { setMode(mon_.value_or(Monitor{}), w, h, std::move(done)); } // the one that's on
  void find(std::function<void(bool known, std::optional<Monitor>)> done, bool all = false);
  void shutdown(Next done); // TwinDesk quits: every virtual monitor goes
  Json view() const { return state_; }
  void join(PcScreen::Hooks &h); // Extend's part of them

private:
  struct Extra { Json slot; int w = 0, h = 0; };
  using Done = std::function<void(bool, std::optional<Monitor>)>;
  void set(std::initializer_list<std::pair<const char *, Json>> l);
  int count() const { return int(wanted_) + int(extras_.size()); }
  bool writeCount(int n);
  void task(bool on, Next then);
  void until(std::function<bool()> test, int64_t end, bool all, std::function<void(Next)> miss, std::function<void(bool)> then);
  void turn(bool on, int64_t end, bool again, Done done);
  void sizeExtras(size_t k, Next then);
  std::string file(const char *name) const { return here_.data + "\\" + name; }
  template <class F> auto safe(F f) { // nothing once we're gone
    return [alive = alive_, f = std::move(f)](auto &&...a) { if (*alive) f(std::forward<decltype(a)>(a)...); };
  }

  Clock &loop_;
  const Here here_;
  const Hooks on_;
  Json state_{{"checked", false}, {"installed", false}, {"on", false}, {"busy", ""}, {"message", ""}};
  std::vector<Extra> extras_;
  std::vector<Monitor> extraMons_; // those on the desktop, in the slots' order
  std::optional<Monitor> mon_;     // Extend's
  bool wanted_ = false, closing_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
