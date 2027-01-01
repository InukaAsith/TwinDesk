// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "meshdebug.h"
#include "jstext.h"

namespace td {

namespace {
constexpr double kHigh = 512 * 1024; // queued on a socket: the next one waits
constexpr int kHops = 4;
constexpr size_t kSeen = 200;
constexpr int kBack = 60000, kNoAnswer = 10000, kRetry = 120000, kLimit = 60000, kRunLimit = 130000;
constexpr size_t kBle = 64 * 1024; // what may go through Bluetooth in one answer
constexpr double kScan = 16 * 1024 * 1024; // a search reads that much of a file at most
constexpr size_t kMost = 16 * 1024 * 1024; // an answer's bytes
constexpr size_t kPieceIn = (MeshDebug::kPiece + 2) / 3 * 4; // a put's, as base64

bool command(const std::string &op) { return op == "run" || op == "put" || op == "update"; } // only while Allow any command is on there

// What's asked is plain data, capped: texts to 4 KB, at most 20 keys, lists of 20 short texts.
Json clean(const Json &a) {
  Json o{std::initializer_list<std::pair<std::string, Json>>{}};
  size_t n = 0;
  for (const auto &[k, v] : a.map()) {
    if (++n > 20) break;
    if (v.kind() == Json::String) o.set(k, js::cut(v.s(), 4096));
    else if (v.kind() == Json::Number || v.kind() == Json::Bool) o.set(k, v);
    else if (v.kind() == Json::Array) {
      Json::List l;
      for (size_t i = 0; i < std::min<size_t>(20, v.list().size()); i++) if (v.at(i).kind() == Json::String) l.push_back(js::cut(v.at(i).s(), 64));
      o.set(k, l);
    }
  }
  return o;
}
std::string base36(int n) {
  std::string o;
  do o.insert(o.begin(), "0123456789abcdefghijklmnopqrstuvwxyz"[n % 36]); while (n /= 36);
  return o;
}
DebugAnswer error(const std::string &e) { return {{}, "", e}; }
Json response(const std::string &req, const std::string &from, const std::string &to) {
  return Json{{"t", "dbg.res"}, {"req", req}, {"from", from}, {"to", to}, {"part", 0}, {"more", false}};
}
} // namespace

const std::vector<std::string> &MeshDebug::ops() {
  static const std::vector<std::string> all{"hello", "status", "verbose", "files", "log", "shot", "diag", "run", "restart", "put", "update"};
  return all;
}
static bool known(const Json &op) { return op.kind() == Json::String && std::find(MeshDebug::ops().begin(), MeshDebug::ops().end(), op.s()) != MeshDebug::ops().end(); }

MeshDebug::MeshDebug(Clock &clock, std::string self, DebugTools &local, Hooks h) : clock_(clock), self_(std::move(self)), local_(local), on_(std::move(h)) {}
MeshDebug::~MeshDebug() {
  *alive_ = false;
  for (auto &p : pending_) clock_.cancel(p.second.first), clock_.cancel(p.second.all);
  for (auto &q : queues_) clock_.cancel(q.second.timer);
}

void MeshDebug::message(const Json &m, const std::string &from) {
  if (m["t"].is("dbg.req")) asked(m, from);
  else if (m["t"].is("dbg.res")) answered(m, from);
}

// ---- asking ----

void MeshDebug::ask(const std::string &to, const std::string &op, const Json &args, DebugDone done, const std::string *bin) {
  if (!known(op)) return done(error("unknown op"));
  if (bin && (op != "put" || bin->size() > kPiece)) return done(error("bad piece"));
  DebugTools *ours = to == self_ ? &local_ : on_.phone ? on_.phone(to) : nullptr;
  if (ours) return act(op, clean(args), true, false, true, bin, *ours, std::move(done)); // the Debug tab's own device, or a phone connected here
  const auto quiet = silent_.find(to);
  if (quiet != silent_.end() && op != "hello" && clock_.now() - quiet->second < kRetry) return done(error("no answer"));
  const std::string hop = on_.route(to);
  if (hop.empty()) return done(error("unreachable"));
  const std::string req = js::cut(self_, 8) + "-" + base36(++n_) + "-" + on_.chance();
  Pending &p = pending_[req];
  p.to = to, p.op = op, p.done = std::move(done);
  p.first = clock_.after(kNoAnswer, [this, req, to] {
    if (pending_[req].got) return;
    if (heard_.count(to)) return finish(req, error("timeout")); // it debugs: a slow answer isn't an older app
    silent_[to] = clock_.now();
    finish(req, error("no answer"));
  });
  p.all = clock_.after(op == "run" || op == "update" ? kRunLimit : kLimit, [this, req] { finish(req, error("timeout")); });
  if (bin && on_.ble(hop)) return finish(req, error("bluetooth"));
  Json m{{"t", "dbg.req"}, {"req", req}, {"from", self_}, {"to", to}, {"hops", 0}, {"op", op}, {"args", clean(args)}};
  if (bin) return m.set("bin", js::base64(*bin)), queue(hop, std::move(m)); // a piece waits its turn behind what's queued there
  if (!on_.send(hop, m)) finish(req, error("unreachable"));
}

bool MeshDebug::answers(const std::string &id) const {
  const auto at = silent_.find(id);
  return at == silent_.end() || clock_.now() - at->second >= kRetry;
}

void MeshDebug::finish(const std::string &req, DebugAnswer a) {
  const auto it = pending_.find(req);
  if (it == pending_.end()) return;
  Pending p = std::move(it->second);
  pending_.erase(it);
  clock_.cancel(p.first), clock_.cancel(p.all);
  if (on_.asked) on_.asked({double(clock_.now()), "", p.to, p.op, a.error.empty(), a.error});
  p.done(std::move(a));
}

void MeshDebug::answered(const Json &m, const std::string &sender) {
  if (m["req"].kind() != Json::String) return;
  if (!m["to"].is(self_.c_str())) return pass(m, sender, true);
  const std::string req = m["req"].s();
  const auto it = pending_.find(req);
  if (it == pending_.end() || !m["from"].is(it->second.to.c_str())) return; // not ours, or late
  Pending &p = it->second;
  p.got = true;
  silent_.erase(p.to), heard_.insert(p.to);
  if (js::truthy(m["error"])) return finish(req, error(js::cut(js::str(m["error"]), 200)));
  if (m["part"].is(0) && m.has("data")) p.data = m["data"];
  if (m["bin"].kind() == Json::String && !m["bin"].s().empty()) {
    p.bin += js::unbase64(m["bin"].s());
    if (p.bin.size() > kMost) return finish(req, error("too big"));
  }
  if (!js::truthy(m["more"])) finish(req, {std::move(p.data), std::move(p.bin), ""});
}

// ---- passing on ----

void MeshDebug::asked(const Json &m, const std::string &sender) {
  if (m["req"].kind() != Json::String || m["from"].kind() != Json::String || m["to"].kind() != Json::String) return;
  const std::string key = m["from"].s() + ":" + m["req"].s();
  if (std::find(seen_.begin(), seen_.end(), key) != seen_.end()) return;
  seen_.push_back(key);
  if (seen_.size() > kSeen) seen_.pop_front();
  if (m["to"].is(self_.c_str())) return serve(m, sender, nullptr);
  if (DebugTools *ours = on_.phone ? on_.phone(m["to"].s()) : nullptr) return serve(m, sender, ours);
  pass(m, sender, false);
}

// A request, or an answer, for another device.
void MeshDebug::pass(Json m, const std::string &sender, bool answer) {
  const std::string key = js::str(answer ? m["to"] : m["from"]) + ":" + m["req"].s();
  const auto back = [&](const char *e) {
    Json x = response(m["req"].s(), m["to"].s(), m["from"].s());
    x.set("error", e);
    queue(sender, std::move(x));
  };
  const size_t bin = m["bin"].kind() == Json::String ? m["bin"].s().size() : 0;
  std::string next;
  if (answer) {
    const auto b = back_.find(key);
    if (b == back_.end() || clock_.now() - b->second.second > kBack) return;
    next = b->second.first;
    if (!js::truthy(m["more"])) back_.erase(b);
    if (on_.ble(next) && bin > kBle) { // the piece itself decides
      Json x = response(m["req"].s(), js::str(m["from"]), js::str(m["to"]));
      x.set("part", m["part"]), x.set("error", "bluetooth");
      return queue(next, std::move(x));
    }
    return queue(next, std::move(m));
  }
  const double hops = js::number(m["hops"]);
  if (hops >= kHops) return;
  next = on_.route(m["to"].s());
  if (next.empty() || next == sender) return back("unreachable");
  for (auto b = back_.begin(); b != back_.end();) b = clock_.now() - b->second.second > kBack ? back_.erase(b) : std::next(b);
  back_[key] = {sender, clock_.now()};
  m.set("hops", hops + 1);
  const std::string line = on_.name(m["from"].s()) + "→" + on_.name(m["to"].s());
  if (said_.size() < 1000 && said_.insert(line).second) on_.log("[debug] passing on " + line + " (through " + on_.name(next) + ")");
  if (m["bin"].kind() == Json::String && on_.ble(next)) return back("bluetooth"); // a put's piece: never
  queue(next, std::move(m));
}

// In order for each device, and each only while that socket has little queued.
void MeshDebug::queue(const std::string &id, Json m, std::function<void()> then) {
  Queue &q = queues_[id];
  q.out.push_back({std::move(m), 0, std::move(then)});
  if (!q.going && !q.timer) pump(id);
}
void MeshDebug::pump(const std::string &id) {
  Queue &q = queues_[id];
  q.going = true, q.timer = 0;
  while (!q.out.empty()) {
    if (q.out.front().tries < 600 && on_.queued(id) > kHigh) {
      q.out.front().tries++;
      q.going = false;
      q.timer = clock_.after(50, [this, id] { pump(id); });
      return;
    }
    const Out o = std::move(q.out.front());
    q.out.pop_front();
    on_.send(id, o.m);
    if (o.then) o.then(); // it may put the next piece here
  }
  queues_.erase(id);
}

// ---- answering ----

struct MeshDebug::Serving {
  std::string sender, req, me, to, bin, key;
  Json data;
  size_t at = 0;
  int part = 0, release = 0;
};

void MeshDebug::serve(const Json &m, const std::string &sender, DebugTools *phone) {
  const std::string me = phone ? m["to"].s() : self_, from = m["from"].s(), req = m["req"].s();
  const auto reply = [this, sender, req, me, from](const char *k, const Json &v) {
    Json x = response(req, me, from);
    x.set(k, v);
    queue(sender, std::move(x));
  };
  if (!known(m["op"])) return reply("error", "unknown op");
  const std::string op = m["op"].s();
  const auto ok = on_.allowed();
  const auto in = [&ok](const std::string &id) { return std::find(ok.begin(), ok.end(), id) != ok.end(); };
  const bool allowed = in(from) && (sender == from || in(sender));
  Entry e{double(clock_.now()), from, "", op, false, ""};
  const auto refuse = [this, reply, e](const std::string &why) {
    Entry x = e;
    x.error = why;
    if (on_.served) on_.served(x);
    reply("error", why);
  };
  // One line for each request, none for each piece of a file.
  const bool begins = m["args"].has("at") && js::number(m["args"]["at"]) == 0;
  if (op != "hello" && (op != "put" || !allowed || begins))
    on_.log("[debug] " + on_.name(from) + " asked " + op + (phone ? " of " + on_.name(m["to"].s()) : "") + (allowed ? "" : " (not let in)"));
  if (op != "hello" && !allowed) return refuse("not allowed");
  // Acknowledged now, the answer follows when it's there.
  if (op != "hello") {
    Json x = response(req, me, from);
    x.set("more", true), x.set("ack", true);
    queue(sender, std::move(x));
  }
  const bool ble = on_.ble(sender);
  if ((op == "shot" || op == "put" || op == "update") && ble) return refuse("bluetooth");
  std::string bin;
  if (op == "put") {
    if (m["bin"].kind() != Json::String || m["bin"].s().size() > kPieceIn) return refuse("bad piece");
    bin = js::unbase64(m["bin"].s());
  }
  act(op, clean(m["args"]), allowed, ble, false, op == "put" ? &bin : nullptr, phone ? *phone : local_,
    [this, alive = alive_, refuse, reply, e, sender, req, me, from, ble](DebugAnswer a) mutable {
      if (!*alive) return;
      if (!a.error.empty()) return refuse(js::cut(a.error, 200));
      e.ok = true;
      if (on_.served) on_.served(e);
      if (ble && a.bin.size() > kBle) return reply("error", "bluetooth");
      if (a.bin.size() <= kPiece) {
        Json x = response(req, me, from);
        x.set("data", a.data);
        if (!a.bin.empty()) x.set("bin", js::base64(a.bin));
        return queue(sender, std::move(x));
      }
      auto s = std::make_shared<Serving>();
      s->sender = sender, s->req = req, s->me = me, s->to = from, s->bin = std::move(a.bin), s->data = std::move(a.data), s->key = "dbg:" + req;
      on_.hold(s->key, true);
      s->release = clock_.after(kLimit, [this, key = s->key] { on_.hold(key, false); });
      pieces(s);
    });
}

void MeshDebug::pieces(std::shared_ptr<Serving> s) {
  if (s->at >= s->bin.size()) return clock_.cancel(s->release), on_.hold(s->key, false);
  const size_t end = std::min(s->bin.size(), s->at + kPiece);
  Json x = response(s->req, s->me, s->to);
  x.set("part", s->part), x.set("more", end < s->bin.size());
  if (!s->part) x.set("data", s->data);
  x.set("bin", js::base64(std::string_view(s->bin).substr(s->at, end - s->at)));
  s->at = end, s->part++;
  queue(s->sender, std::move(x), [this, s] { pieces(s); });
}

void MeshDebug::act(const std::string &op, const Json &args, bool allowed, bool ble, bool self, const std::string *bin, DebugTools &t, DebugDone done) {
  // An update begun while Allow any command was on goes on to its end, even if that turns itself off meanwhile.
  const bool begun = ((op == "put" && js::number(args["at"]) > 0) || op == "update") && t.granted(op, args);
  if (command(op) && !self && !begun && !on_.anyCommand()) return done(error("any command is off"));
  if (op == "hello") {
    return t.hello([this, alive = alive_, allowed, ble, done = std::move(done)](DebugAnswer a) {
      if (!*alive) return;
      if (!a.error.empty()) return done(std::move(a));
      Json::List all;
      for (const auto &x : ops()) all.push_back(x);
      a.data.set("ops", all), a.data.set("allowed", allowed), a.data.set("anyCommand", on_.anyCommand()), a.data.set("transport", ble ? "ble" : "ip");
      done(std::move(a));
    });
  }
  if (op == "files") {
    return t.files([done = std::move(done)](std::vector<DebugFile> l, std::string e) {
      if (!e.empty()) return done(error(e));
      Json::List all;
      for (const auto &f : l) all.push_back(Json{{"name", f.name}, {"size", f.size}});
      done({all, "", ""});
    });
  }
  if (op == "log") return logPart(args, ble, t, std::move(done));
  t.act(op, op == "status" ? Json{std::initializer_list<std::pair<std::string, Json>>{}} : args, bin ? *bin : "", std::move(done));
}

// {file, from?, len?, grep?, tail?}: a part of one of the files; grep: the lines with that text, of its last 16 MB at most.
void MeshDebug::logPart(const Json &args, bool ble, DebugTools &t, DebugDone done) {
  t.files([args, ble, &t, alive = alive_, done = std::move(done)](std::vector<DebugFile> l, std::string e) {
    if (!*alive) return;
    if (!e.empty()) return done(error(e));
    const auto f = std::find_if(l.begin(), l.end(), [&](const DebugFile &x) { return args["file"].is(x.name.c_str()); });
    if (f == l.end()) return done(error("no such log"));
    const double size = f->size, cap = double(ble ? kBle : kMost);
    const std::string grep = args["grep"].kind() == Json::String ? args["grep"].s() : "";
    const double tail = js::number(args["tail"]), want = js::number(args["len"]);
    double from, len;
    if (!grep.empty()) from = std::max(0.0, size - kScan), len = size - from;
    else if (tail > 0) len = std::min(size, tail), from = size - len;
    else from = std::min(size, std::max(0.0, js::number(args["from"]))), len = std::min(size - from, want > 0 ? want : size - from);
    from = std::floor(from), len = std::floor(std::min(len, grep.empty() ? cap : kScan));
    const auto have = [name = f->name, size, from, len, grep, cap, done](DebugAnswer a) {
      if (!a.error.empty()) return done(std::move(a));
      Json o{{"file", name}, {"size", size}, {"from", from}, {"len", grep.empty() ? double(a.bin.size()) : len}};
      if (grep.empty()) return done({o, std::move(a.bin), ""});
      const std::string needle = js::cut(grep, 200), text = js::utf8(a.bin);
      std::string out;
      int lines = 0;
      for (size_t k = 0; k <= text.size();) {
        const size_t end = std::min(text.find('\n', k), text.size());
        const std::string_view line = std::string_view(text).substr(k, end - k);
        if (line.find(needle) != line.npos) out.append(line), out += '\n', lines++;
        k = end + 1;
      }
      if (double(out.size()) > cap) out.erase(0, out.size() - size_t(cap));
      o.set("grep", needle), o.set("lines", lines);
      done({o, std::move(out), ""});
    };
    if (len <= 0) return have({});
    t.read(f->name, from, len, have);
  });
}

} // namespace td
