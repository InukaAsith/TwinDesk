// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mount page: an Android phone's storage as a drive here (shared/phonedrive.js, where it's written how). A WebDAV server on 127.0.0.1 in
// front of /sdcard, reached through adb, which the system mounts as a volume (mounter.h). Nothing runs until Mount is clicked.
//   PhoneDav:   the server, on a thread of its own with what it asks adb: a file never goes over the engine's
//   PhoneMount: the page: which way to the phone, mounted or not. On the main thread
#pragma once
#include "adb.h"
#include "http.h"
#include "mounter.h"
#include <map>

namespace td {

class PhoneDav {
public:
  struct Way { // to the phone, when a request comes
    std::string serial, bin; // serial: "" none
  };
  struct Hooks { // all on this server's thread
    std::function<void(std::function<void(const Way &)>)> way;
    std::function<void(adb::Args, int ms, Adb::Done)> adb;
    std::function<void(const std::string &serial, bool on)> use; // a program of ours goes on there (AdbUse)
    std::function<void(const std::string &)> log;
  };
  struct Keys { // who may: Basic auth on a Mac, else a secret in the path
    std::string user, password, secret;
  };
  PhoneDav(Loop &loop, adb::Sys sys, Keys keys, Hooks h);
  ~PhoneDav();
  PhoneDav(const PhoneDav &) = delete;
  PhoneDav &operator=(const PhoneDav &) = delete;

  std::string listen(); // "" or what's wrong
  int port() const { return server_ ? server_->port() : 0; }
  void close();
  void volume(const std::string &name) { volume_ = name; }
  void clear(); // what's kept of the phone goes

  static bool hidden(adb::Sys sys, const std::string &name); // the system asks for it everywhere, and it's never there
  static bool kept(adb::Sys sys, const std::string &name); // the system's own: in memory here, never on the phone
  static std::string type(const std::string &name);

private:
  using A = HttpServer::AskedPtr;
  struct Entry {
    std::string name;
    bool dir = false;
    double size = 0, mtime = 0; // ms
  };
  struct List {
    int64_t at = 0;
    std::vector<Entry> entries;
  };
  struct Side {
    std::shared_ptr<const std::string> data;
    double mtime = 0;
  };
  struct Quota {
    double avail = 0, used = 0;
    int64_t at = 0;
  };
  struct Live { // a file on its way, by adb
    A a;
    std::unique_ptr<Program> program;
    uint64_t left = 0, sent = 0;
  };
  using L = std::shared_ptr<Live>;
  using Then = std::function<void()>;
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void take(const A &a);
  void answer(const A &a, const std::string &p, const Way &way);
  void done(const A &a, int code, const std::string &lines = {}, const std::string &body = {});
  void multi(const A &a, const std::string &body);
  void sh(const std::string &serial, const std::string &cmd, int ms, Adb::Done done);
  void stat(const std::string &serial, const std::string &p, std::function<void(const std::optional<Entry> &)> then);
  void list(const std::string &serial, const std::string &dir, std::function<void(const std::vector<Entry> &)> then);
  void quota(const std::string &serial, std::function<void(const std::optional<Quota> &)> then);
  void get(const A &a, const std::string &p, const Way &way, const Entry &st);
  void put(const A &a, const std::string &p, const Way &way);
  void landed(const std::string &serial, const std::string &p, uint64_t sent, int more, Then then);
  void move(const A &a, const std::string &p, const std::string &serial);
  void changed(const std::string &p);
  void ends(const L &l);
  std::string prefix() const { return (keys_.secret.empty() ? "" : "/" + keys_.secret) + "/" + volume_; }
  std::string path(const std::string &url) const; // on the phone; "": outside our one volume
  std::string href(const std::string &p, bool dir) const;
  std::string entry(const std::string &p, const Entry &st, const std::optional<Quota> &q = {}, const std::string &href = {});

  Loop &loop_;
  const adb::Sys sys_;
  const Keys keys_;
  const Hooks h_;
  std::string volume_;
  std::map<std::string, Side> sides_; // by its path on the phone
  std::map<std::string, List> lists_;
  std::optional<Quota> quota_;
  std::set<L> live_;
  std::unique_ptr<HttpServer> server_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class PhoneMount {
public:
  class Server { // PhoneDav on its thread; tests have their own
  public:
    virtual ~Server() = default;
    virtual void listen(std::function<void(int port, const std::string &error)> done) = 0; // if it doesn't already
    virtual void close() = 0;
    virtual void volume(const std::string &name) = 0;
    virtual void clear() = 0;
  };
  struct Hooks {
    std::function<bool()> adbHere; // there is an adb
    std::function<bool()> linked; // a phone is connected to TwinDesk
    std::function<void(std::function<void(bool)>)> present; // one with USB debugging is on the cable (usbadb.h)
    std::function<void(adb::Args, int ms, Adb::Done)> adb;
    std::function<std::string()> bin; // adb's
    std::function<std::string()> wifi; // the phone's serial by wireless debugging, while that's ready; "": it isn't
    std::function<std::string()> name; // the connected phone's; "": none
    std::function<void(const std::string &serial, bool on)> use;
    std::function<void()> change;
    std::function<void(const std::string &)> log;
    std::unique_ptr<Server> server; // tests
    std::string user = "twindesk", password, secret; // made here when they're empty; secret: not on a Mac
  };
  PhoneMount(Clock &clock, Loop *loop, adb::Sys sys, std::unique_ptr<Mounter> mounter, Hooks h);
  ~PhoneMount() { shutdown(); }

  Json view() const; // {usb: {state, name}|null, name, via: 'usb'|'wifi'|'', mounted, busy, message}
  void mount();
  void unmount(const std::string &message = {}, std::function<void()> then = {});
  void stop(); // the page switched off: unmounts, and the server goes too
  void reveal();
  void shutdown(); // the app ends: before the server goes, as a volume left without it hangs the file manager for a while

private:
  struct Usb {
    std::string serial, state, name;
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  std::string via() const;
  std::string serial() const;
  std::string name() const;
  std::string url() const;
  void detect(std::function<void()> then);
  void poll();
  void watch(bool on);
  void set(const std::string &busy, const std::string &message);

  Clock &clock_;
  Hooks h_;
  const adb::Sys sys_;
  std::unique_ptr<Mounter> mounter_;
  std::unique_ptr<Server> server_;
  std::optional<Usb> usb_;
  int port_ = 0, timer_ = 0, gen_ = 0; // gen_: each time the server goes
  bool over_ = false;
  std::string volume_, at_, busy_, message_; // at_: where it's mounted
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
