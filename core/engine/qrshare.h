// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share by QR code (shared/qrshare.js): files, a folder (as one ZIP) or a text for any phone or computer on the same network, with no
// TwinDesk and no pairing there. This computer serves the page itself; the link has a random code of 128 bits, and it ends after 10
// minutes or at Stop. With "Let them send files here" on, the page takes files too: into the received folder, never over a file.
// It reads and writes files where it runs: give it a loop of its own (appqr.h).
#pragma once
#include "http.h"
#include "json.h"
#include "zipstream.h"
#include <optional>

namespace td {

class QrShare {
public:
  struct Hooks {
    std::function<std::string()> saveDir; // "": none
    std::function<void()> change;
    std::function<void(const std::string &path)> received;
  };
  QrShare(Loop &loop, int port, Hooks h, Net *net = nullptr) : loop_(loop), net_(net), port_(port), h_(std::move(h)) {}
  ~QrShare() { stop(true); }
  QrShare(const QrShare &) = delete;
  QrShare &operator=(const QrShare &) = delete;

  // {files: [path], folder: path, text, upload, addresses: ["192.168.1.4"], from: "My PC"}, any of the first four; what view() says then.
  Json start(const Json &o);
  void stop(bool quiet = false);
  Json view() const;

  static std::string safeName(const std::string &name); // the other device's, made safe for every disk here
  static std::string human(uint64_t bytes);

private:
  struct Item {
    std::string path, name;
    uint64_t size = 0, count = 0; // count: a folder's files
  };
  struct Share {
    std::string token, text, from;
    std::vector<Item> items;
    std::optional<Item> folder;
    bool upload = false;
    int64_t until = 0;
    std::vector<std::string> urls;
  };
  using AskedPtr = HttpServer::AskedPtr;
  bool asked(const AskedPtr &a);
  void say(const AskedPtr &a, int status, const std::string &text, const char *type = "text/plain; charset=utf-8", const std::string &more = {});
  void sendFile(const Item &i, const AskedPtr &a);
  void sendFolder(const Item &i, const AskedPtr &a);
  void pour(const AskedPtr &a, std::function<bool(std::string &)> next); // the next piece whenever the last is on its way; it may throw
  void take(const AskedPtr &a, const std::string &name);
  std::string page() const;

  Loop &loop_;
  Net *const net_;
  const int port_;
  const Hooks h_;
  std::unique_ptr<HttpServer> server_;
  std::optional<Share> share_;
  std::vector<Json> received_;
  uint64_t downloads_ = 0;
  int uploads_ = 0, timer_ = 0;
  std::string why_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
