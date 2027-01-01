// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appiphone.h"
#include "appcallaudio.h"
#include "crypto.h"
#include "firewall.h"
#include "js.h"
#include "places.h"

namespace td {
namespace {

#ifdef _WIN32
constexpr bool kWin = true;
#else
constexpr bool kWin = false;
#endif
#ifdef __APPLE__
constexpr bool kMac = true; // its helper finds an iPhone that's connected by itself; no contacts, texts or call sound here
#else
constexpr bool kMac = false;
#endif
constexpr const char *kAny = "000000000000"; // Windows: whichever iPhone is paired

} // namespace

AppIphone::AppIphone(AppPart part, AppCallWin &window, std::string &no, Hooks h) : p_(std::move(part)), window_(window), no_(no), h_(std::move(h)), s_(own()) {
  const auto helper = [this](const std::string &cmd, const Json &args) { p_.helper.send(cmd, args); };
  Ancs::Hooks a;
  a.helper = helper;
  a.notif = [this](const Json &n) {
    const auto c = p_.peer();
    h_.notif(n, c && !(kMac && p_.to) ? c->name : "iPhone");
  };
  a.call = [this] { if (calls_) calls_->ring(); };
  a.change = [this] {
    if (calls_) calls_->apply();
    if (app_) app_->tell();
    p_.push();
  };
  a.save = [this](const Json &d) { if (s_["dev"].text() != d.text()) keep("dev", d); };
  a.key = [] { return randomHex(8); };
  a.windows = kWin, a.selfRetry = kMac;
  ancs_ = std::make_unique<Ancs>(p_.loop, s_, std::move(a));

  const auto name = [this] { return ancs_->deviceName().empty() ? std::string("iPhone") : ancs_->deviceName(); };
  const auto addr = [this] { return s_["dev"]["addr"].s().empty() ? ancs_->addr() : s_["dev"]["addr"].s(); };
  AncsBook::Hooks b;
  b.helper = helper, b.name = name, b.addr = addr;
  b.allowed = [this] { return s_["book"].yes(); };
  b.allow = [this] { keep("book", true); };
  b.change = [this] { ancs_->changed(); };
  b.work = [this](std::function<void()> job, std::function<void()> then) {
    if (reads_.joinable()) reads_.join();
    reads_ = std::thread([job = std::move(job), then = std::move(then), &loop = p_.loop, alive = std::weak_ptr<bool>(alive_)] {
      job();
      loop.post([then, alive] { if (alive.lock()) then(); });
    });
  };
  book_ = std::make_unique<AncsBook>(p_.loop, std::move(b));
  if (!kMac) ancs_->book = book_.get();
  AncsText::Hooks t;
  t.helper = helper, t.name = name, t.addr = addr, t.contacts = [this] { return book_->contacts(); };
  text_ = std::make_unique<AncsText>(p_.loop, ancs_->log, std::move(t));
  if (!kMac) ancs_->text = text_.get();

  AncsCalls::Hooks c;
  c.on = [this] { return s_["talk"].yes(); }, c.rings = [this] { return s_["ring"].yes(); };
  c.picks = [this] { return Json{{"mic", s_["mic"].s()}, {"out", s_["out"].s()}}; };
  if (!kMac) c.audio = [this, picks = c.picks](PhoneHub::AudioHooks x) { return appCallAudio(p_, std::move(x), true, picks, no_); };
  c.canPick = !kWin && !kMac;
  if (kWin) {
    c.soundSettings = [this] { h_.openUrl("ms-settings:sound"); };
    c.bridge = [this](std::function<void()> change) -> std::unique_ptr<AncsCalls::Bridge> {
      struct Window final : CallBridge::Window {
        std::unique_ptr<Pages::Page> page;
        void tell(const Json &m) override { page->tell("callbridge", m); }
      };
      return std::make_unique<CallBridge>([this](std::function<void(const Json &)> said, std::function<void()> closed) -> std::unique_ptr<CallBridge::Window> {
        Pages::Want o; // hidden: it only carries sound
        o.page = p_.app / ".." / "shared" / "callbridge.html", o.preload = p_.app / ".." / "shared" / "preload-callbridge.js";
        o.at = {0, 0, 200, 100}, o.taskbar = false, o.autoplay = true;
        Pages::Heard x;
        x.said = [said = std::move(said)](const std::string &channel, const Json &v) { if (channel == "callbridge-state") said(v.at(0)); };
        x.happened = [closed = std::move(closed)](const std::string &what, const Json &) { if (what == "closed") closed(); };
        auto w = std::make_unique<Window>();
        w->page = p_.pages.open(o, std::move(x));
        return w;
      }, std::move(change), p_.log);
    };
  }
  const AppCallWin::From from{[this] { return calls_->view(); }, [this](const Json &m) { calls_->act(m); }, "iossign"};
  c.show = [this, from] { window_.update(from); };
  c.close = [this] { window_.close(); };
  c.change = p_.push, c.log = p_.log;
  calls_ = std::make_unique<AncsCalls>(p_.loop, *ancs_, std::move(c));

  AncsApp::Hooks q;
  q.paired = h_.paired;
  q.mode = [this] { return s_["mode"].s(); };
  q.send = [this](const AncsApp::Peer &to, const Json &m) { if (const auto x = peers_.find(to.id); x != peers_.end() && x->second.session == to.session) tell(to.id, m); };
  app_ = std::make_unique<AncsApp>(*ancs_, std::move(q));
  if (!kMac) ancs_->app = app_.get();

  const std::weak_ptr<bool> alive = alive_;
  p_.helper.onReady.push_back([this, alive] { if (alive.lock()) ancs_->up(); });
  p_.helper.onExit.push_back([this, alive] { if (alive.lock()) ancs_->exit(), book_->exit(), text_->exit(); });
  p_.helper.onEvent.push_back([this, alive](const std::string &e, const Json &m) {
    if (!alive.lock()) return;
    if (e.rfind("ancs.", 0) == 0) ancs_->event(e, m);
    else if (e.rfind("pbap.", 0) == 0) book_->event(e, m);
    else if (e.rfind("map.", 0) == 0) text_->event(e, m);
  });
  if (kMac) ancs_->device("00000000-0000-0000-0000-000000000000"); // no one's: the helper knows which
  nigh();
}
AppIphone::~AppIphone() {
  calls_->stop();
  if (reads_.joinable()) reads_.join();
}

void AppIphone::keep(const char *key, const Json &v) { s_.set(key, v), p_.keep("ancs", Json{{key, v}}); }

std::string AppIphone::address() const {
  const std::string &dev = s_["dev"]["addr"].s(), mine = kWin ? "" : h_.address();
  return !mine.empty() ? mine : !dev.empty() ? dev : kWin ? kAny : "";
}
void AppIphone::nigh() { if (!kMac) ancs_->device(address()); }

void AppIphone::welcome(const AppPeer &c) {
  if (c.os != "ios" || kMac) return;
  closed(c.deviceId);
  app_->client(peers_[c.deviceId] = {c.deviceId, ++session_}, c.os);
}
void AppIphone::closed(const std::string &id) {
  if (const auto x = peers_.find(id); x != peers_.end()) app_->closed(x->second), peers_.erase(x);
}
bool AppIphone::message(const Json &m, const std::string &id) {
  if (!m["t"].is("ancs.ask")) return false;
  if (const auto x = peers_.find(id); x != peers_.end()) app_->ask(m, x->second);
  return true;
}

void AppIphone::settings() { s_ = own(), ancs_->applySettings(), calls_->apply(), nigh(); }

bool AppIphone::call(const std::string &name, const Json &a) {
  const auto bond = [this](const Json &m) { // the iPhones in a session: pair over Bluetooth now, or that's over
    Json x{{"t", "ancs.bond"}};
    for (const auto &[k, v] : m.map()) x.set(k, v);
    for (const auto &[id, p] : peers_) tell(id, x);
  };
  if (name == "ancsBond") {
    if (!js::truthy(a)) ancs_->bondStop(bond);
    else ancs_->bond(h_.name, a["watch"].yes(), bond);
  } else if (name == "ancsScan") ancs_->scan();
  else if (name == "ancsMedia") ancs_->media(a.kind() == Json::Object ? a["a"].s() : a.s());
  else if (name == "ancsCall") ancs_->callAction(a["uid"], a["a"].is("answer"));
  else if (name == "iphoneBt" && a.is("ask")) p_.helper.send("ancsAsk"); // its switches show on the iPhone
  else return false;
  return true;
}
bool AppIphone::waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer) {
#ifdef __linux__
  if (name == "iphoneBt" && !a.is("ask")) { // set up for its messages and contacts
    const auto here = [alive = std::weak_ptr<bool>(alive_)](auto fn) { return [alive, fn = std::move(fn)](const auto &...x) { if (!alive.expired()) fn(x...); }; };
    if (!bluetooth_) {
      IphoneBt::Hooks h;
      h.run = [here, run = runner(p_.loop)](const std::vector<std::string> &c, int ms, std::function<void(const IphoneBt::Ran &)> done) {
        run(c, ms, here([done = std::move(done)](const Firewall::Ran &r) { done({r.code, r.out, r.err}); }));
      };
      h.after = [this, here](int ms, std::function<void()> fn) { p_.loop.after(ms, here(std::move(fn))); };
      h.exists = [](const std::string &p) { return places::taken(p); };
      h.read = [](const std::string &p) { return places::read(p); };
      bluetooth_ = std::make_unique<IphoneBt>(std::move(h));
    }
    return bluetooth_->act(a, answer), true;
  }
#endif
  if (name != "ancsDo") return false;
  if (a["do"].is("reply")) ancs_->act(a, answer);
  else answer(ancs_->act(a));
  return true;
}

} // namespace td
