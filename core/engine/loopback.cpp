// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "loopback.h"
#include <algorithm>
#include <cctype>
#include <utility>

namespace td {

namespace {

const std::string NAME = "twindesk_sound", LABEL = "TwinDesk-Sound", CAP = "twindesk_cap";

bool has(const std::string &s, const std::string &what) { return s.find(what) != std::string::npos; }
std::string digits(const std::string &s, size_t at) {
  size_t end = at;
  while (end < s.size() && isdigit(uint8_t(s[end]))) end++;
  return s.substr(at, end - at);
}
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> l(1);
  for (const char c : s) if (c == '\n') l.emplace_back(); else l.back() += c;
  return l;
}

} // namespace

std::vector<Loopback::Input> Loopback::parseInputs(const std::string &text) {
  static const std::string head = "Sink Input #";
  std::vector<Input> out;
  Input *in = nullptr;
  bool pidSeen = false, moduleSeen = false; // the first of each counts
  for (const std::string &l : lines(text)) {
    if (l.compare(0, head.size(), head) == 0) {
      const std::string id = digits(l, head.size());
      in = nullptr;
      if (!id.empty()) out.emplace_back(), in = &out.back(), in->id = id, pidSeen = moduleSeen = false;
    }
    if (!in) continue;
    const size_t word = l.find_first_not_of(" \t");
    if (word != std::string::npos && l.compare(word, 13, "Owner Module:") == 0 && !moduleSeen) {
      const size_t n = l.find_first_not_of(" \t", word + 13);
      if (n != std::string::npos) in->module = digits(l, n), moduleSeen = !in->module.empty();
    }
    static const std::string pid = "application.process.id = \"";
    if (const size_t at = l.find(pid); at != std::string::npos && !pidSeen) {
      const std::string n = digits(l, at + pid.size());
      if (!n.empty() && n.size() < 10 && l.compare(at + pid.size() + n.size(), 1, "\"") == 0) in->pid = std::stoi(n), pidSeen = true;
    }
    for (const char *k : {"node.name = \"", "media.name = \"", "application.name = \"", "module-stream-restore.id = \""})
      for (size_t at = l.find(k); at != std::string::npos; at = l.find(k, at + 1)) {
        std::string v = l.substr(at + std::string(k).size());
        v = v.substr(0, v.find('"'));
        std::transform(v.begin(), v.end(), v.begin(), [](char c) { return char(tolower(uint8_t(c))); });
        if (has(v, "loopback") || v == "twindesk on a chosen speaker") in->loop = true; // the second is tdsound's: it stays where it was put
      }
  }
  return out;
}

// Where a stream goes: TwinDesk's to the speakers, our loopback's stays, every other app's into ours.
std::string Loopback::whereTo(const Input &i, const Mods &m, const std::set<int> &pids, const std::string &speakers) {
  if (i.loop || (!i.module.empty() && (i.module == m.play || i.module == m.remap))) return "";
  if (!i.pid) return ""; // no process: a module's or the sound server's own, left where it is
  return pids.count(i.pid) ? speakers : CAP;
}

Loopback::~Loopback() {
  *alive_ = false;
  if (sub_) sub_();
}

void Loopback::pactl(const Args &a, Done done) {
  on_.pactl(a, [alive = alive_, done = std::move(done)](bool ok, const std::string &s) { if (*alive && done) done(ok, s); });
}

void Loopback::run(std::shared_ptr<std::vector<Args>> l, size_t k, Then then) {
  if (k >= l->size()) return then ? then() : void();
  pactl((*l)[k], [this, l, k, then](bool, const std::string &) { run(l, k + 1, then); });
}

