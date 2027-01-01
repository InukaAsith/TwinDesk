// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appphone.h"
#include "appcallaudio.h"
#include "cliprules.h"
#include "foldershare.h"
#include "js.h"
#include "outbox.h"
#include "phonebackup.h"
#include "phonenet.h"
#include "phoneout.h"
#include "program.h"
#include "tether.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <ctime>
#include <fstream>

namespace td {
namespace {

namespace fs = std::filesystem;
#ifdef _WIN32
constexpr bool kWin = true;
const char *const kLimit = CallAudioWindows::kLimit;
#else
constexpr bool kWin = false;
constexpr const char *kLimit = "";
#endif
#ifdef __APPLE__
constexpr bool kMac = true;
#else
constexpr bool kMac = false;
#endif
constexpr const char *kOurs[] = {"hub.", "call.", "contacts", "sms.", "media.", "fs.", "share.", "tether.", "phonenet."};
constexpr double kPhoto = 120e6; // pixels: 108 MP cameras

// Beside the file first, so what was there stays until this one is whole; ours alone to read.
bool put(const std::string &file, const std::string &text) {
  const fs::path to = fs::u8path(file), part = fs::u8path(file + ".part");
  std::error_code e;
  {
    std::ofstream f(part, std::ios::binary | std::ios::trunc);
    fs::permissions(part, fs::perms::owner_read | fs::perms::owner_write, e);
    f.write(text.data(), std::streamsize(text.size()));
    f.close();
    if (!f) return fs::remove(part, e), false;
  }
  fs::rename(part, to, e);
  if (!e) return true;
  std::error_code no;
  return fs::remove(part, no), false;
}

} // namespace

std::optional<std::pair<int, int>> pictureSize(std::string_view b) {
  const auto u = [&](size_t i) { return int(uint8_t(b[i])); };
  if (const auto p = clip::pngSize(b)) return std::pair{int(p->w), int(p->h)};
  if (b.size() >= 30 && b.substr(0, 4) == "RIFF" && b.substr(8, 4) == "WEBP") {
    const std::string_view kind = b.substr(12, 4);
    if (kind == "VP8 ") return std::pair{(u(26) | u(27) << 8) & 0x3fff, (u(28) | u(29) << 8) & 0x3fff};
    if (kind == "VP8L") return std::pair{((u(21) | u(22) << 8) & 0x3fff) + 1, ((u(22) >> 6 | u(23) << 2 | u(24) << 10) & 0x3fff) + 1};
    if (kind == "VP8X") return std::pair{(u(24) | u(25) << 8 | u(26) << 16) + 1, (u(27) | u(28) << 8 | u(29) << 16) + 1};
    return {};
  }
  if (b.size() < 24 || u(0) != 0xff || u(1) != 0xd8) return {};
  for (size_t i = 2; i + 9 < b.size();) { // the first start of a frame
    const int m = u(i + 1);
    if (u(i) != 0xff || m == 0xff) { i++; continue; }
    if (m == 0xd8 || m == 1 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    if (m >= 0xc0 && m <= 0xcf && m != 0xc4 && m != 0xc8 && m != 0xcc) return std::pair{u(i + 7) << 8 | u(i + 8), u(i + 5) << 8 | u(i + 6)};
    const int len = u(i + 2) << 8 | u(i + 3);
    if (len < 2) return {};
    i += 2 + size_t(len);
  }
  return {};
}

AppPhone::AppPhone(AppPart part, Board &board, AppCallWin &window, std::string &no, Hooks h)
    : p_(std::move(part)), board_(board), window_(window), no_(no), h_(std::move(h)), s_(p_.settings()["hub"]) {
  PhoneHub::Hooks o;
  o.peer = [this] { return peer(); };
  o.send = p_.tell;
  o.followDnd = [this] { return p_.settings()["notifs"]["followDnd"].yes(); };
  o.save = [this] { p_.keep("hub", s_); };
  o.change = [this] { popup(), trays(), p_.push(); };
  o.data = h_.page;
  o.call = [this](const Json &c, const Json &) { popup(), h_.call(c), h_.called(); };
  o.asked = [this](const PhoneHub::Peer &) { h_.asked(); };
  o.unasked = [this] { if (h_.unasked) h_.unasked(); }; // Windows and Linux take them for a short time, whoever is here
  o.uuid = Outbox::uuid;
  o.log = p_.log;
  o.readable = [](const std::string &b) {
    const auto s = pictureSize(b);
    return s && s->first > 0 && s->second > 0 && double(s->first) * s->second <= kPhoto;
  };
  o.copy = [this](const std::string &b) { copy(b); };
  o.open = [this](const std::string &file, bool with) {
    if (with && kWin && Program::alone({"rundll32.exe", "shell32.dll,OpenAs_RunDLL", file})) return;
    p_.window.send("open", Json{{"path", file}});
  };
  std::error_code e;
  o.temp = fs::temp_directory_path(e).u8string();
  if (!kMac || p_.to) o.audio = [this](PhoneHub::AudioHooks x) -> std::unique_ptr<PhoneHub::Audio> { return appCallAudio(p_, std::move(x), false, nullptr, no_); };
  o.sound = [this] { return h_.sound([this] { hub_->changed(); }); };
  o.adb = h_.adb, o.shell = h_.shell;
  o.btSettings = h_.bluetooth;
  o.files = [this](const std::vector<std::string> &l, const std::string &batch) {
    h_.files(l, batch, [this, alive = std::weak_ptr<bool>(alive_)](bool ok) { // looked at on another thread
      if (!ok && alive.lock()) h_.page(Json{{"t", "fs.done"}, {"ok", false}, {"error", "Nothing to send"}});
    });
    return true;
  };
  o.choose = [this](std::function<void(std::vector<std::string>)> then) { // files only: with folders too it picks only folders here
    p_.window.call("dialog", Json{{"kind", "open"}, {"win", h_.window()}, {"title", ""}, {"at", ""}, {"button", ""}, {"props", kMac ? Json(Json::List{"openFile", "openDirectory", "multiSelections"}) : Json(Json::List{"openFile", "multiSelections"})}, {"filters", Json::List{}}}, [then = std::move(then)](const Json &l) {
      std::vector<std::string> files;
      for (const Json &f : l.list()) if (f.kind() == Json::String) files.push_back(f.s());
      then(std::move(files));
    });
  };
  if (kMac) o.share = [this](const std::string &file, const std::string &) { p_.window.send("share", Json{{"win", h_.window()}, {"paths", Json::List{file}}}); };
  if (kWin) o.share = [this](const std::string &file, const std::string &title) { p_.helper.send("share", Json{{"paths", Json::List{file}}, {"title", title}}); };
  o.out = [this] { return out(); };
  o.backup = [this] { return photos(); }, o.contacts = [this] { return contacts(); };
  o.backupOn = [f = file("photo-backup.json")] { return PhotoBackup::on(f); };
  o.contactsOn = [f = file("contacts-backup.json")] { return ContactsBackup::on(f); };
  hub_ = std::make_unique<PhoneHub>(p_.loop, s_, std::move(o), kLimit);
  if (fs::exists(p_.data / "phonenet-proxy.json", e)) parts(); // the system's proxy is still ours: it's put back
}
AppPhone::~AppPhone() {
  alive_.reset();
  trays_.clear(); // their copies go now
  hub_.reset(); // its parts end with it, and still ask the rest
}

// ---- its parts ----

void AppPhone::parts() {
  if (std::exchange(parts_, true)) return;
  const auto peer = [this] { return here_; };
  const auto ble = [this] { return this->ble(); };
  const auto address = [this] { const auto c = p_.peer(); return c ? c->address : std::string(); };
  const auto change = [this] { changed(); };
  const auto keep = [this](const char *k) { return [this, k](bool on) { s_.set(k, on), p_.keep("hub", s_); }; };
  FolderShare::Hooks f;
  f.peer = peer, f.ble = ble, f.address = address, f.change = change, f.send = p_.tell, f.log = p_.log;
  f.settings = p_.settings;
  f.set = [this](const Json &v) { for (const auto &[k, x] : v.map()) s_.set(k, x); p_.keep("hub", s_); };
  f.adb = h_.run, f.cable = h_.serial, f.wifi = h_.wifi;
  f.choose = [this](std::function<void(const std::string &)> then) { folder(std::move(then)); };
  f.tls = [this] { return std::pair{h_.key, h_.cert}; };
  const char *const home = std::getenv(kWin ? "USERPROFILE" : "HOME");
  f.home = home ? home : "", f.fallback = (fs::u8path(f.home) / "MacShare").u8string(), f.computer = h_.computer;
  Tether::Hooks t;
  t.peer = peer, t.change = change, t.send = p_.tell, t.log = p_.log;
  t.on = [this] { return s_["tether"].yes(); }, t.set = keep("tether");
  t.cable = h_.cable, t.adb = h_.run;
  PhoneNet::Hooks n;
  n.peer = peer, n.ble = ble, n.address = address, n.change = change, n.send = p_.tell, n.log = p_.log;
  n.on = [this] { return s_["phoneNet"].yes(); }, n.set = keep("phoneNet");
  n.file = file("phonenet-proxy.json");
  std::unique_ptr<SysProxy> proxy;
  if (kWin) proxy = SysProxy::windows([this](const std::string &cmd, Json args, std::function<void(const std::string &, const Json &)> done) { p_.helper.request(cmd, std::move(args), std::move(done), 8000); });
  else if (!kMac) {
    const char *const desk = std::getenv("XDG_CURRENT_DESKTOP");
    proxy = SysProxy::gnome(&p_.loop, desk ? desk : "");
  }
  hub_->parts(std::make_unique<FolderShare>(p_.loop, &p_.loop, systemMounter(p_.loop), std::move(f)), std::make_unique<Tether>(p_.loop, &p_.loop, std::move(t)),
              std::make_unique<PhoneNet>(p_.loop, &p_.loop, std::move(proxy), std::move(n)));
}

void AppPhone::act(const Json &r) {
  if (r["do"].is("out") && r["a"].is("up")) ups_++;
  if (r["do"].is("share") || r["do"].is("tether") || r["do"].is("phonenet")) parts();
  hub_->act(r);
}

void AppPhone::folder(std::function<void(const std::string &)> then) {
  p_.window.call("dialog", Json{{"kind", "open"}, {"win", h_.window()}, {"title", ""}, {"at", ""}, {"button", ""}, {"props", Json::List{"openDirectory", "createDirectory"}}, {"filters", Json::List{}}},
    [then = std::move(then), alive = std::weak_ptr<bool>(alive_)](const Json &l) { if (alive.lock()) then(l.at(0).s()); });
}

std::unique_ptr<PhoneHub::Backup> AppPhone::photos() {
  PhotoBackup::Hooks b;
  b.peer = [this] { return here_; }, b.ble = [this] { return ble(); };
  b.can = [this] { return s_["media"].yes() && hub_->state()["media"]["backup"].yes(); };
  b.send = p_.tell, b.policy = [this] { hub_->policy(); }, b.change = [this] { changed(); };
  b.uuid = Outbox::uuid, b.log = p_.log, b.busy = h_.busy;
  b.expect = [this](const std::string &batch, const std::string &dir, std::function<void(bool, const std::vector<std::string> &)> done) { expect(batch, dir, std::move(done)); };
  b.trash = [this](const std::string &f, std::function<void(const std::string &)> done) {
    p_.window.call("trash", Json{{"path", f}}, [done = std::move(done), alive = std::weak_ptr<bool>(alive_)](const Json &ok) { if (alive.lock()) done(ok.yes() ? "" : "It couldn’t go to the Trash"); });
  };
  b.choose = [this](std::function<void(const std::string &)> then) { folder(std::move(then)); };
  b.reveal = [this](const std::string &dir) { p_.window.send("open", Json{{"path", dir}}); };
  b.file = file("photo-backup.json"), b.pictures = p_.window.ask("folder", Json{{"name", "pictures"}}).s();
  return std::make_unique<PhotoBackup>(p_.loop, &p_.loop, std::move(b));
}

std::unique_ptr<PhoneHub::Backup> AppPhone::contacts() {
  ContactsBackup::Hooks b;
  b.peer = [this] { return here_; }, b.ble = [this] { return ble(); };
  b.state = [this] { return hub_->state()["contacts"]; };
  b.send = p_.tell, b.change = [this] { changed(); }, b.ref = [] { return randomHex(8); }, b.log = p_.log;
  b.choose = [this](std::function<void(const std::string &)> then) { folder(std::move(then)); };
  b.reveal = [this](const std::string &f) { p_.window.send("reveal", Json{{"path", f}}); };
  b.file = file("contacts-backup.json"), b.documents = p_.window.ask("folder", Json{{"name", "documents"}}).s();
  return std::make_unique<ContactsBackup>(p_.loop, &p_.loop, std::move(b));
}

// Into a folder of ours, whatever else comes, and nothing is said of them.
void AppPhone::expect(const std::string &batch, const std::string &dir, std::function<void(bool, const std::vector<std::string> &)> done) {
  Receive::Expect e;
  e.dir = dir, e.quiet = e.backup = true;
  e.on = [done = std::move(done)](const Receive::Ended &x) { done(x.ok, x.placed); };
  h_.expect(batch, e);
}

// The phone, and the files that come quietly.
template <class H> void AppPhone::common(H &o) {
  o.peer = [this] { return here_; }, o.ble = [this] { return ble(); };
  o.on = [this](const char *what) { return s_[what].yes(); };
  o.state = [this] { return hub_ ? hub_->state() : Json(); };
  o.send = p_.tell, o.uuid = Outbox::uuid;
  o.expect = [this](const std::string &batch, const std::string &dir, std::function<void(bool, const std::vector<std::string> &)> done) { expect(batch, dir, std::move(done)); };
  o.progress = h_.progress, o.stopBatch = h_.stopBatch;
}

std::weak_ptr<AppPhone::Tray> AppPhone::tray(Tray::Window w) {
  const auto t = std::make_shared<Tray>();
  const std::weak_ptr<Tray> me = t;
  PhoneTray::Hooks o;
  common(o);
  std::error_code e;
  o.root = (fs::temp_directory_path(e) / "TwinDesk Tray").u8string();
  o.recent = [this, device = w.device] { return h_.recent(device()); };
  o.show = [me, show = std::move(w.show)](const Json &m) { if (const auto x = me.lock(); x && !x->shut_) show(m); };
  o.drag = [this, me, id = std::move(w.id)](const std::string &file, const std::string &thumb) {
    const auto x = me.lock();
    if (x) drag({file}, thumb, id(), [me, up = x->ups_] { const auto y = me.lock(); return y && !y->shut_ && y->ups_ == up; });
  };
  o.act = [this](const Json &r) { act(r); };
  o.device = std::move(w.device), o.adb = std::move(w.adb), o.pull = std::move(w.pull);
  o.tap = [this](std::function<bool(const Json &)> fn) { return hub_->tap(std::move(fn)); };
  o.untap = [this](int n) { if (hub_) hub_->untap(n); };
  o.number = [] { return int(1e9 + double(std::stoul(randomHex(4), nullptr, 16)) / 4294967296.0 * 1e9); };
  o.gone = [this, me] {
    p_.loop.post([this, me, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) trays_.erase(std::remove(trays_.begin(), trays_.end(), me.lock()), trays_.end()); });
  };
  t->it_ = std::make_unique<PhoneTray>(p_.loop, &p_.loop, std::move(o));
  trays_.push_back(t);
  return t;
}

// Dragged off Photos or Phone Files, and videos played there.
std::unique_ptr<PhoneHub::Out> AppPhone::out() {
  PhoneOut::Hooks o;
  common(o);
  std::error_code e;
  o.root = (fs::temp_directory_path(e) / "TwinDesk Pages").u8string(); // its name is known to ui-pfiles.js too
  o.data = h_.page;
  o.drag = [this](const std::vector<std::string> &files, const std::string &thumb) { drag(files, thumb, h_.window(), [this, up = ups_] { return up == ups_; }); };
  o.open = [this](const std::string &f) { p_.window.send("open", Json{{"path", f}}); };
  o.tap = [this](std::function<bool(const Json &)> fn) { return hub_->tap(std::move(fn)); };
  return std::make_unique<PhoneOut>(p_.loop, &p_.loop, std::move(o));
}

// With the item's own small picture, else the plain one: 64 wide.
void AppPhone::drag(const std::vector<std::string> &files, const std::string &thumb, int window, std::function<bool()> still) {
  Json from;
  std::pair<int, int> size{0, 0};
  const auto look = [&size](std::string_view b) { size = pictureSize(b).value_or(std::pair{0, 0}); };
  for (const char *k : {"jpeg", "png", "webp"}) {
    const std::string head = "data:image/" + std::string(k) + ";base64,";
    if (thumb.size() >= 4000000 || thumb.rfind(head, 0) != 0) continue;
    const std::string b = thumb.substr(head.size());
    from = Json{{"data", b}}, look(js::unbase64(b));
  }
  if (size.first < 1 || size.second < 1 || double(size.first) * size.second > kPhoto) {
    const fs::path plain = p_.app / "assets" / "sidebar-icon@2x.png";
    char b[64] = "";
    std::ifstream(plain, std::ios::binary).read(b, sizeof b);
    from = Json{{"path", plain.u8string()}}, look(std::string_view(b, sizeof b));
  }
  Json::List ops;
  if (size.first > 0) ops.push_back(Json{{"resize", Json::List{64, std::max(1, int(std::lround(64.0 * size.second / size.first)))}}});
  from.set("ops", std::move(ops));
  from.set("out", "png");
  Json list = Json::List{};
  for (const auto &f : files) list.push(f);
  p_.window.call("image", from, [this, list, window, still = std::move(still), alive = std::weak_ptr<bool>(alive_)](const Json &png) {
    if (alive.lock() && still()) p_.window.send("win.drag", Json{{"id", window}, {"files", list}, {"icon", png.s()}});
  });
}

std::optional<PhoneHub::Peer> AppPhone::peer() const { return here_; }

void AppPhone::welcome() {
  const auto c = p_.peer();
  if (!c) return;
  const PhoneHub::Peer p{c->deviceId, c->name, c->os, ++session_};
  if (p.phone()) here_ = p, parts(), hub_->client(p);
}
void AppPhone::closed() {
  if (const auto was = std::exchange(here_, std::nullopt)) hub_->closed(*was);
}
bool AppPhone::ours(const std::string &t) {
  return std::any_of(std::begin(kOurs), std::end(kOurs), [&](const char *w) { return t.rfind(w, 0) == 0; });
}
void AppPhone::message(const Json &m) {
  if (here_) hub_->message(m, *here_);
}

// The call's window: not while an iPhone's call has it, and none for one the phone keeps silent.
void AppPhone::popup() {
  if (!hub_ || (!hub_->call() && h_.taken())) return;
  if (!window_.open() && (!hub_->call() || hub_->quietCall())) return;
  AppCallWin::From f;
  f.view = [this] { return hub_->view(); }, f.act = [this](const Json &r) { hub_->act(r); };
  f.page = "calls", f.quiet = [this] { return hub_->quietCall(); };
  window_.update(f);
}

// The window's program reads it: a JPEG or WebP becomes a PNG there.
void AppPhone::copy(const std::string &bytes) {
  p_.window.call("image", Json{{"data", js::base64(bytes)}, {"ops", Json::List{}}, {"out", "png"}}, [this, alive = std::weak_ptr<bool>(alive_)](const Json &png) {
    if (!alive.lock()) return;
    if (png.s().empty()) return p_.log("[hub] the picture couldn't be read");
    board_.decode(std::make_shared<const std::string>(js::unbase64(png.s())), [this, alive](Board::Look l) { if (alive.lock() && l) board_.putPicture(std::move(l), [](bool) {}); });
  });
}

bool AppPhone::waits(const std::string &name, const std::function<void(const Json &)> &answer) {
  if (name != "textBackup") return false; // Messages › Back up texts and calls
  hub_->textBackup([this](std::function<void(const std::string &)> then) {
    char day[16] = "";
    const std::time_t now = std::time(nullptr);
    std::strftime(day, sizeof day, "%Y-%m-%d", std::gmtime(&now));
    const std::string folder = p_.window.ask("folder", Json{{"name", "documents"}}).s();
    p_.window.call("dialog", Json{{"kind", "save"}, {"win", h_.window()}, {"title", ""}, {"at", (fs::u8path(folder) / ("TwinDesk texts and calls " + std::string(day) + ".json")).u8string()}, {"button", ""},
      {"props", Json::List{}}, {"filters", Json::List{Json{{"name", "JSON"}, {"extensions", Json::List{"json"}}}}}}, [then = std::move(then)](const Json &l) { then(l.at(0).s()); });
  }, put, answer);
  return true;
}

} // namespace td
