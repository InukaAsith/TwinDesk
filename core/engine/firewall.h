// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Whether the firewall lets the other devices in, and Fix: windows/firewall.js with ps.js and portable.js's part of it, linux/system.js's ufw and
// firewalld, and what {windows,linux}/main.js does around them. engine/test/firewall.js holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include <optional>
#include <string>
#include <vector>

namespace td {

// Our own PowerShell scripts (windows/scripts/*.ps1): normally, or elevated (one prompt, waits for it to finish), with named arguments. What goes in
// is only ever an argument, so none of it is read as PowerShell.
namespace ps {
using Args = std::vector<std::pair<std::string, Json>>;
using Done = std::function<void(const std::string &why, const std::string &out)>;
using Run = std::function<void(const std::vector<std::string> &command, int ms, Done)>; // powershell.exe with these

std::vector<std::string> argv(const Args &args); // true is a switch; false, "" and null are left out: powershell.exe -File drops empty ones
std::string quote(const std::string &arg); // one of a Windows command line
struct Portable { // TwinDesk Portable: as administrator only, and never an install
  bool on = false, admin = false;
};
std::string refuse(const Portable &p, const std::string &script); // "": it may run
std::vector<std::string> script(const std::string &folder, const std::string &name, const Args &args); // after powershell.exe
std::vector<std::string> elevated(const std::string &folder, const std::string &name, const Args &args);
Run real(Loop &loop); // Windows' own PowerShell
bool admin(); // are we

// A driver from the internet, before the administrator prompt: through Windows' proxy, which PowerShell's download isn't (#348). Its hash is checked.
void fetch(Loop &loop, const std::string &url, const std::string &sha256, const std::string &file, std::function<void(const std::string &why)> done);
std::string reason(const std::string &why, const std::string &host); // why a download failed, in plain words
std::string result(const std::string &file, const std::string &missing); // what a script left in a file
} // namespace ps

class Firewall {
public:
  struct Ran {
    int code = 0; // -1: it couldn't run, or took too long
    std::string out, err;
  };
  using Run = std::function<void(const std::vector<std::string> &command, int ms, std::function<void(const Ran &)>)>;
  struct Hooks {
    // Linux
    Run run; // pkexec too
    std::function<Json()> kept; // firewall.json: what ufw was fixed for (it can't be asked)
    std::function<void(const Json &)> keep;
    bool nixos = false;
    int tcp = 47800, udp = 47801; // ours
    // Windows, when there's `ps`
    ps::Run ps;
    std::string scripts, exe; // exe: which program the rules are for
    std::function<ps::Portable()> portable;
    std::function<void()> change;
  };
  Firewall(Clock &c, Hooks h) : clock_(c), h_(std::move(h)) {}
  ~Firewall() { *alive_ = false; }
  const Json &view() const { return fw_; }
  void check();
  void fix();

  static Json interpret(const Json &payload); // Windows'
  static std::vector<std::string> zones(const std::string &out); // firewall-cmd --get-active-zones
  static bool covers(const std::string &list, int port, const std::string &proto); // "1025-65535/tcp 47801/udp"

private:
  using Zones = std::function<void(const std::vector<std::string> &)>;
  void found(Json r);
  void failed(const std::string &why);
  void windows(std::function<void(const Json &)> done);
  void linux_(bool fixed, std::function<void(const Json &)> done);
  void active(Zones done);
  void open(std::function<void(bool)> done);
  void zone(std::vector<std::string> left, std::function<void(bool)> done);
  void fixWindows();
  void fixLinux();
  void asRoot(const std::string &script);
  template <class F> auto mine(F f) { return [alive = alive_, f = std::move(f)](const auto &...a) { if (*alive) f(a...); }; }

  Clock &clock_;
  const Hooks h_;
  Json fw_{{"checking", true}, {"ok", Json()}, {"message", "Checking…"}};
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

Firewall::Run runner(Loop &loop); // the real one: pkexec from the user's systemd where the app may not gain rights (pkexec.js)

} // namespace td
