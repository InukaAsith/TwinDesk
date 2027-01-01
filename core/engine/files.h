// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files: shared/fastfile.js. The bytes of an accepted file go over HTTPS on the session's port, as one stream,
// instead of file.chunk messages on the session. The guest connects: it PUTs what it sends, and GETs what the host
// sends when the host says file.pull. It pins the host's certificate; the host checks the token. Something wrong
// before a byte went: that file and the rest of the session's go as file.chunk.
// engine/test/files.js holds it against today's, each as the host and as the guest.
#pragma once
#include "disk.h"
#include "http.h"
#include "json.h"
#include <algorithm>
#include <deque>

namespace td {

struct FileError {
  std::string message;
  bool early = false; // nothing went: send it the old way
};

// Unencrypted file transfers as the host offered them.
struct PlainWay {
  int port = 0, fx2Port = 0; // port 0: it didn't
  std::string token;
};

// The session, as far as files go.
struct FilesSession {
  bool host = false; // we're the server
  std::string token, transport, address;
  bool fx2 = false; // both apps have the ranges
  std::string plainToken; // host
  int port = 0, fx2Port = 0; // guest: the host's
  std::string fp;
  PlainWay plain;
};

// Fast files v2 (fx2.h): big files in parallel ranges, going on where they stopped. This is what Files needs of it.
class Ranges {
public:
  using Bytes = std::function<void(int64_t)>;
  using Done = std::function<void(const FileError *, std::vector<std::string> hashes)>; // later, never inside the call
  struct To {
    std::string host;
    int port = 0;
    std::string fp, token;
    bool plain = false;
  };
  struct Target {
    std::string path; // "": nowhere
    Json rs;
  };
  virtual ~Ranges() = default;
  virtual bool ready() = 0; // its server listens
  virtual bool client() = 0;
  virtual int plainPort() = 0;
  virtual void setPlain(bool on) = 0;
  virtual void setTokens(const std::vector<std::string> &tokens, const std::vector<std::string> &plain) = 0;
  virtual void reset() = 0;
  virtual void cancel(const std::string &id) = 0;
  virtual void serve(const std::string &id, const std::string &path, int64_t size, Bytes bytes, const Json &rs, Done done) = 0;
  virtual void put(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) = 0;
  virtual void pull(const std::string &id, const std::string &path, int64_t size, const To &to, Bytes bytes, const Json &rs, Done done) = 0;

  // Files sets these: where a file that comes in goes, and how it went.
  std::function<void(const std::string &id, int64_t size, bool rs, std::function<void(Target)> reply)> want;
  std::function<void(const std::string &id, const std::vector<std::string> &hashes)> doneRecv;
  std::function<void(const std::string &id, bool early, const std::string &why)> failedRecv;
  std::function<void(const std::string &id, int64_t n)> bytesRecv;
};

// Who takes files that come in ranges. Any may be missing but target, adopt and fail.
struct FileReceiver {
  std::function<void(const std::string &id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply)> target; // nowhere: not its file
  std::function<void(const std::string &id)> untarget; // it goes the old way after all
  std::function<void(const std::string &id, const std::vector<int> &segments)> bad;
  std::function<void(const std::string &id, int64_t n)> progress;
  std::function<void(const std::string &id)> adopt; // every byte is there and checked: finish as file.end would
  std::function<void(const std::string &id, const std::string &why)> fail;
};

class Files {
public:
  using Bytes = std::function<void(int64_t)>;
  using Done = std::function<void(const FileError *, const std::string &sha256)>;
  struct Hooks {
    std::function<std::optional<FilesSession>()> session;
    std::function<void(const std::string &id, int64_t seq, std::string &&data)> chunk; // as a file.chunk from the other side
    std::function<void(const Json &)> deliver; // to the feature code, as if from the other side
    std::function<bool(const Json &)> send; // to the other side
    std::function<void()> awake, active; // bytes move: the computer stays awake; a link made for files stays up
    std::function<void(const std::string &from, const std::string &to, const std::string &why)> fallback;
    std::function<std::string(int)> randomHex;
  };

  // net: the thread the connections are on; our server's requests (request()) come over connections on it too.
  Files(Loop &loop, Disk &disk, Net &net, Hooks hooks, Ranges *ranges = nullptr);
  ~Files();
  Files(const Files &) = delete;
  Files &operator=(const Files &) = delete;

  // Sends an accepted file. done, later: its SHA-256 (send file.end then), or why not. rs: {have: [segment], …} for one
  // the receiver can go on with.
  void send(const std::string &id, const std::string &path, int64_t size, Bytes bytes, Done done, const Json &rs = {});
  void cancel(const std::string &id); // either way, on either side
  void reset(); // the session ended or another one started
  bool incoming(const Json &m); // every message before the feature code sees it; true: ours, or it waits
  bool request(const HttpServer::AskedPtr &a, bool plain = false); // our server's; false: not ours
  Json endFields(const std::string &id); // what file.end says more of a file that went in ranges

