// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Fast files v2, the engine: shared/fx2-engine.js (what it does and why is written there). It has its own HTTPS server
// on a port of its own; the guest PUTs and GETs /twindesk/fx2/<id>?i=&off=&len=&total=[&seg=]. Up to 8 MB a file is one
// range, a bigger one 4 side by side; each is hashed while it goes. One that can go on where it stopped is cut into
// segments, each with its own hash, and only the missing ones go.
// Everything here runs on one loop, which fx2.h gives it a thread for. What it says goes through Says.
#pragma once
#include "disk.h"
#include "http.h"
#include "json.h"
#include <openssl/evp.h>

namespace td {
namespace fx2 {

struct Range {
  int64_t i = 0, off = 0, len = 0, seg = 0; // seg 0: not in segments
};
constexpr int64_t kOneRangeMax = 8 * 1024 * 1024;
std::vector<Range> plan(int64_t size); // the same on both sides
int64_t segSize(int64_t size);
int64_t segCount(int64_t size);
std::vector<Range> runs(int64_t size, const std::set<int64_t> &have); // what still has to go, none longer than a quarter of it

class Sha { // SHA-256 as it comes
public:
  Sha() : c_(EVP_MD_CTX_new(), EVP_MD_CTX_free) { start(); }
  void start() { EVP_DigestInit_ex(c_.get(), EVP_sha256(), nullptr); }
  void add(std::string_view b) { EVP_DigestUpdate(c_.get(), b.data(), b.size()); }
  std::string hex();

private:
  std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> c_;
};

using Segs = std::vector<std::pair<int64_t, std::string>>; // segment, hash
class SegHash { // hashes a range segment by segment
public:
  SegHash(int64_t size, int64_t off) : seg_(segSize(size)), size_(size), i_(off / seg_) { start(); }
  void add(std::string_view b, Segs &ended);

private:
  void start() { left_ = std::min(seg_, size_ - i_ * seg_), sha_.start(); }
  const int64_t seg_, size_;
  int64_t i_, left_ = 0;
  Sha sha_;
};

struct To { // whose server
  std::string host;
  int port = 0;
  std::string fp, token;
  bool plain = false;
};

struct Says {
  std::function<void(int port)> port, plainPort; // 0: none
  std::function<void(const std::string &id, int64_t size, bool rs)> want; // a PUT came for a file not targeted yet
  std::function<void(const std::string &id, bool send, int64_t n)> bytes;
  std::function<void(const std::string &id, bool send, const std::vector<std::string> &hashes)> done;
  std::function<void(const std::string &id, bool send, bool early, const std::string &message)> failed; // early: no byte went
};

class Engine {
public:
  // mesh: many sessions at once (shared/meshfx2-engine.js). Each has a key and every file of it is `<key>~<id>`; a
  // request to us is taken under the key of the token it carries, ours to another device go out with the plain id.
  Engine(Loop &loop, Says says, bool mesh = false);
  ~Engine();
  Engine(const Engine &) = delete;
  Engine &operator=(const Engine &) = delete;

  void listen(const std::string &key, const std::string &cert);
  // mesh: "<key>=<token>" each.
  void tokens(std::vector<std::string> list, std::vector<std::string> plain) { tokens_ = std::move(list), plainTokens_ = std::move(plain); }
  void plain(bool on);
  // rs: {seg, have, key?, log?}; have: [segment] for the sender, [[segment, hash or null]] for the receiver.
  void serve(const std::string &id, const std::string &path, int64_t size, const Json &rs); // host: the guest GETs it
  void put(const std::string &id, const std::string &path, int64_t size, const To &to, const Json &rs);
  void pull(const std::string &id, const std::string &path, int64_t size, const To &to, const Json &rs);
  void target(const std::string &id, std::string path, const Json &rs); // the answer to want; "": refused
  void cancel(const std::string &id);
  void reset();
  void resetKey(const std::string &key); // mesh: one session ended, only its files stop

private:
  struct Fd;
  struct Old;
  struct File;
  struct Reader;
  struct Writer;
  class SegLog;
  using FilePtr = std::shared_ptr<File>;
  using Map = std::map<std::string, FilePtr>;
  using ExPtr = std::shared_ptr<Exchange>;

  bool request(const HttpServer::AskedPtr &a, bool plain);
  void answer(const HttpServer::AskedPtr &a, bool plain);
  void get(const std::string &id, const Range &r, const HttpServer::AskedPtr &a);
  void putIn(const std::string &id, const Range &r, int64_t total, const HttpServer::AskedPtr &a);
  static std::vector<int64_t> parts(const Range &r);
  static bool free(const File &f, const Range &r);
  static void take(File &f, const Range &r);
  std::map<int64_t, std::string> *known(const std::string &key);
  void oldSegs(const std::string &id, const FilePtr &f, bool send, Map &map);
  void readOld(const std::string &id, const FilePtr &f, bool send, Map &map, const std::shared_ptr<Old> &o);
  void hashed(File &f, int64_t i, const std::string &hex, bool keep);
  void pump(const std::string &id, const FilePtr &f, Map &map, const std::shared_ptr<Reader> &r, const ExPtr &out);
  void sent(const std::string &id, const FilePtr &f, Map &map);
  void whole(const std::string &id, const FilePtr &f);
  void gotSeg(File &f, int64_t i, const std::string &hex);
  std::string openFile(File &f, const std::string &path, const Json &rs); // "" or why not
  bool receiving(const std::string &id, const FilePtr &f) const { return is(incoming_, id, f) || is(pulls_, id, f); }
  static bool is(const Map &m, const std::string &id, const FilePtr &f) {
    const auto x = m.find(id);
    return x != m.end() && x->second == f;
  }
  void takeRange(const std::string &id, const FilePtr &f, const Range &r, const ExPtr &src, std::function<void()> ok);
  void write(const std::string &id, const FilePtr &f, const std::shared_ptr<Writer> &w);
  void written(const std::string &id, const FilePtr &f, const std::shared_ptr<Writer> &w);
  void received(const std::string &id, const FilePtr &f);
  HttpClient::CallPtr ask(const To &to, const char *method, const std::string &id, const Range &r, int64_t size);
  static std::vector<Range> ranges(int64_t size, const File &f);
  void few(const FilePtr &f, std::vector<Range> l, std::function<void(const Range &)> go);
  void count(const std::string &id, bool send, int64_t n);
  void flushCount(const std::string &id, bool send);
  void arm();
  void reap();
  void failed(const std::string &id, bool send, const std::string &why, bool early = false);
  bool stop(const std::string &id, bool send, bool recv);

  Loop &loop_;
  const Says say_;
  const bool mesh_;
  Disk disk_;
  std::unique_ptr<HttpServer> https_, http_;
  std::unique_ptr<WebServer> server_;
  HttpClient secure_, clear_;
  std::vector<std::string> tokens_, plainTokens_;
  Map serving_, incoming_, outgoing_, pulls_;
  std::map<std::pair<std::string, bool>, int64_t> counts_; // bytes not told yet
  std::map<std::string, std::map<int64_t, std::string>> known_; // rs.key: the hashes of the segments we sent in this run
  std::deque<std::string> knownOrder_; // the newest last
  int countTimer_ = 0, reaper_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace fx2
} // namespace td
