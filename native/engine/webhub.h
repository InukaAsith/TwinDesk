// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web: this computer as a web page for phones without the app: shared/web/webhub.js, with appsbus.js and pluginnet.js. What the page
// and this computer say to each other, over HTTP and one WebSocket per open page, is written at the top of webhub.js. Its files
// (devices.json, chats, drop, secret, the certificates) are the same ones, so either app goes on with the other's devices.
// On the loop; the connections are on the Net's thread and files are read and written on the Disk's.
// engine/test/webhub.js holds it against today's.
#pragma once
#include "disk.h"
#include "jstext.h"
#include "lantype.h"
#include "mdnshost.h"
#include "webcert.h"
#include "webpush.h"
#include "webserver.h"
#include <list>

namespace td {

class WebHub {
public:
  static constexpr int kPort = 47870;
  struct Places {
    std::filesystem::path dir, web, td, shared; // its own files; the page; the phone app's viewer and remote pages; shared/ (the Deck's, lang/)
    std::string os; // linux, win, mac: what the names of its networks mean
  };
  struct Hooks {
    std::function<Json()> self; // {id, name, os, version}
    std::function<Json()> cfg;  // settings.web
    std::function<std::string()> receivedDir;
    std::function<void(std::function<void(const std::string *)>)> readClip; // null: it can't be read
    std::function<void(const std::string &)> writeClip;
    std::function<void(const std::string &path, const Json &dev, const Json &item)> received; // a file for this computer
    std::function<void(const std::string &title, const std::string &body)> say;
    std::function<void()> change; // view()
    // The others may be missing.
    std::function<void(const std::string &path, const Json &dev)> image; // a picture, for the clipboard
    std::function<void(bool on)> wantNotifs;
    std::function<Json()> devCan; // this computer's switches (devlocal.h)
    std::function<void(std::function<void(Json)>)> devState;
    std::function<void(const Json &, std::function<void(const std::string &why)>)> devDo;
    std::function<Json()> smb; // the shared folder for the Files app; null: none
    std::function<Json()> media; // what plays here; mediaChanged() when it's another
    std::function<void(const std::string &cmd)> mediaDo;
    std::function<bool()> flickOn;
    std::function<void(const Json *m, const std::string &dev)> flick; // null: it went
    std::function<Json(const std::string &ip, const std::string &name)> tailIce; // for a device over Tailscale: its RTCConfiguration, or null
    std::function<bool()> extendable; // a screen of its own can be made for a device
    std::function<lantype::Ports()> ports;
    std::function<void()> refreshPorts; // another cable: read them again
    std::function<void(const std::string &)> log;
    bool touch = false;
  };
  struct Capture { // this screen or sound to one device; what it says back: captured(), captureStatus()
    std::function<void(const Json &opts)> start; // {video, audio, mode, dev {id, name, w, h}, maxH, fps, mbps}
    std::function<void()> stop;
    std::function<void(const Json &m)> remote;
  };
  struct Receiver { // a device's camera, microphone and screen here; what it says back: received()
    std::function<void(const Json &dev, const Json &m, const Json &allow)> from;
    std::function<void()> stopAll;
    std::function<void(const std::string &dev)> stopDevice;
    std::function<void(const std::string &kind)> stop;
    std::function<std::string(const std::string &kind)> holder; // the device whose cam, mic or scr it is
    std::function<void(const Json &allow)> options; // for the screen it shows
    std::function<Json()> view;
  };
  // One device's messages of one kind, as another computer's or a phone's session gives them.
  struct Bus {
    Json current; // {id, name, os}, null: nobody
    std::string dev;
    std::function<void(const Json &)> message;
    std::function<void()> closed;
  };
  struct Apps { // this computer's app windows there; the first use calls make
    std::function<void()> make;
    std::function<void(const Json &current)> client;
    std::function<void(const Json &)> message;
    std::function<void()> closed, shutdown;
  };
  struct Plugins { // their pages on web devices (plugin-phone.js)
    struct Page {
      std::string path;
      bool html = false;
    };
    std::function<void(const Json &m, const std::string &from)> message;
    std::function<void(const std::string &dev)> up, down;
    std::function<std::optional<Page>(const std::string &plugin, const std::string &dev, const std::string &name)> file;
  };

  WebHub(Loop &loop, Disk &disk, Net *net, Places places, Hooks h, std::optional<Capture> capture = {}, std::optional<Receiver> receiver = {});
  ~WebHub();
  WebHub(const WebHub &) = delete;
  WebHub &operator=(const WebHub &) = delete;

