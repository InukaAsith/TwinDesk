// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "peerlogs.h"
#include "applog.h"
#include "disk.h"
#include "jstext.h"
#include <cerrno>
#include <fstream>

namespace td {

namespace fs = std::filesystem;

namespace {
constexpr int64_t kChunk = 128 * 1024; // in one log.data
constexpr int64_t kInitial = 1024 * 1024; // the first copy of a device's log: its last MB
constexpr int64_t kKeep = 10 * 1024 * 1024; // a copy here goes to .1.log past this
constexpr int kTick = 30000, kRetry = 120000; // retry: one that never answered (an older TwinDesk)
constexpr int kCrashEvery = 10;

int64_t sizeOf(const fs::path &p) {
  std::error_code e;
  const auto n = fs::file_size(p, e);
  return e ? -1 : int64_t(n);
}
int put(const fs::path &f, const std::string &b, bool over = false) { // 0, or errno
  errno = 0;
  std::ofstream o(f, std::ios::binary | (over ? std::ios::trunc : std::ios::app));
  o << b;
  o.flush();
  return o ? 0 : errno ? errno : EIO;
}
int append(const fs::path &f, const std::string &b) {
  if (b.empty()) return 0;
  if (sizeOf(f) + int64_t(b.size()) > kKeep) {
    auto old = f;
    old.replace_extension(".1.log");
    std::error_code e;
    fs::rename(f, old, e);
  }
  return put(f, b);
}
} // namespace

PeerLogs::PeerLogs(Clock &clock, fs::path folder, Hooks h) : clock_(clock), dir_(std::move(folder)), on_(std::move(h)) {
  timer_ = clock_.after(kTick, [this] { tick(); });
}
PeerLogs::~PeerLogs() { *alive_ = false, clock_.cancel(timer_); }

void PeerLogs::message(const Json &m, const std::string &from) {
  if (m["t"].is("log.get")) serve(m, from);
  else if (m["t"].is("log.data")) got(m, from);
}

// ---- ours, to a device that asks ----

void PeerLogs::serve(const Json &m, const std::string &from) {
  const Json req = m["req"];
  const bool known = m.has("req");
  const auto reply = [known, req](Json x) {
    Json o{{"t", "log.data"}};
    if (known) o.set("req", req);
    for (const auto &[k, v] : x.map()) o.set(k, v);
    return o;
  };
  if (!on_.share()) return on_.send(from, reply({{"error", "off"}}));
  const std::string file = m["file"].is("crash.log") ? "crash.log" : "TwinDesk.log";
  const Json &at = m["from"];
  // As Number(from) has it, where null is none.
  const double asked = at.kind() == Json::Number || at.kind() == Json::Bool || at.kind() == Json::String ? at.kind() == Json::String && js::trim(at.s()).empty() ? 0 : at.kind() == Json::String ? [&] { size_t used = 0; const std::string t = js::trim(at.s()); const double d = js::real(t, &used); return used == t.size() ? d : -1; }() : at.num() : -1;
  on_.away([this, alive = alive_, path = dir_ / file, file, asked, from, reply]() -> std::function<void()> {
    Json x{{"file", file}, {"size", 0}, {"from", 0}, {"data", ""}, {"more", false}};
    const int64_t size = sizeOf(path);
    if (size >= 0) {
      const int64_t start = std::isfinite(asked) && asked >= 0 && asked <= double(size) ? int64_t(asked) : std::max<int64_t>(0, size - kInitial);
      std::string b(size_t(std::min(kChunk, size - start)), 0);
      std::ifstream f(path, std::ios::binary);
      f.seekg(start), f.read(b.data(), std::streamsize(b.size()));
      if (size_t(f.gcount()) != b.size()) x = Json{{"error", "it couldn’t be read"}};
      else x = Json{{"file", file}, {"size", size}, {"from", start}, {"data", js::base64(b)}, {"more", start + int64_t(b.size()) < size}};
    }
    return [this, alive, from, o = reply(x)] { if (*alive) on_.send(from, o); };
  });
}

// ---- theirs, copied here ----

void PeerLogs::tick() {
  timer_ = clock_.after(kTick, [this] { tick(); });
  if (!on_.collect()) return;
  const int64_t now = clock_.now();
  for (const auto &id : on_.connected()) {
    Peer &p = peers_[id];
    p.ticks++;
    if (p.req && now - p.at < (p.answered ? kTick : kRetry)) continue;
    ask(id, p.ticks % kCrashEvery == 0);
  }
}

void PeerLogs::ask(const std::string &id, bool crash) {
  Peer &p = peers_[id];
  p.req = ++req_, p.crash = crash, p.at = clock_.now();
  on_.send(id, {{"t", "log.get"}, {"req", p.req}, {"file", crash ? "crash.log" : "TwinDesk.log"}, {"from", crash ? Json(0) : p.next < 0 ? Json() : Json(p.next)}});
}

void PeerLogs::got(const Json &m, const std::string &id) {
  const auto it = peers_.find(id);
  if (it == peers_.end() || !it->second.req || m["req"].kind() != Json::Number || m["req"].num() != it->second.req) return; // not ours, or late
  Peer &p = it->second;
  p.req = 0, p.answered = true;
  const auto to = folder(id);
  if (js::truthy(m["error"])) {
    const std::string e = js::cut(js::str(m["error"]), 200);
    if (p.error == e) return;
    p.error = e;
    return note(id, e == "off" ? "Its log isn’t shared (its Multi-device tab)." : "It couldn’t read its log: " + e);
  }
  p.error.clear();
  const std::string data = m["data"].kind() == Json::String ? js::unbase64(m["data"].s()) : "";
  if (int64_t(data.size()) > 4 * kChunk) return; // no TwinDesk sends that
  const double from = m["from"].num(-1), size = m["size"].num();
  const bool more = js::truthy(m["more"]);
  if (p.crash) {
    on_.away([this, alive = alive_, to, data, first = m["from"].is(0), more, id]() -> std::function<void()> {
      std::error_code e;
      fs::create_directories(to, e);
      if (first) put(to / "crash.log", data, true);
      return [this, alive, more, id] { if (*alive && more && !peers_[id].req) ask(id, false); }; // only its start: crash.log is short
    });
    return;
  }
  if (!(from >= 0) || from > 1e15 || from != std::floor(from)) return;
  std::string head;
  if (p.next < 0 || from != double(p.next)) {
    char kb[40];
    snprintf(kb, sizeof kb, "%.0f", std::floor((size - from) / 1024 + 0.5));
    head = "\n---- " + AppLog::stamp(clock_.now()) + (p.next < 0 ? " copied from " + on_.name(id) + " (" + id + "), its last " : " its log was rotated or started again: from here on, its last ") + kb + " KB ----\n";
  }
  p.next = int64_t(from) + int64_t(data.size());
  on_.away([this, alive = alive_, to, both = head + data, more, id]() -> std::function<void()> {
    std::error_code e;
    fs::create_directories(to, e);
    const int bad = append(to / "TwinDesk.log", both);
    return [this, alive, more, id, bad, to] {
      if (!*alive) return;
      Peer &q = peers_[id];
      if (bad) {
        const std::string why = fileError(bad, "open");
        const std::string code = why.substr(0, why.find(':'));
        q.next = -1; // what's missing here is asked for again
        if (q.write == code) return;
        q.write = code;
        return on_.log("[peerlogs] can't keep " + on_.name(id) + "'s log in " + to.u8string() + ": " + why);
      }
      if (more && !q.req) ask(id, false); // the rest now, not in 30 s
    };
  });
}

void PeerLogs::note(const std::string &id, const std::string &text) {
  on_.away([to = folder(id), line = "\n---- " + AppLog::stamp(clock_.now()) + " " + text + " ----\n"]() -> std::function<void()> {
    std::error_code e;
    fs::create_directories(to, e);
    put(to / "TwinDesk.log", line);
    return [] {};
  });
}

// peers/<name>-<id>: the name for people, the id so that two devices with one name stay apart.
fs::path PeerLogs::folder(const std::string &id) const {
  const auto plain = [](const std::string &s) { // [^\w.-]+ → _
    std::string o;
    bool was = false;
    for (const char c : s) {
      const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '.' || c == '-';
      if (ok) o += c;
      else if (!was) o += '_';
      was = !ok;
    }
    return o;
  };
  const std::string name = plain(on_.name(id)).substr(0, 40);
  return dir_ / "peers" / fs::u8path((name.empty() ? "device" : name) + "-" + plain(js::cut(id, 8)));
}

} // namespace td
