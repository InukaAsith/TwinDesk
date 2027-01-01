// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's screen through another computer of the mesh, the one that has it: shared/phone-relay.js. The viewer's window is a RelayScreen;
// a computer with phones is the ScreenHost, each kind of phone (an iPhone on our cable, an Android phone connected here) a Source of it.
// The picture goes over HTTPS on the session's port, as scrcpy's packets; whoever is the guest of the two connects, with the certificate
// pinned. What's said besides goes over the session: ios.screen.want, ios.screen.state, ios.input. Never through Bluetooth.
#pragma once
#include "http.h"
#include "sharedshow.h"

namespace td {

struct RelayMesh { // the mesh, as what's here needs it
  struct Way { // to its session's port
    bool host = false; // we're the host: they connect
    std::string address, fp;
    int port = 0;
  };
  struct Session {
    bool connected = false, ble = false;
    std::string os;
    std::optional<Way> way;
  };
  std::string self;
  std::function<bool(const std::string &to, const Json &)> send;
  std::function<std::vector<std::string>()> connected; // ids
  std::function<std::optional<Session>(const std::string &id)> session;
  std::function<void(const std::string &)> log;
  bool computer(const std::string &id) const; // one that's connected, and no phone
};

struct RelayNet { // its requests
  struct Out { // a picture on its way
    virtual ~Out() = default; // cut off
    virtual void write(std::string b) = 0;
    virtual size_t waiting() const = 0;
    virtual void finish() = 0;
  };
  struct Got {
    std::function<void(int status)> answered;
    std::function<void(std::string_view)> data;
    std::function<void()> ended;                    // all of it came, or it broke off
    std::function<void(const std::string &)> never; // no answer
  };
  std::function<std::shared_ptr<void>(const RelayMesh::Way &, const std::string &key, Got)> get; // let go of: cut off
  std::function<std::shared_ptr<Out>(const RelayMesh::Way &, const std::string &key, std::function<void(bool never)> over)> post;
  static RelayNet real(std::shared_ptr<HttpClient> http);
};

class RelayScreen final : public PhoneShow, public Mirrored {
public:
  RelayScreen(Clock &clock, NativeScreens &all, const RelayMesh &mesh, const RelayNet &net, std::string host, std::string id, bool android, PhoneViews::ShowHooks h, ShowTo to, std::string secret); // secret: 32 random hex digits
  ~RelayScreen() override;

  void start(std::function<void(const Scrcpy::Why *)> done) override;
  void stop() override;
  bool closed() const override { return closed_; }
  bool android() const override { return android_; } // whose keyboard the window's keys are for
  bool byPlace() const override { return true; }
  void state(const Json &m) override; // ios.screen.state

  void touch(int action, int64_t pointer, double x, double y, double w, double h, double = 1, int = 0, int = 0) override;
  void mouse(int action, double x, double y, double w, double h, int, int) override { touch(action, -1, x, y, w, h); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int = 0) override;
  void keyCode(const std::string &code, bool down) override;
  void key(int, double, double = 0, const std::string & = "") override {}
  void press(int, int, int, int) override {}
  void button(int keycode) override;
  void backOrScreenOn(int action) override;
  void setDisplayPower(bool on) override;
  void simple(int what) override;
  void text(const std::string &) override {}
  void setClipboard(const std::string &, bool) override {}
  void uhidCreate(int, int, int, const std::string &, const std::string &) override {}
  void uhidInput(int, const std::string &) override {}

private:
  void pull(const RelayMesh::Way &way, int tries);
  void retry(const RelayMesh::Way &way, int tries, int ms);
  void fail(const std::string &key);
  void shut(const Scrcpy::Why &w) override;
  void sized(uint32_t w, uint32_t h) override { if (h_.size) h_.size(w, h); }
  void framed(Scrcpy::Frame &&f) override { if (to_.video) to_.video(std::move(f)); }
  void input(const char *op, Json more);
  bool send(const Json &m) const { return mesh_.send(host_, m); }

  Clock &clock_;
  const RelayMesh &mesh_;
  const RelayNet &net_;
  const std::string host_, id_;
  const bool android_;
  const PhoneViews::ShowHooks h_;
  const ShowTo to_;
  std::function<void(const Scrcpy::Why *)> done_;
  std::shared_ptr<void> get_;
  int timer_ = 0, retry_ = 0;
  std::optional<int64_t> finger_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class ScreenHost { // the phones this computer has, for the computers that show one
public:
  static constexpr const char *kPull = "/twindesk/iosscreen";
  using Size = std::optional<std::pair<uint32_t, uint32_t>>;
  struct Source { // a kind of phone. dev: its device here
    std::function<std::string(const std::string &id)> find; // "": none
    std::function<std::shared_ptr<SharedShow>(const std::string &dev)> use; // its session, started, and kept while it's watched
    std::function<std::shared_ptr<SharedShow>(const std::string &dev)> current; // the one there is now, after one ended; not counted again
    std::function<void(const std::string &dev)> done; // not watched any more
    std::function<void(SharedShow &, const std::string &dev, const Json &m, const Size &)> input; // else as an iPhone's
  };
  ScreenHost(Clock &clock, NativeScreens &all, const RelayMesh &mesh, const RelayNet &net) : clock_(clock), all_(all), mesh_(mesh), net_(net) {}
  ~ScreenHost();
  ScreenHost(const ScreenHost &) = delete;
  ScreenHost &operator=(const ScreenHost &) = delete;

  void add(Source s) { sources_.push_back(std::make_shared<Source>(std::move(s))); }
  bool message(const Json &m, const std::string &from); // false: not one of these
  void removed(const std::string &peer); // it's paired no more
  // A viewer that's our guest asks for the picture. false: that path isn't this one's. The connection takes `out`'s bytes as they are.
  bool request(const HttpServer::AskedPtr &a);
  int asked(const std::string &method, const std::string &key) const; // what request answers: 200 or 403
  void open(const std::string &key, std::shared_ptr<RelayNet::Out> out);
  void over(const std::string &key); // … and its connection went

private:
  struct Viewer {
    std::string from, key, dev;
    Json id;
    std::shared_ptr<Source> src;
    std::shared_ptr<SharedShow> show;
    std::shared_ptr<RelayNet::Out> sink;
    int look = 0, lost = 0;
    bool behind = false, waitKey = false;
    Size size;
    std::string config;
  };
  using V = std::shared_ptr<Viewer>;
  V find(const std::string &key) const;
  bool here(const V &v) const { return find(v->key) == v; }
  void want(const Json &m, const std::string &from);
  void input(const Json &m, const std::string &from);
  void attach(const V &v);
  void closed(const V &v, const Scrcpy::Why &w);
  Size sizeOf(const Viewer &v) const { return v.size ? v.size : v.show ? v.show->size() : std::nullopt; }
  void sink(const V &v, std::shared_ptr<RelayNet::Out> out);
  void frame(Viewer &v, const Scrcpy::Frame &f);
  void state(const Viewer &v, bool on, const std::string &error = {}) const;
  void end(const V &v, const std::string &error = {});

  Clock &clock_;
  NativeScreens &all_;
  const RelayMesh &mesh_;
  const RelayNet &net_;
  std::vector<std::shared_ptr<Source>> sources_;
  std::vector<V> viewers_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