void Loopback::defaultSink(Done done) {
  pactl({"get-default-sink"}, [this, done](bool ok, const std::string &s) { // pactl 15+
    if (ok && !s.empty()) return done(true, s);
    pactl({"info"}, [done](bool ok, const std::string &s) { // older pactl
      if (!ok) return done(false, s);
      static const std::string head = "Default Sink:";
      for (const std::string &l : lines(s)) if (l.compare(0, head.size(), head) == 0) {
        const size_t from = l.find_first_not_of(" \t\r", head.size()), to = l.find_last_not_of(" \t\r");
        if (from != std::string::npos) return done(true, l.substr(from, to + 1 - from));
      }
      done(false, "No sound output found");
    });
  });
}

// Modules left behind by a crash (ours by their names).
void Loopback::unloadStale(Then then) {
  pactl({"list", "short", "modules"}, [this, then](bool ok, const std::string &s) {
    std::vector<Args> l;
    // The remap and the loopback first, then the sink they hang off.
    for (const bool sink : {false, true})
      for (const std::string &x : lines(ok ? s : "")) if (sink ? has(x, "sink_name=" + CAP) : has(x, "source_name=" + NAME) || has(x, "source=" + CAP + ".monitor")) l.push_back({"unload-module", x.substr(0, x.find('\t'))});
    run(std::move(l), then);
  });
}

void Loopback::sortInputs(const std::string &only, Then then) {
  const auto m = mods_;
  if (!m) return then ? then() : void();
  const auto pids = on_.pids();
  pactl({"list", "sink-inputs"}, [this, m, pids, only, then](bool ok, const std::string &s) {
    const auto l = std::make_shared<std::vector<Input>>(parseInputs(ok ? s : ""));
    const auto next = std::make_shared<std::function<void(size_t)>>();
    *next = [this, m, pids, only, then, l, weak = std::weak_ptr<std::function<void(size_t)>>(next)](size_t k) {
      const auto self = weak.lock();
      for (; k < l->size(); k++) {
        const Input &i = (*l)[k];
        if (!only.empty() && i.id != only) continue;
        const std::string to = whereTo(i, *m, pids, real_);
        if (!to.empty() && mods_ == m) return pactl({"move-sink-input", i.id, to}, [self, k](bool, const std::string &) { (*self)(k + 1); });
      }
      if (then) then();
    };
    (*next)(0);
  });
}

void Loopback::loadPlay(Then then) {
  if (!mods_ || mute_ || !mods_->play.empty()) return then ? then() : void();
  pactl({"load-module", "module-loopback", "source=" + CAP + ".monitor", "sink=" + real_, "latency_msec=20", "source_dont_move=true", "sink_dont_move=true"}, [this, m = mods_, then](bool ok, const std::string &s) {
    if (!ok && on_.log) on_.log("[sound] speakers loopback: " + s);
    m->play = ok ? s : "";
    if (then) then();
  });
}

void Loopback::unloadPlay(Then then) {
  if (!mods_ || mods_->play.empty()) return then ? then() : void();
  run({Args{"unload-module", std::exchange(mods_->play, std::string())}}, std::move(then));
}

void Loopback::load() {
  loading_ = true;
  unloadStale([this] {
    defaultSink([this](bool ok, const std::string &s) {
      if (!ok) return loaded(false, s);
      real_ = s;
      const auto go = [this] {
        mods_ = std::make_shared<Mods>();
        pactl({"load-module", "module-null-sink", "sink_name=" + CAP, "sink_properties=device.description=TwinDesk-Capture"}, [this](bool ok, const std::string &s) {
          if (!ok) return loaded(false, s);
          mods_->cap = s;
          pactl({"load-module", "module-remap-source", "master=" + CAP + ".monitor", "source_name=" + NAME, "source_properties=device.description=" + LABEL}, [this](bool ok, const std::string &s) {
            if (!ok) return loaded(false, s);
            mods_->remap = s;
            // WirePlumber restores a mute it remembers for this source (muted once in the volume applet, where it shows like a
            // microphone): it would send silence to every device, with nothing to say why.
            run({Args{"set-source-mute", NAME, "0"}}, [this] {
              loadPlay([this] {
                pactl({"set-default-sink", CAP}, [this](bool ok, const std::string &s) {
                  if (!ok) return loaded(false, s);
                  sortInputs("", [this] { watch(), loaded(true, LABEL); });
                });
              });
            });
          });
        });
      };
      if (real_ != CAP) return go();
      defaultSink([this, go](bool ok, const std::string &s) { // a stale default, gone with its module
        if (!ok) return loaded(false, s);
        real_ = s, go();
      });
    });
  });
}

