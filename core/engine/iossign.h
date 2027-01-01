// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Signing TwinDesk for iPhone and iPad with the person's own Apple ID, and installing it (opt in): shared/iossign.js, which has the
// whole story. The work is the signing helper's (ios-signer/); this runs it and carries its conversation to whoever answers: the iPhone
// (sealed boxes, passed along unseen), this window (the Apple ID typed goes to the helper's stdin and nowhere else), or a copy of the
// session kept here, sealed by the system. IosSignHost is shared/iossign-host.js: the settings file, the vault, the dialogs.
// Asking the system for the vault, copying an app's file and removing the kept ones never happen on the main thread.
#pragma once
#include "disk.h"
#include "fetch.h"
#include "json.h"
#include "loop.h"
#include "safe.h"
#include <filesystem>
#include <optional>
#include <set>

namespace td {

class IosSign {
public:
  struct Proc { // the helper; deleted: ended at once
    virtual ~Proc() = default;
    virtual void say(const Json &m) = 0;
  };
  using Said = std::function<void(const Json &)>;
  struct Hooks {
    std::function<Json()> current; // the session: {os, id, name}, or null
    std::function<void(const Json &)> send; // to it
    std::function<Json()> nearby = [] { return Json(Json::List{}); }; // [{id, name, os}]: linked over Bluetooth
    std::function<void(const std::string &id)> invite; // may be missing
    std::function<std::vector<std::string>()> usbSerials = [] { return std::vector<std::string>(); };
    std::function<const Json &()> cfg;
    std::function<void(Json patch)> setCfg; // a null one goes
    // The vault: none of these are called inside, unless it's known already; possible missing: there is none.
    std::function<void(std::function<void(bool)>)> possible;
    std::function<bool()> exists;
    std::function<void(std::function<void(const std::string &)>)> load;
    std::function<void(const std::string &)> save;
    // gone: once, after its last line, never inside the call; the Proc may be deleted in it. Null: it didn't start.
    std::function<std::unique_ptr<Proc>(size_t line, Said said, std::function<void()> gone)> spawn; // missing: this build has no helper
    std::function<void(std::function<void(const std::string &tag)>)> release; // the latest one's; "": no answer
    std::function<void(std::function<std::function<void()>()>)> disk; // Disk::run
    std::function<void()> changed; // view()
    std::function<void(const Json &)> expired = [](const Json &) {}; // {udid, name, seen}
    std::function<void()> handed = [] {};
    std::function<void(const std::string &)> log;
  };
  // seed: a state made outside the app (ios-signer/try.sh). cacheDir: where the IPAs installed from here are kept.
  IosSign(Clock &clock, Hooks h, Json seed, std::string cacheDir);
  ~IosSign();
  IosSign(const IosSign &) = delete;
  IosSign &operator=(const IosSign &) = delete;

  Json view();
  void welcome();
  void closed();
  bool message(const Json &m); // sign.*; false: not one of these
  void act(const Json &o);
  void set(const Json &o, bool fromPhone = false);
  void answer(const Json &a);
  void setIpa(const std::string &file);
  void stop();
  void close();
  Json need() const { return run_ ? run_->need : Json(); } // what the run asks
  int needNo() const { return needNo_; } // another number: another question

  static Json cleanState(const Json &o); // null: not one
  static Json cleanApps(const Json &saved);
  static std::optional<std::string> serverUrl(const std::string &v);
  static std::string plain(const std::string &v);

private:
  struct Run {
    std::string from, udid, step = "start", note, ipa;
    double percent = 0;
    Json need, seen = Json::List{}, items, finished, failed; // items: null, or a list
    std::unique_ptr<Proc> proc;
  };
  struct Ask;
  using Then = std::function<void()>;