  bool usable();
  bool usable2() { return !broken2() && resumable(); }
  bool resumable();
  int parallel() { return usable() ? 4 : 1; }
  // Files of this size at once. As many as the link carries in about a second, so a slow one isn't flooded: more go no faster there, they
  // only hold everything else up. One big one has 4 connections of its own.
  int parallelFor(int64_t size) {
    if (!usable()) return 1;
    if (size > 8 * 1024 * 1024 && usable2()) return 1;
    return int(std::max<int64_t>(1, std::min<int64_t>(size < 1024 * 1024 ? 16 : 4, std::max<int64_t>(4 * 1024 * 1024, speed()) / std::max<int64_t>(size, 1))));
  }
  int64_t speed(); // what went out lately, bytes a second
  Json describe();
  void sentChunk();

  // A receiver that's behind: true, and go() once it isn't. The bytes stay in the socket meanwhile.
  void pressure(std::function<bool(const std::string &id, std::function<void()> go)> fn) { pressures_.push_back(std::move(fn)); }
  void receiver(FileReceiver r) { receivers_.push_back(std::make_shared<FileReceiver>(std::move(r))); }

  // Unencrypted file transfers.
  void setPlain(bool on);
  int plainPort() const { return plain_ ? plain_->port() : 0; }
  bool plainHello() const { return plainOn_; } // hello {fxPlain: 1}
  // The host's welcome field for a session (null: encrypted), and that session's plain token.
  Json plainOffer(bool fx, bool wanted, std::string &token);
  static PlainWay parsePlain(const Json &welcome);

private:
  void went(int64_t n);
  std::deque<std::pair<int64_t, int64_t>> went_; // when, bytes: the last 4 s
  struct Source;
  struct Out;
  struct In;
  struct Out2;
  struct In2;
  using OutPtr = std::shared_ptr<Out>;
  using InPtr = std::shared_ptr<In>;
  struct Way {
    bool plain;
    int port;
    std::string token;
  };
  Way to(const FilesSession &s) const;
  Ranges::To to2(const FilesSession &s) const;
  bool plainNow(const std::optional<FilesSession> &s) const;
  bool broken2();
  void later(Done done, FileError e);
  void note(const char *way, const char *dir);
  void fellBack(const char *from, const char *to, const std::string &why);
  void active();
  void syncTokens();

  void put(const FilesSession &s, const std::string &id, const std::string &path, int64_t size, Bytes bytes, Done done);
  void offer(const std::string &id, const std::string &path, int64_t size, Bytes bytes, Done done);
  void serve(const std::string &id, const HttpServer::AskedPtr &a);
  void pump(const std::string &id, const OutPtr &w);
  void finish(const std::string &id, const OutPtr &w, const FileError *e);
  void fail(const std::string &id, FileError e);

  void pull(const std::string &id);
  InPtr track(const std::string &id, std::shared_ptr<Exchange> stream);
  void receive(const std::string &id, const InPtr &r, std::function<void()> ok);
  void flush(const std::string &id, const InPtr &r);
  void drop(const std::string &id, bool destroy, bool end = true);

  void send2(const FilesSession &s, const std::string &id, const std::string &path, int64_t size, Bytes bytes, const Json &rs, Done done);
  void fail2(const std::string &id, FileError e);
  void pull2(const std::string &id, double size, bool rs);
  void target(const std::string &id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply, size_t from = 0);
  void got2(const std::string &id, const std::vector<std::string> &hashes);
  void progress2(const std::string &id, int64_t n);
  void recvFailed2(const std::string &id, bool early, const std::string &why);
  void settle2(const std::string &id, const std::shared_ptr<In2> &r);

  Loop &loop_;
  Disk &disk_;
  Net &net_;
  const Hooks on_;
  Ranges *const ranges_;
  HttpClient secure_, clear_;
  std::unique_ptr<HttpServer> plain_;
  std::map<std::string, OutPtr> outgoing_;
  std::map<std::string, InPtr> arriving_;
  std::map<std::string, std::shared_ptr<Out2>> out2_;
  std::map<std::string, std::shared_ptr<In2>> in2_;
  std::map<std::string, std::vector<std::string>> ends_;
  std::vector<std::shared_ptr<FileReceiver>> receivers_;
  std::vector<std::function<bool(const std::string &, std::function<void()>)>> pressures_;
  bool broken_ = false, plainOn_ = false;
  int64_t broken2Until_ = 0;
  std::string why2_;
  std::optional<std::string> tokens2_ = "";
  Json last_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
