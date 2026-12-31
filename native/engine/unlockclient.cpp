// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "unlockclient.h"
#include "crypto.h"
#include "js.h"
#include <algorithm>

namespace td {
namespace {

constexpr int kQuietMs = 10 * 60 * 1000, kNextMs = 40000, kHiMs = 300, kMacMs = 10000, kPromptMs = 70000;
std::string str(const Json &v, size_t n = 200) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
Json none() { return Json{std::initializer_list<std::pair<std::string, Json>>{}}; }

} // namespace

bool UnlockClient::mine(const std::string &t) {
  for (const char *x : {"unlock.state", "unlock.ask", "unlock.done", "unlock.end", "unlock.enroll", "unlock.saved", "unlock.forget"}) if (t == x) return true;
  return false;
}

UnlockClient::UnlockClient(Clock &clock, Signer signer, Hooks h) : clock_(clock), signer_(std::move(signer)), h_(std::move(h)) { look(); }
UnlockClient::~UnlockClient() {
  *alive_ = false;
  clock_.cancel(timer_);
  for (const int t : timers_) clock_.cancel(t);
}
void UnlockClient::after(int ms, std::function<void()> fn) {
  const auto id = std::make_shared<int>(0);
  *id = clock_.after(ms, [this, id, fn = std::move(fn)] { timers_.erase(std::remove(timers_.begin(), timers_.end(), *id), timers_.end()), fn(); });
  timers_.push_back(*id);
}

Json UnlockClient::settings() {
  const Json &was = h_.settings()["unlocker"];
  Json u = was.kind() == Json::Object ? was : none();
  if (u["on"].kind() != Json::Bool) u.set("on", false);
  if (u["keys"].kind() != Json::Object) u.set("keys", none());
  if (u.text() != was.text()) h_.put(u);
  return u;
}
void UnlockClient::change(const std::function<void(Json &)> &fn) {
  Json u = settings();
  fn(u);
  h_.put(u);
}
std::string UnlockClient::key(const std::string &id) {
  const Json u = settings();
  const std::string &k = u["keys"][id].s();
  return unlock::keyId(k) ? k : "";
}
std::string UnlockClient::named(const std::string &id) const {
  if (const std::string n = js::cut(h_.name(id), 64); !n.empty()) return n;
  const auto t = targets_.find(id);
  return t != targets_.end() && !t->second["name"].s().empty() ? t->second["name"].s() : "the other computer";
}
bool UnlockClient::here(const std::string &id) const {
  const auto l = h_.computers();
  return std::find(l.begin(), l.end(), id) != l.end();
}

void UnlockClient::hi(const std::string &id) { h_.send(id, Json{{"t", "unlock.hi"}, {"key", settings()["on"].yes() ? key(id) : ""}}); }
void UnlockClient::welcome(const std::string &id) {
  last_ = h_.several || here(id) ? id : "";
  if (!last_.empty()) after(kHiMs, [this, id] { hi(h_.several ? id : last_); });
}
void UnlockClient::closed(const std::string &id) {
  targets_.erase(h_.several ? id : last_), last_.clear();
  push();
}

void UnlockClient::refused(const std::string &id) {
  const int64_t now = clock_.now();
  auto &l = refusals_[id];
  l.erase(std::remove_if(l.begin(), l.end(), [&](int64_t t) { return t <= now - kQuietMs; }), l.end());
  l.push_back(now);
  if (l.size() >= 3) quiet_[id] = now + kQuietMs, refusals_.erase(id);
}

void UnlockClient::took(const std::string &t, const Json &m, const std::string &from) {
  if (!here(from)) return;
  if (t == "unlock.state") {
    const Json s{{"on", js::truthy(m["on"])}, {"set", js::truthy(m["set"])}, {"locked", js::truthy(m["locked"])}, {"name", str(m["name"], 64)}, {"off", str(m["off"], 120)}, {"key", str(m["key"], 64)}};
    targets_[from] = s;
    if (s["set"].yes() && !key(from).empty() && !s["key"].s().empty() && s["key"].s() != key(from)) note_ = "Add this computer again on " + named(from);
    push();
  } else if (t == "unlock.ask") {
    asked(m, from);
  } else if (t == "unlock.done") {
    note_ = js::truthy(m["ok"]) ? "Unlocked " + named(from) : named(from) + " wasn’t unlocked: " + str(m["why"], 120);
    if (current_ == from) next();
    push();
  } else if (t == "unlock.enroll") {
    enroll(m, from);
  } else if (t == "unlock.saved") {
    const std::string k = str(m["key"], 64);
    const auto s = staged_.find(from);
    if (s == staged_.end() || s->second != k) return;
    staged_.erase(s);
    if (js::truthy(m["ok"])) {
      const std::string old = key(from);
      change([&](Json &u) { u.ref("keys").set(from, k); });
      h_.save();
      if (!old.empty() && old != k) signer_.remove(old, [] {});
      note_ = named(from) + " can now be unlocked from this computer. Key " + str(m["fp"], 24);
    } else signer_.remove(k, [] {});
    push();
  } else if (t == "unlock.forget") {
    const std::string k = str(m["key"], 64);
    if (k.empty() || k != key(from)) return;
    change([&](Json &u) { u.ref("keys").erase(from); });
    h_.save(), signer_.remove(k, [] {}), push();
  }
}

void UnlockClient::asked(const Json &m, const std::string &from) {
  const std::string nonce = str(m["nonce"], 80), k = key(from);
  const auto no = [this, nonce, from](const char *why) { h_.send(from, Json{{"t", "unlock.no"}, {"nonce", nonce}, {"why", why}}); };
  if (!settings()["on"].yes() || k.empty()) return no("off");
  const auto q = quiet_.find(from);
  if ((q != quiet_.end() && q->second > clock_.now()) || !busy_.empty()) return no("busy");
  busy_ = from;
  push();
  const std::string user = str(m["user"], 64);
  signer_.sign(k, unlock::message(user, nonce), "unlock " + named(from) + (user.empty() ? "" : " as " + user), str(m["wrapped"], 1000), [this, no, nonce, from, k, alive = alive_](const std::string &why, const Json &r) {
    if (!*alive) return;
    if (why.empty()) {
      Json o{{"t", "unlock.sign"}, {"nonce", nonce}, {"key", k}, {"sig", r["sig"]}};
      if (js::truthy(r["k"])) o.set("k", r["k"]);
      h_.send(from, o);
    } else {
      if (why == "gone") {
        note_ = "Add this computer again on " + named(from) + ": its key is gone";
        change([&](Json &u) { u.ref("keys").erase(from); });
        h_.save();
      } else refused(from);
      no(why == "cancelled" ? "declined" : "failed");
    }
    busy_.clear();
    push();
  });
}

void UnlockClient::enroll(const Json &m, const std::string &from) {
  const std::string rid = str(m["rid"], 40);
  const auto no = [this, rid, from](const std::string &why) { h_.send(from, Json{{"t", "unlock.no"}, {"rid", rid}, {"why", why}}); };
  if (!settings()["on"].yes()) return no("Turn on Unlock other computers on " + js::cut(h_.name(""), 64));
  if (!busy_.empty()) return no("Busy");
  busy_ = from;
  push();
  const std::string k = "c" + toHex(h_.random(12));
  const auto over = [this] { busy_.clear(), push(); };
  const auto failed = [this, no, over, from, k, alive = alive_](const std::string &why) {
    staged_.erase(from);
    signer_.remove(k, [this, no, over, why, alive] { // it may never have been made
      if (!*alive) return;
      no(why == "cancelled" ? "Not confirmed on " + js::cut(h_.name(""), 64) : "This computer couldn’t make a key"), over();
    });
  };
  signer_.create(k, [=, alive = alive_](const std::string &why, const std::string &pub) {
    if (!*alive) return;
    if (!why.empty()) return failed(why);
    staged_[from] = k;
    const auto sign = [=](const std::string &w, const std::string &wrapped) {
      if (!*alive) return;
      if (!w.empty()) return failed(w);
      signer_.sign(k, unlock::message(str(m["user"], 64), str(m["nonce"], 80)), "let " + named(from) + " be unlocked from this computer", "", [=](const std::string &s, const Json &r) {
        if (!*alive) return;
        if (!s.empty()) return failed(s);
        Json o{{"t", "unlock.key"}, {"rid", rid}, {"key", k}, {"pub", pub}, {"sig", r["sig"]}, {"kind", signer_.kind}, {"name", js::cut(h_.name(""), 64)}};
        if (!wrapped.empty()) o.set("wrapped", wrapped);
        h_.send(from, o), over();
      });
    };
    m["wrap"].s().empty() ? sign("", "") : signer_.wrap(k, m["wrap"].s(), sign);
  });
}

void UnlockClient::look() {
  signer_.can([this, alive = alive_](bool can) { if (*alive) can_ = can, push(); });
}
Json UnlockClient::state() {
  Json l = Json::List{};
  for (const std::string &id : h_.computers()) {
    Json x{{"id", id}, {"name", named(id)}, {"key", key(id)}};
    const auto t = targets_.find(id);
    const Json s = t != targets_.end() ? t->second : Json{{"on", false}, {"set", false}, {"locked", false}, {"off", ""}};
    for (const auto &[k, v] : s.map()) x.set(k, v);
    l.push(x);
  }
  return Json{{"can", can_}, {"kind", signer_.kind}, {"on", settings()["on"]}, {"busy", busy_}, {"note", note_}, {"targets", l}};
}
Json UnlockClient::setOn(bool on) {
  change([&](Json &u) { u.set("on", on); });
  h_.save();
  for (const std::string &id : h_.computers()) hi(id);
  push();
  return state();
}
Json UnlockClient::want(const std::string &id) {
  const std::string k = key(id);
  if (settings()["on"].yes() && !k.empty() && here(id)) h_.send(id, Json{{"t", "unlock.want"}, {"key", k}});
  return state();
}

// Unlock all: the next is asked once the last has answered, or after 40 seconds without an answer.
void UnlockClient::next() {
  clock_.cancel(timer_), timer_ = 0;
  current_.clear();
  while (!queue_.empty()) {
    const std::string id = queue_.front();
    queue_.erase(queue_.begin());
    const auto t = targets_.find(id);
    if (key(id).empty() || t == targets_.end() || !t->second["on"].yes() || !t->second["set"].yes() || !t->second["locked"].yes() || !here(id)) continue;
    current_ = id;
    timer_ = clock_.after(kNextMs, [this] { next(); });
    want(id);
    return;
  }
}
Json UnlockClient::wantAll(const std::vector<std::string> &ids) {
  if (!settings()["on"].yes()) return state();
  queue_.clear();
  for (const std::string &id : ids) if (queue_.size() < 10 && std::find(queue_.begin(), queue_.end(), id) == queue_.end()) queue_.push_back(id);
  if (current_.empty()) next();
  return state();
}

UnlockClient::Signer UnlockClient::mac(Helper &h) {
  Signer s;
  s.kind = "mac";
  s.can = [&h](auto done) { h.request("touchCan", none(), [done](const std::string &why, const Json &r) { done(why.empty() && js::truthy(r["can"])); }, kMacMs); };
  s.create = [&h](const std::string &key, Signer::Got done) { h.request("touchCreate", Json{{"key", key}}, [done](const std::string &why, const Json &r) { done(why, r["pub"].s()); }, kMacMs); };
  s.wrap = [&h](const std::string &key, const std::string &k, Signer::Got done) { h.request("touchWrap", Json{{"key", key}, {"k", k}}, [done](const std::string &why, const Json &r) { done(why, r["wrapped"].s()); }, kMacMs); };
  s.sign = [&h](const std::string &key, const std::string &data, const std::string &reason, const std::string &wrapped, auto done) {
    Json m{{"key", key}, {"data", js::base64(data)}, {"reason", reason}};
    if (!wrapped.empty()) m.set("wrapped", wrapped);
    h.request("touchSign", m, done, kPromptMs);
  };
  s.remove = [&h](const std::string &key, std::function<void()> done) { h.request("touchDelete", Json{{"key", key}}, [done](const std::string &, const Json &) { done(); }, kMacMs); };
  return s;
}

// Windows Hello only signs: what a Windows computer wants kept is sealed with DPAPI, and given back only after it has signed.
UnlockClient::Signer UnlockClient::hello(Helper &h) {
  Signer s;
  s.kind = "hello";
  s.can = [&h](auto done) { h.request("helloCan", none(), [done](const std::string &why, const Json &r) { done(why.empty() && js::truthy(r["can"])); }, 8000); };
  s.create = [&h](const std::string &key, Signer::Got done) { h.request("helloCreate", Json{{"key", key}}, [done](const std::string &why, const Json &r) { done(why, r["pub"].s()); }, kPromptMs); };
  s.wrap = [&h](const std::string &, const std::string &k, Signer::Got done) { h.request("helloProtect", Json{{"data", k}}, [done](const std::string &why, const Json &r) { done(why, r["data"].s()); }); };
  s.sign = [&h](const std::string &key, const std::string &data, const std::string &, const std::string &wrapped, auto done) {
    h.request("helloSign", Json{{"key", key}, {"data", js::base64(data)}}, [&h, wrapped, done](const std::string &why, const Json &r) {
      if (!why.empty() || wrapped.empty()) return done(why, Json{{"sig", r["sig"]}});
      h.request("helloUnprotect", Json{{"data", wrapped}}, [done, sig = r["sig"]](const std::string &w, const Json &k) { done(w, Json{{"sig", sig}, {"k", k["data"]}}); });
    }, kPromptMs);
  };
  s.remove = [&h](const std::string &key, std::function<void()> done) { h.request("helloDelete", Json{{"key", key}}, [done](const std::string &, const Json &) { done(); }); };
  return s;
}

} // namespace td
