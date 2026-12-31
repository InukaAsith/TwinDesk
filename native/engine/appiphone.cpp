// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appiphone.h"
#include "callaudio.h"
#include "crypto.h"
#include "js.h"

namespace td {
namespace {

#ifdef _WIN32
constexpr bool kWin = true;
#else
constexpr bool kWin = false;
#endif
constexpr const char *kAny = "000000000000"; // Windows: whichever iPhone is paired

} // namespace

AppIphone::AppIphone(AppPart part, AppCallWin &window, Hooks h) : p_(std::move(part)), window_(window), h_(std::move(h)), s_(own()) {
  const auto helper = [this](const std::string &cmd, const Json &args) { p_.helper.send(cmd, args); };
  Ancs::Hooks a;
  a.helper = helper;
  a.notif = [this](const Json &n) {
    const auto c = p_.peer();
    h_.notif(n, c ? c->name : "iPhone");
  };
  a.call = [this] { if (calls_) calls_->ring(); };
  a.change = [this] {
    if (calls_) calls_->apply();
    if (app_) app_->tell();
    p_.push();
  };
  a.save = [this](const Json &d) { if (s_["dev"].text() != d.text()) keep("dev", d); };
  a.key = [] { return randomHex(8); };
  a.windows = kWin;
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
  ancs_->book = book_.get();
  AncsText::Hooks t;
  t.helper = helper, t.name = name, t.addr = addr, t.contacts = [this] { return book_->contacts(); };
  text_ = std::make_unique<AncsText>(p_.loop, ancs_->log, std::move(t));
  ancs_->text = text_.get();

  AncsCalls::Hooks c;
  c.audio = [this](PhoneHub::AudioHooks x) { return audio(std::move(x)); };
  c.on = [this] { return s_["talk"].yes(); }, c.rings = [this] { return s_["ring"].yes(); };
  c.picks = [this] { return Json{{"mic", s_["mic"].s()}, {"out", s_["out"].s()}}; };
  c.canPick = !kWin;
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
  q.send = [this](const AncsApp::Peer &to, const Json &m) { if (const auto d = p_.peer(); d && d->deviceId == to.id && to.session == peer_.session) p_.tell(m); };
  app_ = std::make_unique<AncsApp>(*ancs_, std::move(q));
  ancs_->app = app_.get();

  const std::weak_ptr<bool> alive = alive_;
  p_.helper.onReady.push_back([this, alive] { if (alive.lock()) ancs_->up(); });
  p_.helper.onExit.push_back([this, alive] { if (alive.lock()) ancs_->exit(), book_->exit(), text_->exit(); });
  p_.helper.onEvent.push_back([this, alive](const std::string &e, const Json &m) {
    if (!alive.lock()) return;
    if (e.rfind("ancs.", 0) == 0) ancs_->event(e, m);
    else if (e.rfind("pbap.", 0) == 0) book_->event(e, m);
    else if (e.rfind("map.", 0) == 0) text_->event(e, m);
  });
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
void AppIphone::nigh() { ancs_->device(address()); }

std::unique_ptr<AncsCalls::Audio> AppIphone::audio(PhoneHub::AudioHooks h) {
  const auto picks = [this] { return Json{{"mic", s_["mic"].s()}, {"out", s_["out"].s()}}; };
#ifdef _WIN32
  const std::filesystem::path root = std::filesystem::weakly_canonical(p_.app / ".."), bin = root / "windows-helper" / "bin", program = bin / "macshare-calls.exe", package = bin / "twindesk-calls.msix";
  CallAudioWindows::Hooks w;
  w.line = callProgram(p_.loop, program.u8string());
  w.there = [program, package] { return std::filesystem::exists(program) && std::filesystem::exists(package); };
  w.package = CallAudioWindows::registers(p_.loop, (p_.app / "scripts").u8string(), package.u8string(), root.u8string());
  w.certificate = (bin / "twindesk-calls.cer").u8string(), w.guard = true, w.picks = picks, w.log = p_.log;
  return std::make_unique<CallAudioWindows>(p_.loop, std::move(h), std::move(w), no_);
#else
  CallAudioLinux::Hooks l = CallAudioLinux::programs(p_.loop);
  l.picks = picks;
  return std::make_unique<CallAudioLinux>(p_.loop, std::move(h), std::move(l));
#endif
}

void AppIphone::welcome() {
  const auto c = p_.peer();
  if (c && c->os == "ios") peer_ = {c->deviceId, peer_.session + 1}, app_->client(peer_, c->os);
}
void AppIphone::closed() {
  if (!peer_.id.empty()) app_->closed(peer_), peer_.id.clear();
}
bool AppIphone::message(const Json &m) {
  if (!m["t"].is("ancs.ask")) return false;
  if (!peer_.id.empty()) app_->ask(m, peer_);
  return true;
}

void AppIphone::settings() { s_ = own(), ancs_->applySettings(), calls_->apply(), nigh(); }

bool AppIphone::call(const std::string &name, const Json &a) {
  const auto tell = [this](const Json &m) { // an iPhone in the session: pair over Bluetooth now, or that's over
    const auto c = p_.peer();
    if (!c || c->os != "ios") return;
    Json x{{"t", "ancs.bond"}};
    for (const auto &[k, v] : m.map()) x.set(k, v);
    p_.tell(x);
  };
  if (name == "ancsBond") {
    if (!js::truthy(a)) ancs_->bondStop(tell);
    else ancs_->bond(h_.name, a["watch"].yes(), tell);
  } else if (name == "ancsScan") ancs_->scan();
  else if (name == "ancsMedia") ancs_->media(a.kind() == Json::Object ? a["a"].s() : a.s());
  else if (name == "ancsCall") ancs_->callAction(a["uid"], a["a"].is("answer"));
  else if (name == "iphoneBt" && a.is("ask")) p_.helper.send("ancsAsk"); // its switches show on the iPhone
  else return false;
  return true;
}
bool AppIphone::waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer) {
  if (name != "ancsDo") return false;
  if (a["do"].is("reply")) ancs_->act(a, answer);
  else answer(ancs_->act(a));
  return true;
}

} // namespace td
