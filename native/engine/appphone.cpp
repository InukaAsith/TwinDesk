// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appphone.h"
#include "appcallaudio.h"
#include "cliprules.h"
#include "js.h"
#include "outbox.h"
#include "program.h"
#include <algorithm>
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
constexpr const char *kOurs[] = {"hub.", "call.", "contacts", "sms.", "media.", "fs."};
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
  o.change = [this] { popup(), p_.push(); };
  o.data = h_.page;
  o.call = [this](const Json &, const Json &) { popup(); };
  o.asked = [this](const PhoneHub::Peer &) { h_.asked(); };
  o.unasked = [] {}; // Windows and Linux take them for a short time, whoever is here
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
  o.audio = [this](PhoneHub::AudioHooks x) -> std::unique_ptr<PhoneHub::Audio> { return appCallAudio(p_, std::move(x), false, nullptr, no_); };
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
    p_.window.call("dialog", Json{{"kind", "open"}, {"win", h_.window()}, {"title", ""}, {"at", ""}, {"button", ""}, {"props", Json::List{"openFile", "multiSelections"}}, {"filters", Json::List{}}}, [then = std::move(then)](const Json &l) {
      std::vector<std::string> files;
      for (const Json &f : l.list()) if (f.kind() == Json::String) files.push_back(f.s());
      then(std::move(files));
    });
  };
  if (kWin) o.share = [this](const std::string &file, const std::string &title) { p_.helper.send("share", Json{{"paths", Json::List{file}}, {"title", title}}); };
  hub_ = std::make_unique<PhoneHub>(p_.loop, s_, std::move(o), kLimit);
}
AppPhone::~AppPhone() { alive_.reset(); }

std::optional<PhoneHub::Peer> AppPhone::peer() const { return here_; }

void AppPhone::welcome() {
  const auto c = p_.peer();
  if (!c) return;
  const PhoneHub::Peer p{c->deviceId, c->name, c->os, ++session_};
  if (p.phone()) here_ = p, hub_->client(p);
}
void AppPhone::closed() {
  if (const auto was = std::exchange(here_, std::nullopt)) hub_->closed(*was);
}
bool AppPhone::message(const Json &m) {
  const std::string &t = m["t"].s();
  if (!here_ || std::none_of(std::begin(kOurs), std::end(kOurs), [&](const char *w) { return t.rfind(w, 0) == 0; })) return false;
  return hub_->message(m, *here_), true;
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
