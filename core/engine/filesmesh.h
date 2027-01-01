// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files with several devices at once: shared/meshfx.js, shared/meshfx2.js. A Files (files.h) for each session, each
// with its own token; a request to our server goes to the session whose token it carries. The ranges (fx2.h) are one
// engine for all: each session has a key, which goes before every id of a file it gives the engine, so its events, its
// reset and its cancel are its own. No unencrypted transfers. The receivers are the same for every session.
// engine/test/filesmesh.js holds it against today's.
#pragma once
#include "fx2.h"

namespace td {

class FilesMesh {
public:
  class Session {
  public:
    ~Session();
    Files &files() { return *files_; }
    // It came up, went down, or another connection took its place: nothing of the last one is in flight.
    void changed(bool up);

  private:
    friend class FilesMesh;
    class View;
    Session(FilesMesh &all, std::string id, Files::Hooks hooks, std::function<std::string()> token);
    FilesMesh &all_;
    const std::string id_;
    const std::function<std::string()> token_;
    std::unique_ptr<View> view_; // before files_, which lets go of it
    std::unique_ptr<Files> files_;
  };

  // What the features use for one device, or for the one that's selected: none now is a device without fast files.
  class Way {
  public:
    bool usable() const { return cur() && cur()->usable(); }
    bool resumable() const { return cur() && cur()->resumable(); }
    int parallel() const { return cur() ? cur()->parallel() : 1; }
    int parallelFor(int64_t size) const { return cur() ? cur()->parallelFor(size) : 1; }
    void send(const std::string &id, const std::string &path, int64_t size, Files::Bytes bytes, Files::Done done, const Json &rs = {}) const;
    Json endFields(const std::string &id) const { return cur() ? cur()->endFields(id) : Json(std::initializer_list<std::pair<std::string, Json>>{}); }
    void cancel(const std::string &id) const; // whichever session has it
    void sentChunk() const { if (cur()) cur()->sentChunk(); }
    Json describe() const;

  private:
    friend class FilesMesh;
    Way(FilesMesh &all, std::function<std::string()> device) : all_(all), device_(std::move(device)) {}
    Files *cur() const;
    FilesMesh &all_;
    const std::function<std::string()> device_;
  };

  // ranges: made with mesh, or null (Fx2::off()). It outlives this, as the others do.
  FilesMesh(Loop &loop, Disk &disk, Net &net, Fx2 *ranges) : loop_(loop), disk_(disk), net_(net), ranges_(ranges) { route(); }
  ~FilesMesh();
  FilesMesh(const FilesMesh &) = delete;
  FilesMesh &operator=(const FilesMesh &) = delete;

  // A device's, made on first use and kept. hooks.session: as the guest while our link to it is up, else as its host (the
  // helpers below), else none. token: what we gave it as its host while it's connected to us, "" else.
  // hooks.active, hooks.fallback: active and onFallback here instead.
  Session &session(const std::string &device, Files::Hooks hooks, std::function<std::string()> token);
  Session *find(const std::string &device) const;
  void remove(const std::string &device) { sessions_.erase(device); }
  Way way(std::function<std::string()> device) { return Way(*this, std::move(device)); }

  void pressure(std::function<bool(const std::string &id, std::function<void()> go)> fn);
  void receiver(FileReceiver r);
  std::function<void()> active; // bytes, either way: a link made for files stays up
  std::function<void(const std::string &from, const std::string &to, const std::string &why)> onFallback;

  // MeshServer's hooks: request, secure, fx2Port, fx2Wait. Its identity goes to ranges->listen().
  bool request(const HttpServer::AskedPtr &a);
  void warm() { if (ranges_) ranges_->warm(); }
  int port() const { return ranges_ ? ranges_->port() : 0; }
  bool wait(int ms, std::function<void()> done) { return ranges_ && ranges_->whenReady(ms, [done = std::move(done)](bool) { done(); }); }
  // A guest's hello: whether it may say fx2: 1 (it always says fx: 1).
  bool hello() { return ranges_ && (warm(), ranges_->client()); }
  static std::string token(const Json &welcome); // the host's for this session, or ""
  static int fx2Port(const Json &welcome); // or 0
  // What Files needs of a session: as the guest, and as the host. No token: none (an older app).
  static std::optional<FilesSession> guest(const std::string &token, int fx2Port, const std::string &transport, const std::string &address, int port, const std::string &fp);
  static std::optional<FilesSession> host(const std::string &token, bool fx2, const std::string &transport, const std::string &address);

private:
  void route();
  Session::View *view(std::string &id) const; // whose file it is; leaves its own id
  void tokens();

  Loop &loop_;
  Disk &disk_;
  Net &net_;
  Fx2 *const ranges_;
  std::map<std::string, std::unique_ptr<Session>> sessions_;
  std::map<std::string, Session::View *> views_; // by key
  std::map<std::string, std::string> tokens_; // key -> the token we gave as its host
  std::vector<FileReceiver> receivers_;
  std::vector<std::function<bool(const std::string &, std::function<void()>)>> pressures_;
  uint64_t n_ = 0;
};

} // namespace td
