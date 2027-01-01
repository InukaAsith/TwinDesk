// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Local API: for the person's own scripts on this computer, off unless switched on. shared/localapi.js, with what it asks
// of the pairs, the sound (shared/mesh-control-api.js) and the map (shared/layout-api.js); docs/local-api.md has the calls.
// Only this computer: 127.0.0.1, a port of its own, a key with every request that is new at each start, and nothing a browser sends.
// Off: no socket, no file. engine/test/localapi.js holds it against today's.
#pragma once
#include "http.h"
#include "layoutsync.h"

namespace td {

// A call's answer: ok: the value; else why not. Once, now or later, on the loop.
using Reply = std::function<void(bool ok, Json value)>;

// GET/POST /v1/pair and /v1/audio, GET /v1/kvm. One-to-one the other device is "peer" (kPeer) and its switches are this
// computer's settings; in Multi-device they're each pair's.
class ControlApi {
public:
  struct Hooks {
    std::function<Ids()> known; // the devices, without this one
    std::function<std::string()> selected; // "": none
    std::vector<std::pair<std::string, Ids>> features; // which there are, each with its ways: "out", "in"
    std::function<bool(const std::string &id, const std::string &feature, const std::string &dir)> get;
    std::function<void(const std::string &id, const std::string &feature, const std::string &dir, bool on)> set;
    std::function<Json()> audio; // settings.audio
    std::function<void(const Json &partial)> setAudio;
    std::function<void()> reapplyAudio; // Multi-device
    std::function<std::pair<std::string, std::string>()> kvm; // home, driving or driven; and with whom
  };
  static constexpr const char *kPeer = "peer";
  struct Done {
    Json body;
    std::string error; // 400
  };
  explicit ControlApi(Hooks h) : h_(std::move(h)) {}
  Json pairs() const;
  Json audio() const;
  Json kvm() const;
  Done setPair(const Json &body);
  Done setAudio(const Json &body);

private:
  const Ids *ways(const std::string &feature) const; // of one the API knows
  Json pair(const std::string &id) const;
  const Hooks h_;
};

// GET/POST /v1/layout. cursor: a pair's switch, null where there's nothing to ask.
struct LayoutApi {
  LayoutSync *sync; // only looked at in `there`
  std::function<bool(const std::string &id)> cursor; // out and in
  std::function<void(const std::string &id, bool on)> setCursor;
  std::function<Ids()> known;
  std::function<void(const std::function<void()> &)> there = [](const std::function<void()> &fn) { fn(); }; // where the map lives, waited for
  Json get() const;
  ControlApi::Done set(const Json &body) const;
};

class LocalApi {
public:
  struct Hooks {
    std::string file; // local-api.json in the settings folder
    std::function<void(const Reply &)> status;
    std::function<void(const std::vector<std::string> &paths, const Reply &)> send; // "sent", "queued", or null: not sent
    std::function<void(const std::string &text)> clipboard;
    ControlApi *control = nullptr;
    LayoutApi *layout = nullptr; // Multi-device
    // Multi-device with Debug, each may be missing. what: "devices", "ask", "update", "job"; the request's own body
    std::function<void(const std::string &what, const Json &body, const Reply &)> debug;
    std::function<Json(const std::string &what, const Json &body)> taskAlerts; // "start", "finish", "cancel" → {code, body}
    std::function<void(const std::string &)> log = [](const std::string &) {};
  };
  LocalApi(Loop &loop, Hooks h) : loop_(loop), h_(std::move(h)) {}
  ~LocalApi() { stop(); }
  LocalApi(const LocalApi &) = delete;
  LocalApi &operator=(const LocalApi &) = delete;

  bool start(); // false: no port
  void stop();
  bool on() const { return bool(server_); }
  int port() const { return server_ ? server_->port() : 0; }

private:
  using Asked = HttpServer::AskedPtr;
  bool take(const Asked &a);
  void post(const Asked &a, const std::string &route, const std::string &text);
  Reply reply(const Asked &a) const;
  static void say(const Asked &a, int status, const Json &body);

  Loop &loop_;
  const Hooks h_;
  std::string token_;
  std::unique_ptr<HttpServer> server_;
};

} // namespace td