void Loopback::loaded(bool ok, const std::string &said) {
  loading_ = false;
  const auto l = std::exchange(waiting_, {});
  if (!ok) users_ = std::max(0, users_ - int(l.size()));
  if (!users_) unload(); // it failed, or nobody wants it any more
  const auto alive = alive_;
  for (const auto &f : l) if (*alive) f(ok, said);
}

// New streams the right way; a new default output picked by the person becomes the speakers.
void Loopback::watch() {
  sub_ = on_.subscribe([this, alive = alive_](const std::string &l) {
    if (!*alive) return;
    static const std::string head = "Event 'new' on sink-input #";
    const size_t at = l.find(head);
    if (const std::string n = at == std::string::npos ? "" : digits(l, at + head.size()); !n.empty()) sortInputs(n, nullptr);
    else if (has(l, "Event 'change' on server")) followDefault();
  });
}

void Loopback::followDefault() {
  if (!mods_) return;
  defaultSink([this](bool ok, const std::string &d) {
    if (!ok || d.empty() || d == CAP || !mods_) return;
    real_ = d; // picked in the desktop's sound settings: those are the speakers now
    unloadPlay([this] {
      loadPlay([this] {
        if (mods_) run({Args{"set-default-sink", CAP}}, [this] { sortInputs("", nullptr); });
      });
    });
  });
}

void Loopback::acquire(Done done) {
  users_++;
  if (mods_ && !loading_) return on_.later([done, alive = alive_] { if (*alive) done(true, LABEL); });
  waiting_.push_back(std::move(done));
  if (!loading_ && !unloading_) load();
}

void Loopback::release() {
  if (!users_) return;
  if (!--users_ && !loading_) unload(); // while it loads: when that's done
}

void Loopback::unload() {
  const auto m = std::exchange(mods_, nullptr);
  if (!m) return;
  unloading_ = true;
  if (sub_) std::exchange(sub_, nullptr)();
  const std::string speakers = real_;
  run({Args{"set-default-sink", speakers}}, [this, m, speakers] {
    // Every app's stream back on the speakers before ours go.
    pactl({"list", "sink-inputs"}, [this, m, speakers](bool ok, const std::string &s) {
      std::vector<Args> l;
      for (const Input &i : parseInputs(ok ? s : "")) if (!i.loop && i.module != m->play && i.module != m->remap) l.push_back({"move-sink-input", i.id, speakers});
      run(std::move(l), [this, m] {
        std::vector<Args> l;
        for (const auto &idx : {m->play, m->remap, m->cap}) if (!idx.empty()) l.push_back({"unload-module", idx});
        run(std::move(l), [this] {
          unloading_ = false;
          if (!waiting_.empty()) load();
        });
      });
    });
  });
}

void Loopback::setMute(bool on) {
  mute_ = on;
  if (!mods_ || loading_) return;
  if (mute_) unloadPlay(nullptr);
  else loadPlay(nullptr);
}

void Loopback::shutdown() {
  users_ = 0;
  const auto m = std::exchange(mods_, nullptr);
  if (sub_) std::exchange(sub_, nullptr)();
  if (!m) return;
  if (!real_.empty()) on_.pactl({"set-default-sink", real_}, nullptr);
  for (const auto &idx : {m->play, m->remap, m->cap}) if (!idx.empty()) on_.pactl({"unload-module", idx}, nullptr);
}

} // namespace td
