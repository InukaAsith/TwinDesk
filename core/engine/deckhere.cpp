// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "deckhere.h"
#include "https.h"
#ifdef __linux__
#include "desktopapps.h"
#endif

namespace td {

DeckHere::DeckHere(Loop &loop, Hooks h)
    : loop_(loop), on_(std::move(h)), disk_(loop), tools_(loop),
      obs_(loop, [this] {
        const Json c = on_.get("deckObs");
        return Obs::Config{c["port"].kind() == Json::Number ? c["port"].i() : 4455, on_.unseal(c["pass"].s())};
      }),
      logs_(std::make_shared<agents::Logs>(agents::claudeDir(), agents::codexDir())),
      builds_({[&loop] { return loop.now(); }, [&loop](const std::string &url, agents::Builds::Headers head, std::function<void(int, const std::string &)> done) {
                 https::get(loop, url, std::move(head), 10000, 8 * 1024 * 1024, [done](const https::Answer &a) { done(a.status, a.body); });
               }}),
      sys_(system()), decks(words(), sys_) {}

DeckSystem::Hooks DeckHere::system() {
  DeckSystem::Hooks s;
#ifdef _WIN32
  s.platform = "win";
#elif defined(__APPLE__)
  s.platform = "mac";
#else
  s.platform = "linux";
  const char *kind = getenv("XDG_SESSION_TYPE"), *x = getenv("DISPLAY");
  s.x11 = !(kind && std::string(kind) == "wayland") && x && *x;
  s.apps = [this](Reply done) {
    disk_.run([done]() -> std::function<void()> {
      Json::List o;
      const Json apps = desktopapps::list();
      for (const Json &e : apps.list()) o.push_back(Json{{"id", e["id"]}, {"name", e["name"]}, {"icon", desktopapps::icon(e, 64)}, {"entry", e}});
      return [done, l = Json(std::move(o))] { done("", l); };
    });
  };
  s.launch = [](const Json &entry) { return desktopapps::launch(entry); };
#endif
  s.request = on_.request;
  s.press = [this](const std::vector<std::string> &codes) { return decks.press(codes); };
  s.run = [this](const std::vector<std::string> &c, int ms, Reply done) { tools_.run(c, ms, [done](const std::string &why, const std::string &out) { done(why, out); }); };
  s.which = host::which;
  s.openUrl = [this](const std::string &url, Reply done) { on_.open(url, true, std::move(done)); };
  s.openPath = [this](const std::string &path, Reply done) { on_.open(path, false, std::move(done)); };
  s.there = host::there;
  s.displays = on_.displays;
  s.now = [this] { return loop_.now(); };
  s.after = [this](int ms, std::function<void()> f) { return loop_.after(ms, std::move(f)); };
  s.thermal = host::thermal;
  s.zones = [this](auto then) { disk_.run([then]() -> std::function<void()> { return [then, z = host::zones()] { then(z); }; }); };
  s.cpu = host::cpu, s.load = host::load, s.ram = host::ram;
  return s;
}

Decks::Hooks DeckHere::words() {
  Decks::Hooks d;
#ifdef _WIN32
  d.platform = "win";
#elif defined(__APPLE__)
  d.platform = "mac";
#else
  d.platform = "linux";
#endif
  d.get = on_.get, d.set = on_.set, d.send = on_.send, d.clipboard = on_.clipboard, d.changed = on_.changed, d.seal = on_.seal;
  d.request = [this](const char *cmd, Json args, Reply done) { on_.request(cmd, std::move(args), 15000, std::move(done)); };
  d.after = [this](int ms, std::function<void()> f) { return loop_.after(ms, std::move(f)); };
  d.cancel = [this](int id) { loop_.cancel(id); };
  d.obsState = [this](Reply done) { obs_.state(std::move(done)); };
  d.obsRun = [this](const std::string &what, const std::string &name, Reply done) { obs_.run(what, name, std::move(done)); };
  d.obsClose = [this] { obs_.close(); };
  d.agents = [this](bool quota, Reply done) { looking_.emplace_back(quota, std::move(done)), look(); };
  d.build = [this](const std::string &repo, const std::string &branch, Reply done) {
    builds_.ask(repo, branch, on_.unseal(on_.get("deckGitHub").s()), [done](const Json &v) { done("", v); });
  };
  return d;
}

void DeckHere::look() {
  if (busy_ || looking_.empty()) return;
  busy_ = true;
  const bool quota = looking_[0].first;
  disk_.run([this, logs = logs_, quota, now = loop_.now(), alive = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
    return [this, quota, alive, v = logs->read(quota, now)] {
      if (alive.expired()) return;
      busy_ = false;
      std::vector<Reply> all;
      for (size_t k = 0; k < looking_.size();) {
        if (looking_[k].first != quota) k++;
        else all.push_back(std::move(looking_[k].second)), looking_.erase(looking_.begin() + ptrdiff_t(k));
      }
      for (const Reply &r : all) r("", v);
      look();
    };
  });
}

} // namespace td
