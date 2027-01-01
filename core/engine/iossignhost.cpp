// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/iossign-host.js: where the signing helper is, this feature's own settings file, and the vault for a kept copy.
//   ios-signing.json  {on, auto, days, how, which, retry, cache, keep, device, alone}: plain, nothing secret in it.
//   ios-signing.bin   the kept copy (Keep a copy, on by default while the feature is on), sealed by the system (safe.h), as Electron did.
#include "child.h"
#include "iossign.h"
#include "places.h"
#include <atomic>
#include <condition_variable>
#include <fstream>
#include <thread>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <csignal>
#include <fcntl.h>
#include <unistd.h>
#endif

namespace td {
namespace fs = std::filesystem;

namespace {
class Helper final : public IosSign::Proc {
public:
  Helper(Loop &loop, const std::string &bin, size_t line, IosSign::Said said, std::function<void()> gone) : child_(loop, {bin}, std::move(said), std::move(gone), line) {}
  ~Helper() override { // at once: Stop means stop
#ifdef _WIN32
    if (child_.pid() == Child::Pid(-1)) return;
    if (const HANDLE h = OpenProcess(PROCESS_TERMINATE, FALSE, child_.pid())) TerminateProcess(h, 1), CloseHandle(h);
#else
    if (child_.pid() > 0) ::kill(child_.pid(), SIGTERM);
#endif
  }
  void say(const Json &m) override { child_.say(m); }

private:
  Child child_;
};
std::string readAll(const fs::path &p) {
  std::ifstream f(p, std::ios::binary);
  return f ? std::string((std::istreambuf_iterator<char>(f)), {}) : "";
}
void writeSealed(const fs::path &p, const std::string &b) { // for this user only, whole or not at all
  fs::path tmp = p;
  tmp += ".tmp";
  std::error_code e;
  fs::remove(tmp, e);
#ifndef _WIN32
  const int fd = ::open(tmp.c_str(), O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC, 0600);
  if (fd < 0) return;
  ::close(fd);
#endif
  {
    std::ofstream f(tmp, std::ios::binary | std::ios::trunc);
    f << b;
    f.flush();
    if (!f) return void(fs::remove(tmp, e));
  }
  fs::rename(tmp, p, e);
}
} // namespace

// The system's answer may take as long as the person does (a keyring to unlock): a thread that does one thing after another.
class IosSignHost::Vault {
public:
  using Job = std::function<std::function<void()>(Safe &)>; // what it gives runs on the loop
  Vault(Loop &loop, std::function<Safe()> safe) : s_(std::make_shared<State>()) {
    s_->loop = &loop;
    std::thread([s = s_, safe = std::move(safe)] {
      std::optional<Safe> v;
      std::unique_lock<std::mutex> l(s->lock);
      for (;;) {
        s->wake.wait(l, [&] { return s->over || !s->jobs.empty(); });
        if (s->jobs.empty()) break;
        const Job job = std::move(s->jobs.front());
        s->jobs.pop_front();
        l.unlock();
        if (!v) v.emplace(safe());
        auto then = job(*v);
        l.lock();
        if (then && s->loop) s->loop->post(std::move(then));
      }
      s->ended = true;
      s->wake.notify_all();
    }).detach();
  }
  ~Vault() { // what's to be saved is; a question that nobody answers isn't waited for
    std::unique_lock<std::mutex> l(s_->lock);
    s_->over = true, s_->loop = nullptr;
    s_->wake.notify_all();
    s_->wake.wait_for(l, std::chrono::seconds(2), [&] { return s_->ended; });
  }
  void run(Job job) {
    const std::lock_guard<std::mutex> l(s_->lock);
    s_->jobs.push_back(std::move(job));
    s_->wake.notify_all();
  }

private:
  struct State {
    std::mutex lock;
    std::condition_variable wake;
    std::deque<Job> jobs;
    Loop *loop = nullptr;
    bool over = false, ended = false;
  };
  const std::shared_ptr<State> s_;
};

IosSignHost::IosSignHost(Loop &loop, const fs::path &settings, const fs::path &signer, std::function<Safe()> safe, Hooks h) : loop_(loop), h_(std::move(h)), disk_(loop), vault_(std::make_unique<Vault>(loop, std::move(safe))) {
  const fs::path cfgFile = settings / "ios-signing.json", vaultFile = settings / "ios-signing.bin";
  if (!Json::parse(readAll(cfgFile), cfg_) || cfg_.kind() != Json::Object) cfg_ = Json{std::initializer_list<std::pair<std::string, Json>>{}};
  // As packaged (bin/<x64|arm64>/, ios-signer/build.sh), then a developer's own build.
#ifdef _WIN32
  const char *const exe = "twindesk-ios-signer.exe";
#else
  const char *const exe = "twindesk-ios-signer";
#endif
#if defined(__aarch64__) || defined(_M_ARM64)
  const char *const arch = "arm64";
#else
  const char *const arch = "x64";
#endif
  std::error_code e;
  std::string bin;
  for (const fs::path &p : {signer / "bin" / arch / exe, signer / "target" / "release" / exe, signer / "target" / "debug" / exe}) if (bin.empty() && fs::is_regular_file(p, e)) bin = p.u8string();
  // A developer's test run (ios-signer/try.sh) left its state in a file: the iPhone's app takes it over the first time it is connected,
  // and the file goes. Never there in a packaged app.
  fs::path seedFile;
  for (const fs::path &p : {signer / ".try-state.json", settings / "ios-signing-seed.json"}) if (seedFile.empty() && fs::exists(p, e)) seedFile = p;
  Json seed;
  if (!seedFile.empty() && !Json::parse(readAll(seedFile), seed)) seed = Json();

  IosSign::Hooks o;
  o.current = h_.current, o.send = h_.send, o.nearby = h_.nearby, o.invite = h_.invite, o.usbSerials = h_.usbSerials, o.changed = h_.changed, o.log = h_.log;
  o.cfg = [this]() -> const Json & { return cfg_; };
  o.setCfg = [this, cfgFile](const Json &patch) {
    for (const auto &[k, v] : patch.map()) v.kind() == Json::Null ? cfg_.erase(k) : cfg_.set(k, v);
    places::write(cfgFile.u8string(), cfg_.text());
  };
  // Whether there can be one: a Mac and Windows always have theirs, and asking a Mac at all is a Keychain prompt, so it isn't
  // until it's used. On Linux only a real system store counts, and asking opens the login keyring.
#ifdef __linux__
  o.possible = [this](std::function<void(bool)> done) { vault_->run([done](Safe &s) { return [done, ok = s.available()] { done(ok); }; }); };
#else
  o.possible = [](const std::function<void(bool)> &done) { done(true); };
#endif
  o.exists = [vaultFile] { std::error_code e; return fs::exists(vaultFile, e); };
  o.load = [this, vaultFile](std::function<void(const std::string &)> done) {
    vault_->run([done, vaultFile](Safe &s) {
      const std::string b = readAll(vaultFile);
      return [done, text = b.empty() ? "" : s.open(b).value_or("")] { done(text); };
    });
  };
  o.save = [this, vaultFile](const std::string &text) {
    vault_->run([text, vaultFile](Safe &s) -> std::function<void()> {
      std::error_code e;
      if (text.empty()) fs::remove(vaultFile, e);
      else if (const auto b = s.seal(text)) writeSealed(vaultFile, *b);
      return nullptr;
    });
  };
  if (!bin.empty()) o.spawn = [this, bin](size_t line, IosSign::Said said, std::function<void()> gone) -> std::unique_ptr<IosSign::Proc> { return std::make_unique<Helper>(loop_, bin, line, std::move(said), std::move(gone)); };
  o.release = [this](std::function<void(const std::string &)> done) {
    Fetch::Ask a;
    a.url = "https://api.github.com/repos/InukaAsith/TwinDesk/releases/latest?_=" + std::to_string(loop_.now());
    a.headers = {{"Accept", "application/vnd.github+json"}, {"User-Agent", "TwinDesk"}, {"Cache-Control", "no-cache"}}, a.ms = 15000;
    auto f = std::make_shared<Fetch *>(nullptr);
    auto one = std::make_unique<Fetch>(loop_, a, nullptr, [this, alive = alive_, f, done](const Fetch::Answer &r) {
      Json v;
      const std::string tag = r.ok() && Json::parse(r.body, v) ? v["tag_name"].s() : "";
      loop_.post([this, alive, f] { // not while it says so
        if (*alive) for (auto i = fetches_.begin(); i != fetches_.end(); ++i) if (i->get() == *f) { fetches_.erase(i); break; }
      });
      done(tag);
    });
    *f = one.get();
    fetches_.insert(std::move(one));
  };
  o.disk = [this](std::function<std::function<void()>()> job) { disk_.run(std::move(job)); };
  // TwinDesk can't open on the device any more: said here, where it can be signed again.
  o.expired = [this](const Json &x) {
    const std::string device = x["name"] ? x["name"].s() : h_.t("your iPhone or iPad", Json());
    h_.notify(h_.t("TwinDesk has expired on {device}", Json{{"device", device}}), h_.t(x["seen"].yes() ? "Click to refresh it and your other apps from this computer. Their data stays."
      : "Connect it by cable or Wi-Fi sync, then refresh it from TwinDesk iPhone on this computer.", Json()));
  };
  if (!seedFile.empty()) o.handed = [seedFile] { std::error_code e; fs::remove(seedFile, e); };
  sign_ = std::make_unique<IosSign>(loop, std::move(o), std::move(seed), (settings / "ios-ipas").u8string());
}
IosSignHost::~IosSignHost() { *alive_ = false, sign_.reset(); }

// One action from the window ({a: 'enable'} asks first).
void IosSignHost::act(const Json &o) {
  if (o.kind() != Json::Object) return;
  if (o["a"].is("enable")) // said once more, in a dialog of its own, before anything is switched
    return h_.warn("Not recommended", "TwinDesk will sign in to Apple with your Apple ID to request development certificates and provisioning profiles for your iPhone or iPad. Apple may reject the sign-in, temporarily lock the account, or prevent it from signing apps.\n\nWe recommend AltStore for installing and refreshing TwinDesk.\n\nUse a dedicated Apple ID rather than your primary account.",
      "Turn On", [this, alive = alive_](bool yes) { if (*alive && yes) sign_->set(Json{{"on", true}}); });
  if (o["a"].is("set") && o["on"].yes()) return; // only through the dialog
  if (!o["a"].is("answer") || o["revoke"].kind() != Json::Array) return sign_->act(o);
  // Revoking a certificate: TwinDesk's own as asked; another tool's after a warning of what it stops.
  const Json serial = o["revoke"].at(0), need = sign_->need();
  if (!need["what"].is("cert") || serial.kind() != Json::String) return;
  for (const Json &c : need["certs"].list()) {
    if (!c["serial"].is(serial.s())) continue;
    const Json yes{{"revoke", Json::List{serial}}};
    if (c["ours"].yes()) return sign_->answer(yes);
    const std::string by = c["machine"] ? c["machine"].s() : c["name"] ? c["name"].s() : "another tool";
    return h_.warn("Revoke the certificate made by " + by + "?", "Apps signed with this certificate, by " + by + " or any other tool, stop launching until they are signed again with a new certificate. If " + by + " refreshes apps on this device, it has to make a new certificate the next time it runs.\n\nThis cannot be undone.",
      "Revoke", [this, alive = alive_, yes, no = sign_->needNo()](bool ok) { if (*alive && ok && sign_->needNo() == no) sign_->answer(yes); });
  }
}
// Choose an IPA… (builds that install other apps).
void IosSignHost::pickIpa() {
  h_.pick([this, alive = alive_](const std::string &file) { if (*alive && !file.empty()) sign_->setIpa(file); });
}

} // namespace td
