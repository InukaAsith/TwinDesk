// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Android's adb, which stays a program of its own: {linux,windows,mac}/adb.js, shared/{adbtrack,adbmdns,adbqr}.js. Finding it, the
// phones it knows, wireless debugging's pairing and connecting, commands on a phone, forwards. Nothing here waits: each
// command is a program with a thread of its own (program.h). No phone linked, nothing runs.
#pragma once
#include "json.h"
#include "loop.h"
#include "program.h"
#include <memory>
#include <mutex>
#include <optional>
#include <set>

namespace td {

namespace adb {
enum Sys { Linux, Windows, Mac };
using Args = std::vector<std::string>;
struct Device {
  std::string serial, state;
  bool operator==(const Device &o) const { return serial == o.serial && state == o.state; }
};
std::vector<Device> devices(std::string_view text); // "serial\tstate\n…"

// A phone's wireless debugging: _adb-tls-connect, or _adb-tls-pairing while its pairing window is open.
struct Service {
  std::string name;
  bool pairing = false;
  std::string address;
  int port = 0;
  double ttl = -1; // -1: adb said it, not we
};
std::vector<Service> listed(const std::string &text, Sys sys); // adb mdns services

struct Places { // where one is looked for
  Sys sys = Linux;
  std::function<std::string(const char *)> env; // "": not set
  std::string home, app, resources; // app: today's __dirname; resources: the Mac's Resources, or ""
  std::function<bool(const std::string &)> there; // on Linux: and it may be run
  std::function<std::string(const std::string &)> version; // Windows: what `adb version` says. It waits
};
std::string find(const Places &p); // "": none
std::string server(const Places &p, const std::function<bool(const std::string &)> &exists); // scrcpy's
} // namespace adb

// The adb server's own list of devices, as it changes, so nobody has to ask again and again.
class AdbTrack {
public:
  explicit AdbTrack(Loop &loop, int port = 0); // 0: adb's
  ~AdbTrack() { stop(); }
  AdbTrack(const AdbTrack &) = delete;
  AdbTrack &operator=(const AdbTrack &) = delete;

  void ensure(); // connects, at most every 5 s
  void stop();
  const std::optional<std::vector<adb::Device>> &list() const { return list_; } // nothing: not connected
  std::function<void()> onChange;

private:
  void ready(bool r, bool w);
  void took();
  void gone();
  Loop &loop_;
  const int port_;
  int fd_ = -1;
  int64_t tried_ = 0;
  bool up_ = false, okay_ = false;
  std::string got_;
  std::optional<std::vector<adb::Device>> list_;
};

// Those services asked for over mDNS ourselves: adb's own often sees nothing where the system's does.
class AdbMdns {
public:
  explicit AdbMdns(Loop &loop) : loop_(loop) {}
  ~AdbMdns();
  AdbMdns(const AdbMdns &) = delete;
  AdbMdns &operator=(const AdbMdns &) = delete;

  void start(); // from now on keeps what phones announce
  void query(std::function<void(const std::vector<adb::Service> &)> done, int ms = 1200);
  void message(std::string_view packet, const std::string &from);
  std::vector<adb::Service> known(); // still true
  static std::string packet();
  static constexpr size_t kMost = 256; // services remembered

private:
  struct Seen {
    std::string key;
    adb::Service service;
    int64_t until;
  };
  int open(uint32_t ip, int port);
  void close(int fd);
  Loop &loop_;
  bool started_ = false;
  std::vector<uint32_t> ifaces_;
  std::set<int> socks_, timers_;
  std::vector<Seen> seen_; // in the order they came
};

class Adb {
public:
  using Result = Program::Result;
  using Done = std::function<void(const Result &)>;
  using Answer = std::function<void(bool ok, const std::string &text)>;
  struct Options {
    adb::Places where;
    std::function<bool(const std::string &)> exists; // a file is there
    std::function<void(const std::string &)> log;
    std::function<void()> found; // it's known now whether there is one
    int port = 0; // of adb's server; 0: the usual one
  };
  Adb(Loop &loop, Options o);
  ~Adb();
  Adb(const Adb &) = delete;
  Adb &operator=(const Adb &) = delete;

