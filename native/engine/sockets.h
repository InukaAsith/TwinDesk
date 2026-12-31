// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Plain connections to and from anywhere, for what carries other programs' (the phone's apps through this computer, this computer's through
// the phone): each half can end on its own, as Node's net has it. Behind classes, so tests can play the network. http.h's Wire is for ours.
#pragma once
#include "loop.h"
#include <functional>
#include <memory>
#include <string>
#include <string_view>

namespace td {

class TcpSock {
public:
  virtual ~TcpSock() = default;
  virtual void write(std::string b) = 0; // before it's open too
  virtual size_t waiting() const = 0; // written, not with the system yet
  virtual void end() = 0; // our half, once everything written is out
  virtual void pause(bool on) = 0;
  virtual void destroy() = 0; // now; says nothing more
  // Never from inside a call to it. onEnd: theirs has ended; ours does then too, as Node does. onClose is the last one, however it went.
  std::function<void()> onOpen, onDrain, onEnd;
  std::function<void(std::string_view)> onData;
  std::function<void(const std::string &error)> onClose;
};

class Datagrams {
public:
  virtual ~Datagrams() = default; // closed
  virtual void send(const std::string &ip, int port, std::string b) = 0;
  std::function<void(std::string_view)> onData; // from anyone
};

class Sockets {
public:
  struct Listener {
    int port = 0;
    virtual ~Listener() = default; // no new ones; those that are open stay
  };
  virtual ~Sockets() = default;
  virtual std::shared_ptr<TcpSock> tcp(const std::string &ip, int port) = 0; // IPv4
  virtual std::shared_ptr<TcpSock> local(const std::string &path) = 0; // a Unix socket; Windows: none, it closes
  virtual std::shared_ptr<Datagrams> udp() = 0; // null: the system has none left
  virtual std::unique_ptr<Listener> listen(int port, std::function<void(std::shared_ptr<TcpSock>)> fn, std::string &error) = 0; // on 127.0.0.1
};

class LoopSockets final : public Sockets { // the real ones; everything on the loop's thread
public:
  explicit LoopSockets(Loop &loop) : loop_(loop) {}
  std::shared_ptr<TcpSock> tcp(const std::string &ip, int port) override;
  std::shared_ptr<TcpSock> local(const std::string &path) override;
  std::shared_ptr<Datagrams> udp() override;
  std::unique_ptr<Listener> listen(int port, std::function<void(std::shared_ptr<TcpSock>)> fn, std::string &error) override;

private:
  Loop &loop_;
};

} // namespace td
