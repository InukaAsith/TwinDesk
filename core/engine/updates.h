// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Looking for a new version and putting it in (shared/updates.js): asks GitHub for the latest release, compares it with ours,
// picks the file for this computer. Where this copy can update itself (selfupdate.h) it downloads and installs that; elsewhere
// Update opens the download.
#pragma once
#include "json.h"
#include "loop.h"
#include <optional>

namespace td {
namespace version {

struct Version {
  std::vector<uint64_t> nums;
  std::string pre; // "beta.1"
};
std::optional<Version> parse(const std::string &v); // "v1.2.3", "1.2", "1.2.3-beta.1+7"
int compare(const std::string &a, const std::string &b); // > 0: a is newer. One of them isn't a version: 0

// The best of a release's files for this computer: { name, url, size, digest }, or null. platform: "mac", "win", "linux"; arch: "x64", "arm64",
// "ia32"; prefer: "portable", "deb"; full: the Full KVM build, which takes only its own files. assets: null or a list.
Json pick(const Json &assets, const std::string &platform, const std::string &arch, const std::string &prefer, bool full);

} // namespace version

class Updates {
public:
  class Self { // puts a new version in where this one is (selfupdate.h); a stand-in in tests
  public:
    virtual ~Self() = default;
    using Done = std::function<void(const std::string &error)>;
    virtual std::string kind() const = 0; // "": it can't
    virtual void check(std::function<void()> done) = 0; // kind() is sure after it
    virtual bool fits(const Json &download) const = 0;
    virtual void download(const Json &download, std::function<void(double)> progress, std::function<void(const std::string &file, const std::string &error)> done) = 0;
    virtual void install(const std::string &file, const std::string &version, Done done) = 0; // done without an error: it's under way
    virtual void markStarted() = 0;
  };
  struct Answer {
    int status = 0;
    std::string body, error; // error: no whole answer came
  };
  struct Hooks {
    std::function<Json &()> settings; // all of them; ours are under "updates"
    std::function<void()> save = [] {};
    std::function<void()> changed = [] {}; // view()
    std::function<void(const std::string &url, const std::vector<std::pair<std::string, std::string>> &headers, int ms, std::function<void(const Answer &)>)> ask; // GET; never inside the call
    std::function<void(const std::string &title, const std::string &body)> notify = [](const auto &, const auto &) {}; // a click on it: showModal()
    std::function<std::string(const std::string &key, const Json &vars)> t; // in the language in use
    std::function<void(const std::string &url)> openUrl;
    std::function<void()> showModal = [] {};
    std::function<bool()> busy = [] { return false; }; // a session is on
    std::function<double()> idle = [] { return 0.0; }; // seconds nobody has used this computer; 0 when that isn't known
  };
  struct Options {
    std::string current, platform, arch, prefer;
    bool full = false;
    bool store = false; // the Microsoft Store's copy: the Store updates it, nothing is done here
    int timeoutMs = 15000;
  };

  Updates(Clock &clock, Options o, Hooks h, std::unique_ptr<Self> self); // self: null: only opens the download
  ~Updates();
  Updates(const Updates &) = delete;
  Updates &operator=(const Updates &) = delete;

  void start(); // the automatic checks; again after the setting changed
  void check(bool manual);
  void skip(const std::string &version = {});
  void unskip();
  void open(); // Update: installed here, else the download or the release's page
  void install();
  void setInstall(bool on);
  void showModal() { h_.showModal(); }
  const Json &status() const { return status_; }
  Json view(); // what the pages get
  Self *self() const { return self_.get(); }

private:
  Json &cfg();
  bool installable() const;
  std::string url() const;
  void answered(const Answer &a, bool manual);
  void fetchFile(std::function<void(const std::string *error)> then); // null: it's there
  void autoInstall();
  void whenIdle();
  void tryNow();
  void every();
  void set(Json::Map fields);
  void cancel(int &timer);

  Clock &clock_;
  const Options o_;
  const Hooks h_;
  const std::unique_ptr<Self> self_;
  Json status_;
  std::string file_, fileFor_;
  int first_ = 0, timer_ = 0, idle_ = 0, declined_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