  void wake() { mdns_.start(); } // a phone is linked
  bool available();
  bool looking() const { return looking_; } // it isn't known yet whether there is one
  const std::string &bin() const { return bin_; }
  const std::string &server() const { return server_; }
  AdbTrack &track() { return track_; }
  bool exists(const std::string &p) const { return o_.exists(p); }
  std::weak_ptr<bool> alive() const { return alive_; }

  // Around every command, those of its own too: calls the last one itself, now or later (AdbUse).
  void watch(std::function<void(const adb::Args &, Done, std::function<void(Done)>)> fn) { watch_ = std::move(fn); }
  // Answers never come inside the call.
  void run(adb::Args args, Done done, int ms = 15000, std::optional<std::string> input = {});
  std::unique_ptr<Program> spawn(adb::Args args, Program::Options o, Done done); // one that goes on (scrcpy's server)
  void devices(std::function<void(std::vector<adb::Device>)> done);
  void mdns(std::function<void(std::vector<adb::Service>)> done);
  void pair(const std::string &address, int port, const std::string &code, Answer done);
  void connect(const std::string &address, int port, Answer done);
  void disconnect(const std::string &serial, Done done = {}) { run({"disconnect", serial}, std::move(done), 5000); }
  void shell(const std::string &serial, const std::string &command, Done done, int ms = 15000) { run({"-s", serial, "shell", command}, std::move(done), ms); }
  void push(const std::string &serial, const std::string &local, const std::string &remote, Done done) { run({"-s", serial, "push", local, remote}, std::move(done), 30000); }
  void forward(const std::string &serial, const std::string &name, std::function<void(const std::string &error, int port)> done); // to a socket of the phone's
  void unforward(const std::string &serial, int port, Done done = {}) { run({"-s", serial, "forward", "--remove", "tcp:" + std::to_string(port)}, std::move(done), 5000); }
  void killServer(); // at quit, when it's ours

private:
  void look();
  void go(adb::Args args, Done done, int ms, std::optional<std::string> input);
  void lan(adb::Args args, int ms, Done done);
  void bonjour(std::function<void(std::vector<adb::Service>)> done);
  void program(adb::Args command, Program::Options o, Done done);
  Loop &loop_;
  const Options o_;
  std::string bin_, server_;
  AdbTrack track_;
  AdbMdns mdns_;
  std::function<void(const adb::Args &, Done, std::function<void(Done)>)> watch_;
  bool looking_ = false, restarted_ = false;
  int64_t looked_ = 0;
  int next_ = 0;
  std::map<int, std::unique_ptr<Program>> running_;
  std::vector<std::function<void()>> waiting_; // for look()
  struct Way { // back from its thread, until we're gone
    std::mutex lock;
    Loop *loop;
  };
  std::shared_ptr<Way> way_ = std::make_shared<Way>();
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// Wireless debugging's Pair device with QR code: the phone that scanned it announces a pairing service by our name.
class AdbQr {
public:
  struct Hooks {
    std::function<void(std::function<void(std::vector<adb::Service>)>)> mdns;
    std::function<void(const std::string &address, int port, const std::string &code, Adb::Answer)> pair;
    std::function<void(const adb::Service &)> paired;
    std::function<void(const std::string &why)> end;
    std::function<std::string(size_t)> random; // bytes; null: the system's
  };
  AdbQr(Clock &clock, Hooks h);
  ~AdbQr();
  const std::string &text() const { return text_; } // for the QR
  void stop() { end("stopped"); }

private:
  void tick();
  void end(const std::string &why);
  Clock &clock_;
  const Hooks h_;
  std::string name_, pass_, text_;
  int64_t started_;
  int timer_ = 0;
  bool stopped_ = false, busy_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
