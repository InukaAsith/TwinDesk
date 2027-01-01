// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Shared folders with a phone, both ways: shared/foldershare.js, where it's written how. On USB, Wi-Fi or Wi-Fi Direct, never through Bluetooth:
// there the phone only says that it shares one, and Open moves the session onto Wi-Fi Direct first.
//   - The phone's folder here: a volume of the file manager (mounter.h), through a proxy on 127.0.0.1 to the phone's WebDAV over TLS.
//   - This computer's folder on the phone, and the shared folders it's given (shared/drive-folders.js): a file server here over HTTPS.
// On the main thread; the servers (shareserver.h) and the disk are on others.
#pragma once
#include "adb.h"
#include "crypto.h"
#include "mounter.h"
#include "phonehub.h"
#include "shareserver.h"

namespace td {

class ShareNet { // the servers; tests have their own
public:
  virtual ~ShareNet() = default;
  // Makes the folders and serves, if it doesn't already. Not after close().
  virtual void serve(std::vector<std::string> folders, std::function<void(int port, const std::string &error)> done) = 0;
  virtual void close() = 0;
  virtual void cut() = 0; // what's shared changed
  virtual void proxy(ShareProxy::To to, std::function<void(int port, const std::string &error)> done) = 0; // in place of the one there was
  virtual void unproxy() = 0;
};

class FolderShare final : public PhoneHub::Part {
public:
  struct Hooks {
    std::function<std::optional<PhoneHub::Peer>()> peer;
    std::function<std::string()> address; // where the phone is, in the session
    std::function<bool()> ble; // the session goes through Bluetooth
    std::function<const Json &()> settings; // all of them: hub.{shareMount,shareServe,shareFolder}, drive.folders
    std::function<void(const Json &)> set; // into settings.hub, and kept
    std::function<void(const Json &)> send;
    std::function<void()> change;
    std::function<void(const std::string &)> log;
    std::function<void(adb::Args, int ms, Adb::Done)> adb; // may be missing
    std::function<std::string(const std::string &id)> cable; // the phone's USB serial; may be missing
    std::function<void(std::function<void(const std::string &folder)>)> choose; // "": none. May be missing
    std::function<void(bool on, std::function<void(bool ok)>)> wifi; // through Bluetooth, Wi-Fi Direct for the folder, or not any more. May be missing
    std::function<std::pair<std::string, std::string>()> tls; // the session server's key and certificate, PEM; empty: none yet
    std::string fallback, home, computer; // the folder that's shared when none was chosen, ~, os.hostname()
    std::string token = randomHex(16);
    std::unique_ptr<ShareNet> net; // tests
  };
  FolderShare(Clock &clock, Loop *loop, std::unique_ptr<Mounter> mounter, Hooks h);
  ~FolderShare() override;

  Json view() const override;
  void act(const std::string &a, const Json &r) override; // {a: 'mount'|'open'|'unmount'|'auto'|'serve'|'choose'|'folder'|'default', on?, path?}
  void started() override;
  void stopped() override;
  void offer(const Json &m) override; // share.offer {on, port, secret, name, cert, wifi?}
  ShareState state(const std::string &address) const; // for the server
  static std::vector<ShareRoot> forDevice(const Json &folders, const std::string &id, const std::string &home); // drive-folders.js; folders: as the settings keep them

private:
  struct Offer {
    int port = 0;
    std::string secret, name, cert;
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  const Json &hub() const { return h_.settings()["hub"]; }
  std::string folder() const;
  std::vector<ShareRoot> extra() const;
  bool serving() const;
  bool here() const { return h_.peer() && !h_.ble(); } // a session its folders can go through
  void host(std::function<void()> then = {});
  void offline();
  void mount(bool quiet);
  void proxy(const std::string &host, int port, bool quiet);
  void failed(const std::string &why);
  void unmount(const std::string &message, std::function<void()> then = {});
  void byItself();
  void watch();
  void reveal();
  void say(const std::string &busy, const std::string &message);
  void wifiOff();

  Clock &clock_;
  Hooks h_;
  std::unique_ptr<Mounter> mounter_;
  std::unique_ptr<ShareNet> net_;
  std::optional<Offer> offer_; // while the phone shares one
  std::string offerBle_; // its name while the phone shares one and the session is on Bluetooth
  bool wantMount_ = false; // Open through Bluetooth: mounted when the offer comes on Wi-Fi
  std::string mountPath_, busy_, message_, serveError_;
  int mountPort_ = 0, port_ = 0, timer_ = 0, gen_ = 0, session_ = 0; // port_: our server's, while it's on. gen_: each time it goes off
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
