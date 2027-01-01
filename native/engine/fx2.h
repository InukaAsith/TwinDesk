// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files v2, the app's side: shared/fx2.js. Runs the engine (fx2engine.h) and gives Files what it asks for. The
// JavaScript one is a process of its own; this one is a thread of its own, so nothing here waits for a file.
// On demand: it starts when something may need it (a session, another TwinDesk nearby, a hello going out, any job) and
// stops half a minute after nothing does, never during a session or a job (the welcome promised its port). A new start
// gets what the last one had. TWINDESK_FX2_ALWAYS=1: never stops. TWINDESK_NO_FX2=1: the app doesn't make one.
#pragma once
#include "files.h"
#include "fx2engine.h"

namespace td {

class Fx2 final : public Ranges {
public:
  static bool off() { return getenv("TWINDESK_NO_FX2") != nullptr; }
  // mesh: for many sessions (filesmesh.h): ids and tokens with a session's key, as fx2engine.h has them.
  explicit Fx2(Loop &loop, int idleMs = 30000, bool mesh = false) : loop_(loop), idleMs_(idleMs), mesh_(mesh) {}
  ~Fx2() override;

  void listen(const std::string &key, const std::string &cert); // our own server, as the host; without, a client only
  void need(const std::string &key, bool on); // something may need it, or no longer does
  void warm(); // now, for something about to come
  // false: it listens already. Else done(it listens), once it does or after ms.
  bool whenReady(int ms, std::function<void(bool)> done);
  bool running() const { return engine_ != nullptr; }
  const char *state() const { return closed_ ? "failed" : !engine_ ? "stopped" : port_ > 0 ? "running" : "starting"; } // for Engines in use
  int port() const { return port_; }
  void resetKey(const std::string &key); // mesh: reset(), for one session
  void close();
  std::function<void(int)> onPort;

  bool ready() override { return port_ > 0; }
  bool client() override { return !closed_; }
  int plainPort() override { return plainPort_; }
  void setPlain(bool on) override;
  void setTokens(const std::vector<std::string> &tokens, const std::vector<std::string> &plain) override;
  void reset() override;
  void cancel(const std::string &id) override;
  void serve(const std::string &id, const std::string &path, int64_t size, Bytes bytes, const Json &rs, Done done) override;
  void put(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) override;
  void pull(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) override;

private:
  struct Running { // the engine on its thread
    Loop loop;
    std::unique_ptr<fx2::Engine> engine;
    std::thread thread;
  };
  struct Job {
    Bytes bytes;
    Done done;
    int64_t moved = 0;
  };
  struct Waiter {
    int id, timer;
    std::function<void(bool)> done;
  };
  using Key = std::pair<std::string, bool>; // the file, and whether we send it
  void start();
  void stop();
  void idle();
  void post(std::function<void(fx2::Engine &)> fn);
  void job(const std::string &id, bool send, Bytes bytes, Done done);
  void settle(const Key &k, const FileError *e, const std::vector<std::string> &hashes);
  bool readyNow() const { return port_ > 0 && (!plainOn_ || plainPort_ > 0); }
  void settleWaiters(int only = 0);

  Loop &loop_;
  const int idleMs_;
  const bool mesh_;
  std::unique_ptr<Running> engine_;
  uint64_t run_ = 0; // what an engine that has stopped still says isn't listened to
  std::string key_, cert_;
  int port_ = 0, plainPort_ = 0, timer_ = 0, nextWaiter_ = 0;
  bool plainOn_ = false, closed_ = false;
  std::vector<std::string> tokens_, plainTokens_;
  std::map<Key, std::shared_ptr<Job>> jobs_;
  std::set<std::string> needs_;
  std::vector<Waiter> waiters_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
