// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "devlocal.h"
#include "deckhost.h"
#include "jstext.h"
#include "kvmparts.h"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <map>
#include <sstream>
#ifndef _WIN32
#include <cerrno>
#include <csignal>
#include <fcntl.h>
#include <mutex>
#include <spawn.h>
#include <sys/wait.h>
#include <thread>
extern char **environ;
#endif

namespace td {
namespace fs = std::filesystem;
namespace {
// The default output's volume through Core Audio (IAudioEndpointVolume).
const char *const kWinVol = R"ps(
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume { int f(); int g(); int h(); int i(); int SetMasterVolumeLevelScalar(float l, Guid c); int j(); int GetMasterVolumeLevelScalar(out float l); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid id, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}
public static class TdVol {
  static IAudioEndpointVolume Ep() { var e = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom()); IMMDevice d; e.GetDefaultAudioEndpoint(0, 1, out d);
    var id = typeof(IAudioEndpointVolume).GUID; object o; d.Activate(ref id, 23, IntPtr.Zero, out o); return (IAudioEndpointVolume)o; }
  public static float Get() { float l; Ep().GetMasterVolumeLevelScalar(out l); return l; }
  public static void Set(float l) { Ep().SetMasterVolumeLevelScalar(l, Guid.Empty); }
}
'@)ps";
// The Bluetooth radio through WinRT (no administrator rights needed).
const char *const kWinBt = R"ps(
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$await = ([System.WindowsRuntimeSystemExtensions].GetMethods() | ? { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, $t) { $task = $await.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
[Windows.Devices.Radios.Radio,Windows.System.Devices,ContentType=WindowsRuntime] | Out-Null
$radios = Await ([Windows.Devices.Radios.Radio]::GetRadiosAsync()) ([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$bt = $radios | ? { $_.Kind -eq 'Bluetooth' } | Select-Object -First 1)ps";
const char *const kDndKey = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings";
const char *const kSession = "/System/Library/CoreServices/Menu Extras/User.menu/Contents/Resources/CGSession";

double clamp(double v) { return std::isnan(v) ? 0 : std::max(0.0, std::min(1.0, v)); }
double number(const std::string &s) { return js::number(Json(s)); }
double rounded(double v) { return v - std::floor(v) >= 0.5 ? std::floor(v) + 1 : std::floor(v); }
Json battery(double level, bool charging) { // {}: there's none
  const double n = rounded(level);
  Json o{{"x", 0}};
  o.erase("x");
  if (std::isfinite(n) && n >= 0 && n <= 100) o.set("battery", n), o.set("charging", charging);
  return o;
}
void add(Json &to, const Json &b) { for (const auto &x : b.map()) to.set(x.first, x.second); }
bool plugged(double status) { return status == 2 || status == 3 || (status >= 6 && status <= 9 && status == std::floor(status)); } // Win32_Battery: 1 discharging, 2 on AC, 3 full, 6–9 charging
bool digit(char c) { return c >= '0' && c <= '9'; }
size_t past(const std::string &s, size_t k) { // the spaces
  while (k < s.size()) {
    size_t next = k;
    if (!js::space(js::letter(s, next))) break;
    k = next;
  }
  return k;
}
const std::string kLetters = "abcdefghijklmnopqrstuvwxyz ";

// pmset -g batt: InternalBattery…  57%; discharging; …
Json macBattery(const std::string &out, bool &any) {
  const std::string low = js::lower(out);
  for (size_t at = 0; (at = low.find("internalbattery", at)) != low.npos; at++) {
    const size_t end = std::min(out.find('\n', at), out.size());
    for (size_t k = at + 15; k < end; k++) {
      if (!digit(out[k])) continue;
      size_t to = k;
      while (to < out.size() && digit(out[to])) to++;
      if (out.compare(to, 2, "%;")) { k = to; continue; }
      const size_t from = past(out, to + 2);
      const size_t stop = std::min(low.find_first_not_of(kLetters, from), low.size());
      if (stop == from && (from == to + 2 || out[from - 1] != ' ')) { k = to; continue; }
      any = true;
      return battery(number(out.substr(k, to - k)), low.substr(from, stop - from).find("discharging") == std::string::npos && out.find("AC Power") != out.npos);
    }
  }
  any = false;
  return battery(NAN, false);
}
// wpctl's "Volume: 0.45", else pactl's first "45%"
std::optional<double> linuxVolume(const std::string &out) {
  for (size_t at = 0; (at = out.find("Volume:", at)) != out.npos; at++) {
    const size_t from = past(out, at + 7), to = std::min(out.find_first_not_of("0123456789.", from), out.size());
    if (to > from) return clamp(number(out.substr(from, to - from)));
  }
  for (size_t at = 0; at < out.size(); at++) {
    if (!digit(out[at])) continue;
    const size_t from = at;
    while (at < out.size() && digit(out[at])) at++;
    if (at < out.size() && out[at] == '%') return clamp(number(out.substr(from, at - from)) / 100);
  }
  return std::nullopt;
}
bool powered(const std::string &out, bool yes) { // Powered: / Powered:\s*yes
  for (size_t at = 0; (at = out.find("Powered:", at)) != out.npos; at++) if (!yes || !out.compare(past(out, at + 8), 3, "yes")) return true;
  return false;
}
} // namespace

DevLocal::DevLocal(Clock &clock, System s) : clock_(clock), s_(std::move(s)), win_(s_.platform == "win32"), mac_(s_.platform == "darwin") {
  const auto &w = s_.which;
  if (win_) { caps_ = Json{{"ring", true}, {"lock", true}, {"sleep", true}, {"bluetooth", true}, {"dnd", true}, {"volume", true}}; return; }
  if (mac_) { // Focus has no interface for apps: no Do not disturb
    caps_ = Json{{"ring", true}, {"lock", true}, {"sleep", true}, {"bluetooth", w("blueutil") || there("/opt/homebrew/bin/blueutil") || there("/usr/local/bin/blueutil")}, {"dnd", false}, {"volume", true}};
    return;
  }
  const char *d = getenv("XDG_CURRENT_DESKTOP");
  const std::string desktop = js::lower(d ? d : "");
  bool gnome = false;
  for (const char *x : {"gnome", "unity", "pantheon", "budgie"}) gnome = gnome || desktop.find(x) != std::string::npos;
  caps_ = Json{{"ring", w("paplay") || w("pw-play") || w("canberra-gtk-play")}, {"lock", w("loginctl")}, {"sleep", w("systemctl")}, {"bluetooth", w("bluetoothctl")},
               {"dnd", gnome && w("gsettings")}, {"volume", w("wpctl") || w("pactl")}};
}
DevLocal::~DevLocal() {
  *alive_ = false;
  onStop = nullptr;
  ring(false);
}

bool DevLocal::there(const std::string &path) const {
  std::error_code e;
  return fs::exists(s_.root.empty() ? fs::u8path(path) : fs::u8path(s_.root.u8string() + path), e);
}
std::string DevLocal::blueutil() const {
  for (const char *p : {"/opt/homebrew/bin/blueutil", "/usr/local/bin/blueutil"}) if (there(p)) return p;
  return "blueutil";
}
void DevLocal::run(Args command, Ran done, int ms) {
  s_.run(command, ms, [alive = std::weak_ptr<bool>(alive_), done = std::move(done)](bool ok, const std::string &out) { if (const auto a = alive.lock(); a && *a) done(ok, out); });
}
void DevLocal::ps(const std::string &script, Ran done, int ms) { run({"powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script}, std::move(done), ms); }

// ---- its battery ----

Json DevLocal::linuxBattery() const { // the first that's the computer's: a mouse's or a headset's has a scope
  const fs::path root = s_.root.empty() ? fs::path("/sys/class/power_supply") : s_.root / "sys/class/power_supply";
  std::vector<std::string> names;
  std::error_code e;
  for (fs::directory_iterator it(root, e), end; !e && it != end; it.increment(e)) names.push_back(it->path().filename().u8string());
  std::sort(names.begin(), names.end());
  for (const std::string &n : names) {
    const auto at = [&](const char *f) {
      std::ifstream i(root / fs::u8path(n) / f, std::ios::binary);
      std::ostringstream o;
      if (i) o << i.rdbuf();
      return js::trim(o.str());
    };
    if (at("type") != "Battery" || at("scope") == "Device") continue;
    const std::string cap = at("capacity"), status = at("status");
    if (cap.empty()) continue;
    size_t used = 0;
    const double v = js::real(cap, &used);
    return battery(used == cap.size() ? v : NAN, status == "Charging" || status == "Full");
  }
  return battery(NAN, false);
}
void DevLocal::seen(const Json &b) {
  const bool has = b.has("battery");
  if (!has && battery_.kind() == Json::Null) noBattery_ = true; // never asked again
  battery_ = has ? b : battery(NAN, false);
}
Json DevLocal::batteryNow() {
  const int64_t now = clock_.now(), often = win_ ? 5 * 60000 : mac_ ? 2 * 60000 : 60000;
  const auto last = [this] { return battery_.kind() == Json::Null ? battery(NAN, false) : battery_; };
  if (noBattery_ || busy_ || now - batteryAt_ < often) return last();
  batteryAt_ = now;
  if (!win_ && !mac_) return seen(linuxBattery()), last();
  busy_ = true;
  const auto got = [this](const Json &b) { seen(b), busy_ = false; };
  if (mac_) run({"pmset", "-g", "batt"}, [got](bool, const std::string &out) { bool any; got(macBattery(out, any)); });
  else ps("$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($b) { \"$([int]$b.EstimatedChargeRemaining) $([int]$b.BatteryStatus)\" }", [got](bool ok, const std::string &out) {
    size_t a = 0;
    while (ok && a < out.size() && digit(out[a])) a++;
    size_t b = a + 1;
    while (a && a < out.size() && b < out.size() && digit(out[b])) b++;
    got(a && a < out.size() && out[a] == ' ' && b > a + 1 ? battery(number(out.substr(0, a)), plugged(number(out.substr(a + 1, b - a - 1)))) : battery(NAN, false));
  }, 15000);
  return last();
}
Json DevLocal::batteryKnown() {
  if (!win_ && !mac_) return batteryNow();
  return battery_.kind() != Json::Null && clock_.now() - batteryAt_ < 5 * 60000 ? battery_ : battery(NAN, false);
}

// ---- how it is ----

struct DevLocal::Look {
  Json s;
  std::function<void(Json)> done;
  int step = 0;
  std::string first; // Windows' first answer
  bool ok = false;
};
void DevLocal::state(std::function<void(Json)> done) {
  const auto l = std::make_shared<Look>();
  l->s = Json{{"ringing", bool(ringer_)}}, l->done = std::move(done);
  next(l);
}
// One question after another. What isn't answered is left out.
void DevLocal::next(const std::shared_ptr<Look> &l) {
  const auto end = [&] {
    if (l->s.has("battery")) battery_ = Json{{"battery", l->s["battery"]}, {"charging", l->s["charging"].yes()}}, batteryAt_ = clock_.now();
    l->done(l->s);
  };
  const auto then = [this, l](std::function<void(bool, const std::string &)> fn) { return [this, l, fn = std::move(fn)](bool ok, const std::string &out) { fn(ok, out), next(l); }; };
  const int step = l->step++;
  if (win_) {
    if (step == 0) return ps(std::string(kWinBt) + "\n$o = @{}; if ($bt) { $o.bt = [string]$bt.State }; $v = (Get-ItemProperty -Path '" + kDndKey +
      "' -Name NOC_GLOBAL_SETTING_TOASTS_ENABLED -ErrorAction SilentlyContinue).NOC_GLOBAL_SETTING_TOASTS_ENABLED; $o.dnd = ($v -eq 0)\n"
      "$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($b) { $o.batt = [int]$b.EstimatedChargeRemaining; $o.plug = [int]$b.BatteryStatus }\n"
      "$o | ConvertTo-Json -Compress", then([l](bool ok, const std::string &out) { l->ok = ok, l->first = out; }), 15000);
    if (step > 1) return end();
    return ps(std::string(kWinVol) + "\n[TdVol]::Get()", then([this, l](bool ok, const std::string &out) {
      Json j = battery(NAN, false);
      if (l->ok && !l->first.empty() && (!Json::parse(l->first, j) || j.kind() == Json::Null)) return; // it said something else
      if (js::truthy(j["bt"])) l->s.set("bluetooth", j["bt"].is("On"));
      else caps_.set("bluetooth", false);
      l->s.set("dnd", js::truthy(j["dnd"]));
      if (std::string v = out; ok && !v.empty()) {
        if (const size_t c = v.find(','); c != v.npos) v[c] = '.';
        l->s.set("volume", clamp(js::real(v)));
      }
      if (j["batt"].kind() == Json::Number) add(l->s, battery(j["batt"].num(), j["plug"].kind() == Json::Number && plugged(j["plug"].num())));
      else if (battery_.kind() == Json::Null) noBattery_ = true;
    }), 15000);
  }
  if (mac_) {
    if (step == 0) return run({"osascript", "-e", "output volume of (get volume settings)"}, then([l](bool ok, const std::string &out) { if (ok) l->s.set("volume", clamp(number(out) / 100)); }));
    if (step == 1) return caps_["bluetooth"].yes() ? run({blueutil(), "-p"}, then([l](bool ok, const std::string &out) { if (ok) l->s.set("bluetooth", out == "1"); })) : next(l);
    if (step == 2) return macBattery_ ? run({"pmset", "-g", "batt"}, then([this, l](bool, const std::string &out) { add(l->s, macBattery(out, macBattery_)); })) : next(l); // a Mac without one is asked once
    return end();
  }
  if (step == 0) return caps_["volume"].yes() ? run(s_.which("wpctl") ? Args{"wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"} : Args{"pactl", "get-sink-volume", "@DEFAULT_SINK@"}, then([l](bool, const std::string &out) {
    if (const auto v = linuxVolume(out)) l->s.set("volume", *v);
  })) : next(l);
  if (step == 1) return caps_["bluetooth"].yes() ? run({"bluetoothctl", "show"}, then([this, l](bool ok, const std::string &out) {
    if (ok && powered(out, false)) l->s.set("bluetooth", powered(out, true));
    else caps_.set("bluetooth", false); // no controller
  })) : next(l);
  if (step == 2) return caps_["dnd"].yes() ? run({"gsettings", "get", "org.gnome.desktop.notifications", "show-banners"}, then([l](bool ok, const std::string &out) { if (ok) l->s.set("dnd", out == "false"); })) : next(l);
  add(l->s, linuxBattery());
  end();
}

// ---- what it does ----

void DevLocal::act(const Json &c, std::function<void()> done) {
  const std::string what = c["do"].s();
  if (!caps_[what == "ringStop" ? "ring" : what].yes()) return done();
  const std::string sw = js::truthy(c["on"]) ? "on" : "off";
  const bool on = sw == "on";
  const auto script = [&](const std::string &s, int ms = 8000) { ps(s, [done](bool, const std::string &) { done(); }, ms); };
  if (what == "ring" || what == "ringStop") return ring(what == "ring"), done();
  if (what == "lock") {
    if (win_) return only({"rundll32.exe", "user32.dll,LockWorkStation"}, done);
    if (mac_) return only(there(kSession) ? Args{kSession, "-suspend"} : Args{"pmset", "displaysleepnow"}, done);
    return only({"loginctl", "lock-session"}, done);
  }
  if (what == "sleep") {
    ring(false);
    if (win_) return script("Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)");
    return only(mac_ ? Args{"pmset", "sleepnow"} : Args{"systemctl", "suspend"}, done);
  }
  if (what == "bluetooth") {
    if (win_) return script(std::string(kWinBt) + "; if ($bt) { Await ($bt.SetStateAsync([Windows.Devices.Radios.RadioState]::" + (on ? "On" : "Off") + ")) ([Windows.Devices.Radios.RadioAccessStatus]) | Out-Null }", 15000);
    return only(mac_ ? Args{blueutil(), "-p", on ? "1" : "0"} : Args{"bluetoothctl", "power", sw}, done);
  }
  if (what == "dnd") {
    if (win_) return script("New-Item -Path '" + std::string(kDndKey) + "' -Force | Out-Null; Set-ItemProperty -Path '" + kDndKey + "' -Name NOC_GLOBAL_SETTING_TOASTS_ENABLED -Type DWord -Value " + (on ? "0" : "1"));
    return only({"gsettings", "set", "org.gnome.desktop.notifications", "show-banners", on ? "false" : "true"}, done);
  }
  if (what != "volume") return done();
  const double l = clamp(js::number(c["level"].kind() == Json::Array ? Json(js::str(c["level"])) : c["level"]));
  const std::string percent = Json::number(rounded(l * 100));
  if (win_) return script(std::string(kWinVol) + "\n[TdVol]::Set(" + kvmpart::fixed(l, 3) + ")", 15000);
  if (mac_) return only({"osascript", "-e", "set volume output volume " + percent}, done);
  only(s_.which("wpctl") ? Args{"wpctl", "set-volume", "@DEFAULT_AUDIO_SINK@", kvmpart::fixed(l, 2)} : Args{"pactl", "set-sink-volume", "@DEFAULT_SINK@", percent + "%"}, done);
}

// Rings until stopped, or two minutes, at the volume the computer is at.
void DevLocal::ring(bool on) {
  if (ringer_) {
    const auto was = std::move(ringer_);
    ringer_ = nullptr;
    was();
    clock_.cancel(timer_), timer_ = 0;
  }
  pop(false);
  if (!on) return;
  Args c;
  if (win_) {
    const char *root = getenv("SystemRoot");
    std::string wav;
#ifdef _WIN32
    const std::string bar = "\\";
#else
    const std::string bar = "/"; // tests
#endif
    for (const char *f : {"Alarm01.wav", "Ring01.wav", "notify.wav"}) if (const std::string p = std::string(root && *root ? root : "C:\\Windows") + bar + "Media" + bar + f; wav.empty() && there(p)) wav = p;
    if (wav.empty()) return;
    c = {"powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "$p = New-Object Media.SoundPlayer '" + wav + "'; $p.PlayLooping(); Start-Sleep -Seconds 120"};
  } else if (mac_) c = {"/bin/sh", "-c", "while :; do afplay /System/Library/Sounds/Sosumi.aiff; done"};
  else {
    std::string sound, line = "canberra-gtk-play -i phone-incoming-call";
    for (const char *f : {"phone-incoming-call", "bell", "complete"}) if (const std::string p = std::string("/usr/share/sounds/freedesktop/stereo/") + f + ".oga"; sound.empty() && there(p)) sound = p;
    const std::string player = s_.which("pw-play") ? "pw-play" : s_.which("paplay") ? "paplay" : "";
    if (!sound.empty() && !player.empty()) line = player + " '" + sound + "'";
    c = {"/bin/sh", "-c", "while :; do " + line + "; sleep 0.3; done"};
  }
  const int64_t which = ++rings_;
  ringer_ = s_.ring(c, [this, which, alive = std::weak_ptr<bool>(alive_)] { // it ended by itself
    if (const auto a = alive.lock(); !a || !*a || !ringer_ || which != rings_) return;
    ringer_ = nullptr;
    clock_.cancel(timer_), timer_ = 0;
    pop(false);
    if (onStop) onStop();
  });
  pop(true);
  timer_ = clock_.after(120000, [this] { timer_ = 0, stopRinging(); }); // the one that rang is told
}
void DevLocal::stopRinging() {
  ring(false);
  if (onStop) onStop();
}
// While it rings: so it can be stopped here too, not only from the device that rang.
void DevLocal::pop(bool on) {
  if (!s_.note || (!on && !noted_)) return;
  noted_ = on;
  s_.note(on ? Json{{"title", "Ringing"}, {"body", (ringFrom.empty() ? "Another device" : ringFrom) + " is ringing this computer. Click to stop."}, {"actions", Json::List{"Stop"}}} : Json());
}

Json DevLocal::powerCan() const {
  const bool can = win_ || mac_ || s_.which("systemctl");
  return Json{{"restart", can}, {"shutdown", can}, {"unlock", false}}; // unlocking is Full KVM's own
}
void DevLocal::power(const std::string &act) {
  ring(false);
  const bool again = act == "restart";
  if (!again && act != "shutdown") return;
  const auto over = [] {};
  if (win_) return only({"shutdown.exe", again ? "/r" : "/s", "/t", "5", "/d", "p:0:0", "/c", again ? "TwinDesk: restart asked from a mesh manager" : "TwinDesk: shut down asked from a mesh manager"}, over);
  if (mac_) return only({"osascript", "-e", std::string("tell application \"System Events\" to ") + (again ? "restart" : "shut down")}, over);
  only({"systemctl", again ? "reboot" : "poweroff"}, over);
}

// ---- this computer ----

namespace {
struct Programs { // those that run: each deleted after its answer, all when the last copy of here()'s functions goes
  Loop &loop;
  int64_t next = 0;
  std::map<int64_t, std::unique_ptr<Program>> open;
};
Json trimmed(const std::string &s) { return js::trim(js::utf8(s)); }
#ifdef _WIN32
std::string shell(const std::string &tool) { // where Windows keeps it, not whatever is first in PATH
  const char *w = getenv("SystemRoot");
  return tool == "powershell.exe" ? std::string(w ? w : "C:\\Windows") + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" : tool;
}
#else
// A group of its own, so that the player goes with its shell.
pid_t group(const std::vector<std::string> &command) {
  posix_spawn_file_actions_t to;
  posix_spawnattr_t how;
  posix_spawn_file_actions_init(&to), posix_spawnattr_init(&how);
  for (int fd = 0; fd < 3; fd++) posix_spawn_file_actions_addopen(&to, fd, "/dev/null", fd ? O_WRONLY : O_RDONLY, 0);
  sigset_t pipe, none;
  sigemptyset(&pipe), sigemptyset(&none), sigaddset(&pipe, SIGPIPE);
  posix_spawnattr_setsigdefault(&how, &pipe), posix_spawnattr_setsigmask(&how, &none), posix_spawnattr_setpgroup(&how, 0);
  posix_spawnattr_setflags(&how, short(POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETPGROUP));
  std::vector<char *> argv;
  for (const auto &a : command) argv.push_back(const_cast<char *>(a.c_str()));
  argv.push_back(nullptr);
  pid_t pid = -1;
  const int e = posix_spawnp(&pid, argv[0], &to, &how, argv.data(), environ);
  posix_spawn_file_actions_destroy(&to), posix_spawnattr_destroy(&how);
  return e ? -1 : pid;
}
#endif
} // namespace

DevLocal::System DevLocal::here(Loop &loop) {
  System s;
#ifdef _WIN32
  s.platform = "win32";
#elif defined(__APPLE__)
  s.platform = "darwin";
#else
  s.platform = "linux";
#endif
  s.which = host::which;
  const auto all = std::make_shared<Programs>(Programs{loop, 0, {}});
  s.run = [all](std::vector<std::string> command, int ms, Ran done) {
#ifdef _WIN32
    command[0] = shell(command[0]);
#endif
    const int64_t id = ++all->next;
    Program::Options o;
    o.ms = ms, o.most = 1024 * 1024; // execFile's
    all->open[id] = std::make_unique<Program>(all->loop, command, std::move(o), [all = all.get(), id, done = std::move(done)](const Program::Result &r) {
      const auto over = std::move(all->open[id]);
      all->open.erase(id);
      done(!r.code, trimmed(r.out).s());
    });
  };
#ifdef _WIN32
  s.ring = [all](std::vector<std::string> command, std::function<void()> gone) -> std::function<void()> {
    command[0] = shell(command[0]);
    const int64_t id = ++all->next;
    all->open[id] = std::make_unique<Program>(all->loop, command, Program::Options{}, [all = all.get(), id, gone = std::move(gone)](const Program::Result &) {
      const auto over = std::move(all->open[id]);
      all->open.erase(id);
      gone();
    });
    return [all, id] { if (const auto p = all->open.find(id); p != all->open.end()) p->second->end(); };
  };
#else
  s.ring = [&loop, all](const std::vector<std::string> &command, std::function<void()> gone) -> std::function<void()> {
    const pid_t pid = group(command);
    if (pid < 0) return loop.post(std::move(gone)), [] {};
    struct Ring { std::mutex lock; bool over = false, told = false; };
    const auto r = std::make_shared<Ring>();
    std::thread([&loop, r, pid, gone = std::move(gone)]() mutable {
      siginfo_t i{};
      while (::waitid(P_PID, id_t(pid), &i, WEXITED | WNOWAIT) < 0 && errno == EINTR) {}
      const std::lock_guard<std::mutex> g(r->lock); // its number is nobody else's until it's waited for
      ::waitpid(pid, nullptr, 0);
      r->over = true;
      if (!r->told) loop.post(std::move(gone)); // told to stop: the loop may be gone by now
    }).detach();
    return [r, pid] {
      const std::lock_guard<std::mutex> g(r->lock);
      r->told = true;
      if (!r->over) ::kill(-pid, SIGTERM);
    };
  };
#endif
  return s;
}

} // namespace td