  bool ios() const { return h_.current()["os"].is("ios"); }
  std::string phoneId() const { return h_.current()["id"].s(); }
  bool on() const { return h_.cfg()["on"].yes(); }
  bool signedIn() const { return ios() && phone_["signedIn"].yes(); }
  Json now(const Json &o) const;
  void boot();
  void release(bool force = false);
  Json update(const std::string &udid) const;
  bool vaultOk();
  bool keep();
  void whenVault(Then fn); // once it's known whether there is one
  void readKept(const std::string &text);
  void flush(); // waits_
  bool haveKept(Then again); // false: it's being read; again: then
  Json factsOf(const std::string &udid);
  void putKept(const std::string &udid, const Json &state);
  void saveFacts();
  void saveKept();
  Json nearList() const;
  void invite();
  void want(const Json &o);
  std::string udid();
  std::string byPhone() const;
  bool sees(const std::string &udid) const;
  void saveApps();
  void remember(const std::string &udid);
  std::string cached(const std::string &bundle) const;
  void cache(const Run &r, const Json &done);
  Json listed(const std::string &udid) const; // its apps, with whether their IPA is kept
  void tellPhone();
  void changed();
  void lines(const Json &req, std::function<void(std::vector<Json>)> done);
  void listIds();
  std::string twindeskIpa(const std::string &udid) const;
  void refreshOnly(Json &req, const std::string &udid, const std::string &bundle = {}) const;
  void all(Json &req, const std::string &udid);
  void twinDesk(Json &req, const std::string &udid, bool fresh = false) const;
  void look(Then done = nullptr);
  void looked(std::vector<std::string> which, Then done);
  std::string anisette() const;
  void start(const std::string &from, const std::string &udid, Json req);
  void event(const Json &ev);
  void gotState(const std::string &udid, const Json &state);
  void handOver();
  void end(const Json &failed, const Json &done = Json());
  std::string ipa(const std::string &path, bool fromPhone = false, double size = 0) const;
  std::string ready(const std::function<void(const Json &)> &no);
  void phoneStart(const Json &m, int64_t until);
  void phoneGo(const Json &m);
  std::function<void(const Json &)> failHere(const char *from);
  void saidLast(Json l);
  void signIn(const Json &o);
  Json saved(const std::string &udid);
  void installSaved();
  void refreshKept(bool update = false);
  void refresh();
  void refreshAll(bool read = false);
  void revive(const Json &o); void revive(const Json &o, const std::string &u, Json req);
  Json expired(const std::string &udid) const;
  void sayExpired();
  void updateTwinDesk();
  void refreshApp(const std::string &bundle);
  void automatic();
  int64_t triedAt(const std::string &key) const;
  void every();

  Clock &clock_;
  const Hooks h_;
  const std::string cacheDir_;
  Json info_, devices_ = Json::List{}, apps_, phone_, last_, pending_, ids_, queued_, seed_;
  std::unique_ptr<Run> run_;
  std::set<std::shared_ptr<Ask>> asks_;
  std::map<std::string, int64_t> tried_; // "<udid> <bundle>": when an automatic refresh last started
  bool keptRead_ = false, reading_ = false, owed_ = false; // owed_: whether an app has run out is said once the vault has answered
  Json kept_; // udid → state
  std::vector<Then> waits_; // for the vault
  int possible_ = -1, needNo_ = 0; // possible_: -1 not known yet
  bool asked_ = false, noIpa_ = false, switched_ = false, stopped_ = false, booted_ = false, releasing_ = false, looking_ = false, idsBusy_ = false;
  std::string only_, ipa_, latest_;
  int64_t invitedAt_ = 0, latestAt_ = 0;
  int timer_ = 0;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class IosSignHost {
public:
  struct Hooks {
    std::function<Json()> current;
    std::function<void(const Json &)> send;
    std::function<Json()> nearby = [] { return Json(Json::List{}); };
    std::function<void(const std::string &id)> invite;
    std::function<std::vector<std::string>()> usbSerials = [] { return std::vector<std::string>(); };
    std::function<void()> changed;
    std::function<void(const std::string &)> log;
    std::function<std::string(const std::string &key, const Json &vars)> t;
    std::function<void(const std::string &title, const std::string &text)> notify; // a click on it opens the page, TwinDesk iPhone
    // A warning with Cancel, which Enter and Escape take, and this button.
    std::function<void(const std::string &message, const std::string &detail, const std::string &button, std::function<void(bool)>)> warn;
    std::function<void(std::function<void(const std::string &file)>)> pick; // an .ipa; "": none
  };
  // settings: the settings folder. signer: ios-signer beside the app. safe: made on a thread of the vault's own, and used there only.
  IosSignHost(Loop &loop, const std::filesystem::path &settings, const std::filesystem::path &signer, std::function<Safe()> safe, Hooks h);
  ~IosSignHost();
  IosSignHost(const IosSignHost &) = delete;
  IosSignHost &operator=(const IosSignHost &) = delete;

  void act(const Json &o); // from the window
  void pickIpa();
  IosSign &sign() { return *sign_; }

private:
  class Vault;
  Loop &loop_;
  const Hooks h_;
  Json cfg_;
  Disk disk_;
  std::unique_ptr<Vault> vault_;
  std::set<std::unique_ptr<Fetch>> fetches_;
  std::unique_ptr<IosSign> sign_;
  const std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
