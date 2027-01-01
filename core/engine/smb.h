// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › Network folders: one folder of this computer shared with the others over SMB (their file managers and the phones' open it),
// and each other device's connected here. {linux,mac,windows}/smb.js with shared/smb-mesh.js and mac/mesh/smbset.js.
//   Linux    Samba, set up once as root (pkexec); theirs through GVFS (gio mount)
//   Windows  scripts/smb-share.ps1, once as administrator; theirs as a drive (net use)
//   Mac      scripts/smb-share.sh, once as administrator; theirs by the helper (smbMount)
// Passwords travel over the paired sessions only and are sealed here (safe.h), off the main thread: the Keychain may ask the person.
#pragma once
#include "disk.h"
#include "json.h"
#include "program.h"

namespace td {

class Smb {
public:
  enum class Kind { Linux, Mac, Windows };
  using Done = std::function<void(const Program::Result &)>;
  struct Hooks {
    Kind kind = Kind::Linux;
    std::string home, data, scripts, tmp, user; // the person's folder; our settings'; windows/scripts or mac/scripts; the person's name
    std::string conf = "/etc/samba/twindesk.conf"; // where checkShare looks
    std::function<Json()> settings; // settings.files; Mac: settings.smb
    std::function<void(const Json &)> save; // … changed
    std::function<void()> change = [] {};
    std::function<std::optional<std::string>(const std::string &)> seal, open; // safe.h's, on a thread
    std::function<std::string(size_t)> random; // bytes
    std::function<void(const std::vector<std::string> &command, int ms, std::optional<std::string> input, Done)> run; // system(), but for tests
    std::function<void(const std::string &host, int port, std::function<void(bool)>)> reach; // Mac; the same
    std::function<void(const std::string &op, const Json &, int ms, std::function<void(const Json &, const std::string &why)>)> helper; // Mac: smbMount, smbUnmount
    std::function<std::string(const std::string &script)> refuse = [](const std::string &) { return std::string(); }; // TwinDesk Portable: why not
    std::function<void(const std::string &)> show = [](const std::string &) {}; // in the file manager; smb://… too
    std::function<void(bool on, std::function<void(bool)>)> wifi; // Wi-Fi Direct for a device on Bluetooth; none: it can't be
    // The devices.
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::vector<std::string>()> connected;
    std::function<std::string(const std::string &id)> name, address;
    std::function<bool(const std::string &id)> ble;
    std::function<std::string()> selected;
  };
  static void system(Loop &loop, Disk &disk, Hooks &h); // fills run and reach

  Smb(Loop &loop, Disk &disk, Hooks h); // disk: one of its own, asking the Keychain may take as long as the person
  ~Smb();
  Smb(const Smb &) = delete;
  Smb &operator=(const Smb &) = delete;

  void up(const std::string &id); // connected
  void moved(const std::string &id); // to another way
  void message(const std::string &from, const Json &m); // smb.*

  // Ours.
  void setShareOn(bool on);
  void chooseFolder(const std::string &path);
  void unshare();
  void checkShare(std::function<void()> then = {});
  std::string folder() const;
  std::optional<std::pair<std::string, std::string>> access() const { // ours: user and password, while it's shared
    return on() && creds_ && !creds_->password.empty() ? std::make_optional(std::make_pair(creds_->user, creds_->password)) : std::nullopt;
  }
  std::string password(); // Mac, for TwinDesk Web's page: what's known now

  // Theirs.
  void apply(); // the settings changed: connect the others' folders, or not, or not all
  void open(const std::string &id = ""); // "": the selected device's; over Wi-Fi Direct first when it's on Bluetooth
  bool holdsWifi() const { return waiting_ || (current() && !current()->path.empty()); }

  Json view() const; // state.files.smb; Mac: what goes into state.smb

private:
  struct Folder { // a device's
    std::string id;
    bool offered = false;
    std::string share, user, password, host;
    int port = 445;
    std::string path, uri; // where it is: a folder or a drive's letter; Linux: its address
    bool busy = false, shown = false;
    std::string error;
    Json peer; // what it says of ours
    bool there() const { return !path.empty() || !uri.empty(); }
  };
  using F = std::shared_ptr<Folder>;
  struct Creds { std::string user, password; };
  bool mac() const { return h_.kind == Kind::Mac; }
  bool windows() const { return h_.kind == Kind::Windows; }
  Json cfg() const { return h_.settings(); }
  void set(std::initializer_list<std::pair<const char *, Json>> l);
  bool on() const; // ours is
  bool wanted(const std::string &id) const; // connect the others' folders, and this one's
  bool allowed(const std::string &id) const;
  F find(const std::string &id) const;
  F current() const { return find(h_.selected()); }
  void known(std::function<void()> then); // ours, opened once
  void offer(const std::string &id);
  void offerAll();
  void toAll(const Json &m);
  void say(const std::string &text) { message_ = text, h_.change(); }
  void busy(const std::string &what) { busy_ = what, h_.change(); }
  void state(const F &f, const std::string &share, bool mounted, const std::string &error = "");
  void mount(const F &f, bool now = false, std::function<void()> then = {});
  void mountLinux(const F &f, std::function<void()> then);
  void mountWindows(const F &f, std::function<void()> then);
  void mountMac(const F &f, std::function<void()> then);
  void mounted(const F &f, const std::string &why, std::function<void()> then);
  void unmount(const F &f, const std::string &share, std::function<void()> then = {});
  void localPath(const std::string &uri, std::function<void(const std::string &)> then);
  void share(const std::string &folder);
  void shareLinux(const std::string &folder, const std::string &password, const std::string &sealed);
  void shareWindows(const std::string &folder, const std::string &password, const std::string &sealed);
  void shareMac(const std::string &folder);
  void shared(const std::string &folder, const std::string &password, const std::string &sealed);
  void unshared(const std::string &why, bool cancelled);
  void script(const std::string &name, const std::vector<std::pair<std::string, std::string>> &args, bool elevated, std::function<void(const std::string &out, const std::string &why)>); // Windows
  void asAdmin(const std::string &name, const std::vector<std::string> &args, const std::string &prompt, std::function<void(const std::string &why)>); // Mac
  void run(std::vector<std::string> command, int ms, Done done, std::optional<std::string> input = {});
  std::string at(const std::string &name) const, randomName() const;
  template <class T> std::function<void(T)> safe(std::function<void(T)> f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](T v) { if (alive.lock()) f(std::forward<T>(v)); };
  }

  Loop &loop_;
  Disk &disk_;
  const Hooks h_;
  std::vector<F> folders_; // in the order they came
  std::optional<Creds> creds_;
  bool known_ = false, opening_ = false, waiting_ = false;
  std::vector<std::function<void()>> waits_; // for creds_
  std::function<void()> next_;
  std::string busy_, message_, sharePath_; // setup | remove
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