  void start();
  void stop();
  bool running() const { return running_; }
  bool visited() const { return !socks_.empty(); } // a page is open

  // The buses. Theirs to send: send(bus.dev, m).
  Bus remote, input;
  void deck(std::function<void(const Json &)> message, std::function<void()> closed); // the Deck's module on; without: off
  const Bus &deckBus() const { return deck_; }
  bool send(const std::string &dev, const Json &m);

  void setApps(Apps a) { apps_ = std::move(a); }
  bool appsSend(const Json &m) { return !appsDev_.empty() && sendRtc(appsDev_, m); }
  bool appsAllowed() const { return !appsDev_.empty() && mayApps(appsDev_); }
  void appsShutdown();

  void setPlugins(Plugins p) { plugins_ = std::move(p); }
  std::vector<std::string> pluginIds() const;
  std::string nameOf(const std::string &dev) const;
  bool pluginSend(const std::string &dev, Json m);

  // What its pieces say.
  void captured(const Json &m) { if (!screenDev_.empty()) sendRtc(screenDev_, m); }
  void captureStatus(const std::string &status);
  void received(const std::string &dev, const Json &m) { sendRtc(dev, m); }
  void notif(const Json &n);
  void mediaChanged();

  // The window's.
  Json view();
  Json links();
  Json peers(const std::string &asker);
  std::vector<Json> devices() const { return devices_; }
  Json allow(const Json *dev) const;
  void setAllow(const std::string &id, const Json &partial);
  void newCode();
  void forget(const std::string &id, bool tell = true);
  void disconnect(const std::string &id);
  void rename(const std::string &id, const Json &name);
  void stopScreen(const std::string &id); // "": whoever's
  void sendText(const std::string &dev, const std::string &text);
  void sendFiles(const std::string &dev, const std::vector<std::string> &paths, bool drop);
  void deleteItem(const std::string &dev, const std::string &item);
  void clearChat(const std::string &dev);
  Json item(const std::string &dev, const std::string &item); // {…, file: {path, …}}, null: none
  int port() const;
  std::string host() const;

private:
  struct Page { // one open page
    std::shared_ptr<WebSock> s;
    std::string dev, nonce, link;
    bool hidden = false, alive = true;
    int rtt = -1;
  };
  using P = std::shared_ptr<Page>;
  using A = WebSite::Asked;
  struct Saver;
  struct Upload;
  struct Download;
  struct Taken { // the names files are coming under
    std::mutex lock;
    std::set<std::string> names;
  };

  template <class F> auto safe(F f) { // called only while we're there
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...x) mutable { if (!alive.expired()) f(std::forward<decltype(x)>(x)...); };
  }
  int after(int ms, std::function<void()> fn) { return loop_.after(ms, safe(std::move(fn))); }
  void log(const std::string &s) const { if (on_.log) on_.log("[web] " + s); }
  void change() { if (on_.change) on_.change(); }
  Json *dev(const std::string &id);
  const Json *dev(const std::string &id) const { return const_cast<WebHub *>(this)->dev(id); }
  std::string self(const char *k) const { return js::orNone(on_.self()[k]); }

  // servers
  std::string certificates(); // "" or why not
  void every(int &timer, int ms, std::function<void()> fn);
  void addresses();
  bool ownHost(std::string h, bool anyIp) const;
  bool foreign(const Request &r) const;
  std::string cors(const Request &r) const;
  std::string token(const Json &dev) const;
  Json *byToken(const Request &r);

  // webhttp.cpp
  void http(const A &a, const WebSite::Peer &p);
  void forward(const A &a, const WebSite::Peer &p);
  void shown(const A &a, const std::string &path, bool ours);
  void plugin(const A &a, const std::string &rest, bool secure);
  void deckLang(const A &a, const std::string &name);
  void upload(const A &a, const std::string &query);
  void write(const std::shared_ptr<Upload> &u);
  void landed(const std::shared_ptr<Upload> &u, const std::string &why);
  void stopped(const std::shared_ptr<Upload> &u);
  void download(const A &a, const std::string &query, const std::string &fid);
  void read(const std::shared_ptr<Download> &d);
  void went(const std::shared_ptr<Download> &d, bool done);
  void shortcut(const A &a, const std::string &path);

