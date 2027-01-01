// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM (docs/full-kvm.md): the app's end of the service's pipe, shared/fullkvm/svc-link.js. The service runs the helper with the rights the lock
// screen, UAC and the login screen need; this speaks the helper's JSON lines to it. Only the mouse-and-keyboard commands go through. It keeps trying
// to connect while there is a service.
//
// Windows: another account can make a pipe of that name while the service's isn't there, so the service proves it is the service before anything
// goes or is believed: it answers our hello's nonce with its HMAC, by a key only SYSTEM and the pipe's person may read.
#pragma once
#include "json.h"
#include "loop.h"

namespace td {

class SvcLink {
public:
  using Reply = std::function<void(const std::string &error, const Json &m)>;
  struct Wire { // one connection; deleted: closed, and nothing more is heard of it
    virtual ~Wire() = default;
    virtual void write(const std::string &bytes) = 0;
  };
  struct Hooks {
    std::function<bool()> exists; // the socket is there
    std::function<std::unique_ptr<Wire>(std::function<void()> connected, std::function<void(const std::string &)> data, std::function<void(const std::string &error)> closed)> open; // none of them inside the call
    std::function<std::string()> key; // the service's, as its file has it (hex); missing: nothing to prove
    std::function<std::string(size_t)> random;
    std::function<void(const std::string &)> log;
  };
  static Hooks real(Loop &loop, const std::string &where, std::function<void(const std::string &)> log); // the socket's file, or \\.\pipe\…
  static std::string where(); // TWINDESK_KVM_SOCK, or the service's

  SvcLink(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~SvcLink();
  SvcLink(const SvcLink &) = delete;
  SvcLink &operator=(const SvcLink &) = delete;

  void start();
  void stop();
  bool connected() const { return ready_; } // and its helper said ready
  bool send(const std::string &cmd, Json args = Json());
  void request(const std::string &cmd, Json args, Reply done, int ms = 3000); // done: never inside the call
  const std::string &backend() const { return backend_; }
  const std::string &version() const { return version_; } // the service's
  const std::string &error() const { return error_; }

  static bool allowed(const std::string &cmd); // KVM
  std::function<void()> onReady, onExit, onVersion; // onVersion: the service said its own; may be missing
  std::function<void(const std::string &name, const Json &m)> onEvent;

private:
  struct Pending {
    Reply done;
    int timer;
  };
  void connect();
  void later();
  void hello();
  void shut();
  void took(const std::string &d);
  void said(const Json &m);
  bool write(Json m);
  Clock &clock_;
  const Hooks h_;
  std::unique_ptr<Wire> wire_;
  bool stopped_ = true, ready_ = false, proven_ = false, early_ = false;
  std::string backend_, version_, error_, got_, proof_;
  Json first_; // the agent's "ready" that came before the proof
  std::map<int, Pending> pending_;
  int next_ = 1, timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

#ifdef _WIN32
std::unique_ptr<SvcLink::Wire> svcPipe(Loop &loop, const std::string &where, std::function<void()> connected, std::function<void(const std::string &)> data, std::function<void(const std::string &)> closed);
#endif

} // namespace td
