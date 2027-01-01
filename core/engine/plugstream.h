// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/plugin-stream.js: bytes a plugin gives its own pages as they are asked for (ctx.stream), so that a song on another computer plays,
// and jumps ahead, without being there whole. The system's web views play none from an address like td-stream://<plugin>/<what>, so what's behind
// it is a small server on this computer alone; each plugin's part has a name nobody else can guess, known to its own pages only.
#pragma once
#include "http.h"
#include "json.h"
#include <set>

namespace td {

class PluginStreams {
public:
  // PluginHost::stream: {what} → {n, size, type} or null; {n, at, len} → base64; {off: n}
  using Ask = std::function<void(const std::string &id, const Json &what, std::function<void(bool ok, const Json &)> r)>;
  PluginStreams(Loop &loop, Ask ask, std::function<void(const std::string &)> log) : loop_(loop), ask_(std::move(ask)), log_(std::move(log)) {}
  ~PluginStreams();
  PluginStreams(const PluginStreams &) = delete;
  PluginStreams &operator=(const PluginStreams &) = delete;

  std::string at(const std::string &id); // what td-stream://<id>/ stands for: http://127.0.0.1:…/…/; "": no server
  void stop(const std::string &id); // it's off: what still goes ends

  // 'bytes=a-b', 'bytes=a-', 'bytes=-n' → first and last; 0: all of it, -1: not there
  static int range(const std::string &header, int64_t size, int64_t &first, int64_t &last);

private:
  using A = HttpServer::AskedPtr;
  struct Live {
    A a;
    std::string id;
    int n = 0;
    int64_t at = 0, last = 0;
    bool asking = false;
  };
  using L = std::shared_ptr<Live>;
  void take(const A &a);
  void more(const L &l);
  void ends(const L &l);
  Loop &loop_;
  const Ask ask_;
  const std::function<void(const std::string &)> log_;
  std::map<std::string, std::string> names_; // the secret → whose
  std::set<L> live_;
  std::unique_ptr<HttpServer> server_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
