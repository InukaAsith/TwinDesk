// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Phone apps page's own requests, through wireless debugging: shared/phoneapps.js. The apps of the phone's work profile and cloned
// apps, an app's details, and managing it (Force stop, Clear storage, Turn off and on, Uninstall, Remove and Restore).
// What changes an app runs only with "Manage this phone's apps" on for that phone, never for what the phone needs, and with `sure` for
// what loses something. Every id is checked here, not in the page.
#pragma once
#include "sysapps.h"
#include <optional>
#include <set>

namespace td {

namespace phonemanage {
struct Roles {
  std::optional<std::string> home, homes, keyboard, sms[2], dialer[2], webview; // none: that way of asking isn't on this Android
};
adb::Args argsFor(const std::string &a, const std::string &pkg, int user, bool keep = false);
Json parsePackage(const std::string &out, const std::string &pkg, int user = 0); // {version, system, state, stopped} or null
Json parseSize(const std::string &out, const std::string &pkg);                  // {app, data} or null
std::optional<std::set<std::string>> parseRoles(const Roles &r, int user = 0);   // none: it couldn't say, and then nothing is changed
} // namespace phonemanage

class PhoneManage {
public:
  using Done = std::function<void(const Json &)>;
  struct Phone {
    std::string serial; // "": no wireless debugging now
    std::string dev;
    int session = 0;
    bool profiles = false; // it says its profiles' apps when asked
  };
  struct Hooks { // run answers later
    std::function<std::optional<Phone>()> phone;
    std::function<void(adb::Args, int ms, Adb::Done)> run;
    std::function<Json(const std::string &key)> find; // an app among the phone's
    std::function<void(const Json &)> users;          // the phone's, known now
    std::function<void(std::function<void()>)> profiles; // ask for its profiles' apps; called when they're here, or after four seconds
    std::function<void(const std::string &key, const std::string &name)> pin; // none: this system has no pins
    std::function<Json()> manages;              // settings.phone.manageApps
    std::function<void(const Json &)> save;     // … as they are now
    std::function<double()> now;
  };
  explicit PhoneManage(Hooks h) : h_(std::move(h)) {}
  ~PhoneManage() = default;
  PhoneManage(const PhoneManage &) = delete;
  PhoneManage &operator=(const PhoneManage &) = delete;

  static bool key(const std::string &id); // phoneusers.js KEY: what an app's id may be
  void act(const Json &o, Done done); // {a, dev, id, …} -> {ok, error?, …}, once; not after this is gone

private:
  template <class T> struct Later { // asked once, for everyone who wants it
    std::optional<T> v;
    std::vector<std::function<void(const T &)>> waits;
    void then(std::function<void(const T &)> f) { v ? f(*v) : waits.push_back(std::move(f)); }
    void set(T x) {
      v = std::move(x);
      const auto l = std::move(waits);
      for (const auto &f : l) f(*v);
    }
  };
  using Kept = std::optional<std::set<std::string>>;
  using RolesPtr = std::shared_ptr<Later<Kept>>;
  struct Key;
  struct Walk;
  void run(const Phone &c, adb::Args args, Adb::Done done);
  bool managed(const std::string &dev) const;
  void users(const Phone &c, Done done);
  void walk(const std::shared_ptr<Walk> &w, size_t k);
  void list(const Phone &c, Done done);
  void info(const Phone &c, const std::string &pkg, int user, Done done);
  RolesPtr roles(const Phone &c, int user);
  void change(const Phone &c, const std::string &pkg, int user, const Json &o, Done done);
  void changed(const Phone &c, const std::string &a, const std::string &pkg, int user, bool keep, Done done);

  const Hooks h_;
  struct { // what was asked in this phone's session, not asked again
    std::string dev;
    int session = -1;
    Json users;
    std::shared_ptr<Later<std::string>> sizes;
    std::map<int, std::pair<double, RolesPtr>> roles;
  } kept_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