  // sockets
  void socket(const std::shared_ptr<WebSock> &s);
  void beat(const P &p);
  void left(const P &p);
  Json info();
  void welcome(const P &p, const std::string &id, const Json &m, const std::string &key);
  void message(const P &p, const Json &m);
  void pair(const P &p, const Json &m);
  void bus(Bus &b, const Json &dev, const char *os, const Json &m);
  void devGone(const std::string &id);
  void remoteGone(const std::string &id);
  static void to(const P &p, const Json &m) { p->s->send(m.text()); }
  void all(const Json &m, const std::function<bool(const std::string &)> &only = {});
  P primary(const std::string &dev) const;
  std::string linkOf(const std::string &local) const;
  Json cableIps() const;
  bool onLink(const std::string &dev, const Json &candidate, bool fromPhone) const;
  bool onLink(const std::string &dev, const std::string &candidate, bool fromPhone) const;
  bool sendRtc(const std::string &dev, Json m);
  void devState(std::function<void(Json)> fn);
  void devStateTo(const std::string &dev);
  Json mount() const;
  Json media() const;

  void screenStart(const Json &dev, const Json &m, const P &p);
  void screenStop();

  void pollClip();
  void clipChanged(const std::string &text, const std::string &from, bool fromDev);
  Json alertsOf(const Json &dev) const;
  Json alertsMsg(const Json &dev) const;
  static Json cleanAlerts(const Json &a);
  void alert(const std::string &id, const std::string &kind, const std::string &title, const std::string &body, const std::string &go, const P &test = nullptr);
  void alertNow(const std::string &id, const std::string &kind, const std::string &title, const std::string &body, const std::string &go, const std::vector<P> &socks, const P &test);
  void wantNotifs();

  std::filesystem::path chatFile(const std::string &id) const;
  std::filesystem::path dropDir(const std::string &id) const;
  void dropKept(const std::string &dev, const Json &item);
  Json &chat(const std::string &id);
  Json *chatItem(const std::string &dev, const std::string &key, const std::string &id); // key: id, or fid of its file
  void saveChat(const std::string &dev);
  static Json shownItem(const Json &x);
  void sendNext();
  Json chatAdd(const std::string &dev, const Json &item);
  void saveDevices();
  void rotate();

  bool mayApps(const std::string &dev) const;
  bool appsFrom(const Json &dev, const Json &m, const std::string &address);
  void appsLeave(const std::string &id);
  void appsEnd(const std::string &id);
  std::string pluginKey(const std::string &dev, const std::string &plugin);

  Loop &loop_;
  Disk &disk_;
  Net *const net_;
  const Places at_;
  const Hooks on_;
  const std::optional<Capture> capture_;
  const std::optional<Receiver> receiver_;
  const std::unique_ptr<Saver> saver_;
  const std::shared_ptr<Taken> taken_;

  std::vector<Json> devices_; // as in devices.json
  std::string secret_, code_, qk_, error_, addresses_;
  int64_t codeAt_ = 0;
  struct {
    int n = 0, locks = 0;
    int64_t until = 0, last = 0;
  } tries_;
  std::set<std::shared_ptr<void>> live_; // the uploads and downloads that go on
  std::set<P> pages_, pending_; // all till they're closed; before hello or pair
  std::map<std::string, std::vector<P>> socks_; // of a device; the last is the one it uses now
  std::map<std::string, Json> chats_;
  struct Batch { // files to send, looked at on the Disk
    std::string dev;
    std::vector<Json> items;
    bool ready = false;
  };
  std::list<std::shared_ptr<Batch>> batches_; // in the order they were asked for
  std::vector<Json> notifs_;
  Json clip_;
  std::string screenDev_;
  Json screen_, screenReq_; // screenReq_: what it asked for
  bool running_ = false, polling_ = false, shortHttp_ = false;
  webcert::Certs certs_;
  std::unique_ptr<MdnsHost> mdns_;
  std::unique_ptr<WebSite> site_, short_;
  std::unique_ptr<WebPush> push_;
  std::map<std::string, int> alertTimers_;
  int addrTimer_ = 0, clipTimer_ = 0, relinkTimer_ = 0;
  Bus deck_;
  Apps apps_;
  std::string appsDev_;
  bool appsMade_ = false, told_ = false;
  Plugins plugins_;
  std::map<std::string, std::pair<std::string, std::string>> keys_; // of plugins' pages -> the device, the plugin
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
