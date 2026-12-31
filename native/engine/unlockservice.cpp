// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "unlockservice.h"
#include "js.h"
#include <algorithm>

namespace td {
namespace {

constexpr int kWaitMs = 25 * 1000, kCoolMs = 60 * 1000, kApprovedMs = 30 * 1000;
Json no(const char *why) { return Json{{"ok", false}, {"error", why}}; }
bool whole(const std::string &s) { return !s.empty() && s.size() < 10 && s.find_first_not_of("0123456789") == s.npos; }
unsigned uidOf(const UnlockService::Account &a) { return a.size() > 2 && whole(a[2]) ? unsigned(std::stoul(a[2])) : 0; }

} // namespace

bool UnlockService::command(const std::string &c) { return c == "unlockInfo" || c == "unlockReach" || c == "unlockChallenge" || c == "unlockSign" || c == "unlockNo"; }
UnlockService::~UnlockService() {
  *alive_ = false;
  for (const auto &w : waits_) clock_.cancel(w.second.timer);
}

// Each person's keys: /etc/twindesk/unlock/<uid>.keys, which install.sh writes as root.
std::vector<unlock::Key> UnlockService::keysOf(unsigned uid) { return unlock::parse(h_.read(std::to_string(uid) + ".keys")); }

// The keys the client may know of: the seat's person's own, or (the machine node at the login screen) everyone's.
std::vector<UnlockService::Known> UnlockService::visible() {
  std::vector<Known> all;
  const Owner o = h_.owner();
  const auto add = [&](unsigned uid) { for (auto &k : keysOf(uid)) all.push_back({uid, std::move(k)}); };
  if (o.kind == Owner::User) add(o.uid);
  else if (o.kind == Owner::Greeter)
    for (const std::string &f : h_.files())
      if (f.size() > 5 && f.compare(f.size() - 5, 5, ".keys") == 0 && whole(f.substr(0, f.size() - 5))) add(unsigned(std::stoul(f)));
  return all;
}

void UnlockService::clientGone() {
  reach_.clear();
  while (!waits_.empty()) done(waits_.front().first, false);
}
void UnlockService::done(const std::string &nonce, bool ok) {
  const auto w = std::find_if(waits_.begin(), waits_.end(), [&](const auto &x) { return x.first == nonce; });
  if (w == waits_.end()) return;
  const Wait was = std::move(w->second);
  const std::string n = nonce; // the caller's may be the one that goes
  waits_.erase(w);
  clock_.cancel(was.timer);
  challenges_.drop(n);
  if (!ok) cool_[was.user] = clock_.now() + kCoolMs, limit_.fail(was.user);
  h_.client(Json{{"event", "unlockEnd"}, {"nonce", n}, {"ok", ok}});
  was.pam->reply(Json{{"ok", ok}}), was.pam->end();
}

std::shared_ptr<UnlockService::Pam> UnlockService::asked(const std::string &line, Pam pam) {
  const auto p = std::make_shared<Pam>(std::move(pam));
  Json q;
  if (!Json::parse(line, q)) q = Json();
  const std::string user = unlock::account(q["user"].s()) ? q["user"].s() : "";
  if (user.empty()) return ask(p, user, "", {}), p;
  h_.passwd(user, [this, p, user, service = q["service"].s(), alive = alive_](const Account &a) { if (*alive) ask(p, user, service, a); });
  return p;
}
void UnlockService::ask(const std::shared_ptr<Pam> &p, const std::string &user, const std::string &service, const Account &a) {
  if (!p->reply) return; // it has gone
  const auto answer = [&](bool ok) { p->reply(Json{{"ok", ok}}), p->end(); };
  const unsigned uid = uidOf(a);
  if (!uid || limit_.locked(user)) return answer(false); // never root
  const int64_t t = clock_.now();
  if (const auto x = approved_.find(user); x != approved_.end() && x->second > t) {
    approved_.erase(x);
    h_.log("unlock: " + user + ", approved on the phone before");
    return answer(true);
  }
  if (const auto x = cool_.find(user); (x != cool_.end() && x->second > t) || !ask_) return answer(false);
  auto keys = keysOf(uid);
  keys.erase(std::remove_if(keys.begin(), keys.end(), [&](const auto &k) { return !reach_.count(k.id); }), keys.end());
  if (keys.empty()) return answer(false);
  const std::string nonce = challenges_.make(user);
  const int timer = clock_.after(kWaitMs, [this, nonce] { h_.log("unlock: no answer from the phone"), done(nonce, false); });
  waits_.push_back({nonce, {user, uid, p, timer}});
  Json ids = Json::List{};
  std::string names;
  for (const auto &k : keys) ids.push(k.id), names += (names.empty() ? "" : ", ") + k.name;
  if (!h_.client(Json{{"event", "unlockAsk"}, {"nonce", nonce}, {"user", user}, {"why", h_.owner().kind == Owner::Greeter ? "login" : "lock"}, {"keys", ids}})) return done(nonce, false);
  h_.log("unlock: " + user + " (" + (service.empty() ? "?" : service) + "), asking " + names);
  p->reply(Json{{"wait", names}});
}
void UnlockService::left(const std::shared_ptr<Pam> &p) {
  p->reply = nullptr;
  const auto w = std::find_if(waits_.begin(), waits_.end(), [&](const auto &x) { return x.second.pam == p; });
  if (w == waits_.end()) return;
  const std::string nonce = w->first;
  clock_.cancel(w->second.timer);
  waits_.erase(w);
  challenges_.drop(nonce);
  h_.client(Json{{"event", "unlockEnd"}, {"nonce", nonce}, {"ok", false}});
}

void UnlockService::took(const Json &m, std::function<void(const Json &)> reply) {
  const std::string &cmd = m["cmd"].s();
  if (cmd == "unlockInfo") {
    const Owner o = h_.owner();
    const auto say = [this, reply](bool locked) {
      Json keys = Json::List{};
      for (const auto &k : visible()) keys.push(Json{{"id", k.key.id}, {"name", k.key.name}, {"kind", k.key.kind}, {"added", k.key.added}, {"fp", unlock::fingerprint(k.key.pub)}});
      reply(Json{{"ok", true}, {"pam", h_.pam()}, {"seat", h_.owner().word()}, {"locked", locked}, {"keys", keys}});
    };
    if (o.kind != Owner::User) return say(o.kind == Owner::Greeter);
    return h_.locked(o.session, [say, alive = alive_](bool on) { if (*alive) say(on); });
  }
  if (cmd == "unlockReach") {
    reach_.clear();
    for (const Json &k : m["keys"].list()) if (reach_.size() < 64 && unlock::keyId(k.s())) reach_.insert(k.s());
    ask_ = !m["ask"].is(false);
    return reply(Json());
  }
  if (cmd == "unlockChallenge") return challenge(m, std::move(reply));
  if (cmd == "unlockSign") return sign(m, std::move(reply));
  if (cmd == "unlockNo") done(m["nonce"].s(), false); // the phone said no, or couldn't: the password, at once
  reply(Json());
}

// The phone's Unlock button: a nonce for the person whose key it is.
void UnlockService::challenge(const Json &m, std::function<void(const Json &)> reply) {
  const auto v = visible();
  const auto k = std::find_if(v.begin(), v.end(), [&](const auto &x) { return m["key"].is(x.key.id); });
  if (k == v.end()) return reply(no("this phone isn’t set up to unlock this computer"));
  h_.passwd(std::to_string(k->uid), [this, reply = std::move(reply), alive = alive_](const Account &a) {
    if (!*alive) return;
    if (a.empty()) return reply(no("no such account"));
    const std::string user = a[0];
    if (limit_.locked(user)) return reply(no("Too many tries: wait 15 minutes"));
    for (const auto &[nonce, w] : waits_) if (w.user == user) return reply(Json{{"ok", true}, {"nonce", nonce}, {"user", user}});
    const Owner o = h_.owner();
    const auto make = [this, reply, user] { reply(Json{{"ok", true}, {"nonce", challenges_.make(user)}, {"user", user}}); };
    if (o.kind == Owner::Greeter) return make();
    if (o.kind == Owner::None) return reply(no("not locked"));
    h_.locked(o.session, [reply, make, alive](bool on) { if (*alive) on ? make() : reply(no("not locked")); });
  });
}

void UnlockService::sign(const Json &m, std::function<void(const Json &)> reply) {
  const std::string nonce = m["nonce"].s(), sig = m["sig"].s();
  const std::string *whose = challenges_.peek(nonce);
  if (!whose) return reply(no("expired"));
  const auto all = visible();
  const auto k = std::find_if(all.begin(), all.end(), [&](const auto &x) { return m["key"].is(x.key.id); });
  const bool known = k != all.end();
  const Known v = known ? *k : Known{};
  const auto check = [this, nonce, sig, user = *whose, known, v, reply, alive = alive_](const Account &a) {
    if (!*alive) return;
    if (!known || a.empty() || a[0] != user || !unlock::verify(v.key.pub, user, nonce, sig) || !challenges_.peek(nonce)) {
      h_.log("unlock: a signature that isn’t right, from " + (known ? v.key.name : "an unknown key"));
      limit_.fail(user);
      return reply(no("not verified"));
    }
    challenges_.drop(nonce);
    h_.log("unlock: " + user + ", confirmed on " + v.key.name);
    std::string wait;
    for (const auto &[n, w] : waits_) if (n == nonce || (wait.empty() && w.user == user)) wait = n;
    cool_.erase(user), limit_.ok(user);
    if (!wait.empty()) return done(wait, true), reply(Json{{"ok", true}, {"how", "pam"}});
    const auto rest = [this, user, reply] {
      if (h_.owner().kind != Owner::Greeter) return reply(no("not locked"));
      approved_[user] = clock_.now() + kApprovedMs;
      reply(Json{{"ok", true}, {"how", "next"}}); // choose the account on the login screen
    };
    const Owner o = h_.owner();
    if (o.kind != Owner::User || o.uid != v.uid) return rest();
    h_.locked(o.session, [this, o, reply, rest, alive](bool on) {
      if (!*alive) return;
      if (!on) return rest();
      h_.unlock(o.session, [reply] { reply(Json{{"ok", true}, {"how", "session"}}); });
    });
  };
  if (known) h_.passwd(std::to_string(v.uid), check);
  else check({});
}

} // namespace td
