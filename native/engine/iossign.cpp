// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "iossign.h"
#include "crypto.h"
#include "js.h"
#include "updates.h"

namespace td {
namespace fs = std::filesystem;

namespace {
constexpr int kLookMs = 30 * 60 * 1000; // how often the devices and their apps are looked at
constexpr int kRetryHours[] = {1, 3, 6, 12, 24}; // an automatic refresh isn't tried again sooner (cfg.retry)
constexpr int kInviteMs = 60 * 1000; // an iPhone near over Bluetooth is invited at most this often for a refresh
constexpr int kDeviceWaitMs = 30 * 1000; // a refresh the iPhone asked for waits this long for the system to see it
constexpr size_t kMaxLine = 256 * 1024, kMaxState = 64 * 1024, kMaxAnswer = 4 * 1024 * 1024;
constexpr uintmax_t kMaxIpa = uintmax_t(4) * 1024 * 1024 * 1024;
constexpr int64_t kReleaseMs = 6 * 60 * 60 * 1000;
const char kTwinDeskIpa[] = "TwinDesk.ipa"; // TwinDesk's own IPA in the kept IPAs
const Json kEmpty{std::initializer_list<std::pair<std::string, Json>>{}};

std::string str(const Json &v, size_t n = 200) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
std::string b64(const Json &v, size_t n) {
  const std::string &s = v.s();
  if (v.kind() != Json::String || s.empty() || s.size() > n) return "";
  size_t k = 0;
  while (k < s.size() && (isalnum(uint8_t(s[k])) || s[k] == '+' || s[k] == '/')) k++;
  return k && s.find_first_not_of('=', k) == s.npos ? s : "";
}
double numOf(const Json &v) { // Number(v) || 0
  if (v.kind() != Json::String) return std::isfinite(v.num()) ? v.num() : 0;
  std::string s = v.s();
  const auto space = [](char c) { return c == ' ' || (c >= 9 && c <= 13); };
  while (!s.empty() && space(s.back())) s.pop_back();
  while (!s.empty() && space(s[0])) s.erase(0, 1);
  const bool minus = !s.empty() && s[0] == '-';
  if (minus || (!s.empty() && s[0] == '+')) s.erase(0, 1);
  while (s.size() > 1 && s[0] == '0' && isdigit(uint8_t(s[1]))) s.erase(0, 1);
  Json n;
  if (s.empty() || !isdigit(uint8_t(s[0])) || !Json::parse(s, n) || !std::isfinite(n.num())) return 0;
  return minus ? -n.num() : n.num();
}
bool isTwinDesk(const std::string &b) { // as signed: its bundle id and the team's
  static const std::string head = "com.twindesk.ios.";
  if (b.compare(0, head.size(), head) != 0 || b.size() < head.size() + 6 || b.size() > head.size() + 20) return false;
  return std::all_of(b.begin() + ptrdiff_t(head.size()), b.end(), [](char c) { return (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9'); });
}
bool isUdid(const std::string &u) {
  return u.size() >= 20 && u.size() <= 64 && std::all_of(u.begin(), u.end(), [](char c) { return isxdigit(uint8_t(c)) || c == '-'; });
}
bool isBundle(const std::string &b) {
  return !b.empty() && b.size() <= 200 && std::all_of(b.begin(), b.end(), [](char c) { return isalnum(uint8_t(c)) || c == '.' || c == '-'; });
}
fs::path pathOf(const std::string &s) { return fs::u8path(s); }
bool isFile(const std::string &p) {
  std::error_code e;
  return fs::is_regular_file(pathOf(p), e);
}
std::string joined(const std::string &dir, const std::string &name) { return (pathOf(dir) / pathOf(name)).u8string(); }
std::string base(const std::string &p) { return p.empty() ? "" : pathOf(p).filename().u8string(); }
fs::path home() {
  const char *h = getenv(
#ifdef _WIN32
      "USERPROFILE"
#else
      "HOME"
#endif
  );
#ifdef _WIN32
  if (const wchar_t *w = _wgetenv(L"USERPROFILE")) return fs::path(w);
#endif
  return h ? fs::path(h) : fs::path();
}
// What a state says without giving anything away: whose it is and how long its session lasts.
Json stateFacts(const Json &state, int64_t now) {
  const double until = numOf(state["xcode_token_expiry"]);
  return Json{{"email", str(state["email"])}, {"until", until}, {"signedIn", bool(state["xcode_token"]) && until > double(now)}};
}
Json lastOf(const Json &map, size_t n) { // Object.fromEntries(Object.entries(map).slice(-n))
  Json o = kEmpty;
  const auto &m = map.map();
  for (size_t k = m.size() > n ? m.size() - n : 0; k < m.size(); k++) o.set(m[k].first, m[k].second);
  return o;
}
void add(Json &to, const Json &from) { for (const auto &[k, v] : from.map()) to.set(k, v); }
Json flag(const char *k) { return Json{{k, true}}; }
int retryOf(const Json &c) {
  for (const int h : kRetryHours) if (c["retry"].is(h)) return h;
  return 6;
}
double daysOf(const Json &c) { return c["days"] ? numOf(c["days"]) : 3; }
} // namespace

// Apps kept in the settings, as they were looked at (anything else in there is dropped).
Json IosSign::cleanApps(const Json &saved) {
  Json out = kEmpty;
  if (saved.kind() != Json::Object) return out;
  const Json five = lastOf(saved, 5);
  for (const auto &[udid, list] : five.map()) {
    if (!isUdid(udid) || list.kind() != Json::Array) continue;
    Json l = Json::List{};
    for (size_t k = 0; k < std::min<size_t>(50, list.list().size()); k++) {
      const Json &x = list.at(k);
      if (x["bundleId"].kind() != Json::String) continue;
      l.push(Json{{"bundleId", str(x["bundleId"])}, {"name", str(x["name"], 100)}, {"version", str(x["version"], 40)}, {"team", str(x["team"], 20)}, {"teamName", str(x["teamName"], 100)},
        {"expires", numOf(x["expires"])}, {"twindesk", isTwinDesk(x["bundleId"].s())}});
    }
    out.set(udid, l);
  }
  return out;
}

// An error's words without what names the person: addresses, long tokens and ids.
std::string IosSign::plain(const std::string &v) {
  const auto space = [](char c) { return c == ' ' || (c >= 9 && c <= 13); };
  const auto word = [&](char c) { return !space(c) && !strchr("@\"'<>", c); };
  const auto token = [](char c) { return isalnum(uint8_t(c)) || strchr("+/=_-", c); };
  std::string s, o;
  for (size_t k = 0; k < v.size();) { // [word]@[word]
    size_t e = k;
    while (e < v.size() && v[e] && word(v[e])) e++;
    size_t to = e + 1;
    if (e > k && e < v.size() && v[e] == '@') while (to < v.size() && v[to] && word(v[to])) to++;
    if (e > k && e < v.size() && v[e] == '@' && to > e + 1) s += "<address>", k = to;
    else s.append(v, k, std::max(e, k + 1) - k), k = std::max(e, k + 1);
  }
  for (size_t k = 0; k < s.size();) {
    size_t e = k;
    while (e < s.size() && s[e] && token(s[e])) e++;
    if (e - k >= 24) o += "<id>";
    else if (e > k) o.append(s, k, e - k);
    else if (!space(s[e++])) o += s[k];
    else if (!o.empty() && o.back() != ' ') o += ' ';
    k = e;
  }
  if (!o.empty() && o.back() == ' ') o.pop_back();
  return js::cut(o, 300);
}

// The person's own anisette server: "" (the helper's), its https address, or none (not one).
std::optional<std::string> IosSign::serverUrl(const std::string &v) {
  std::string s = v;
  const auto space = [](char c) { return c == ' ' || (c >= 9 && c <= 13); };
  while (!s.empty() && space(s.back())) s.pop_back();
  while (!s.empty() && space(s[0])) s.erase(0, 1);
  if (s.empty()) return "";
  std::string head = s.substr(0, 8);
  for (char &c : head) c = char(tolower(uint8_t(c)));
  if (s.size() > 200 || head != "https://") return std::nullopt;
  const size_t end = std::min(s.find_first_of("/?#", 8), s.size()), colon = std::min(s.find(':', 8), end);
  std::string host = s.substr(8, colon - 8), port = colon < end ? s.substr(colon + 1, end - colon - 1) : "", rest = s.substr(end);
  for (char &c : host) c = char(tolower(uint8_t(c)));
  if (host.empty() || host[0] == '.' || host.find("..") != host.npos || !std::all_of(host.begin(), host.end(), [](char c) { return isalnum(uint8_t(c)) || c == '-' || c == '.'; })) return std::nullopt;
  if (port.size() > 5 || !std::all_of(port.begin(), port.end(), [](char c) { return isdigit(uint8_t(c)); })) return std::nullopt;
  const int n = port.empty() ? 443 : atoi(port.c_str());
  if (n > 65535 || rest.find("/.") != rest.npos || !std::all_of(rest.begin(), rest.end(), [](char c) { return c > 32 && c < 127 && !strchr("\"<>`{}\\'^|", c); })) return std::nullopt;
  if (rest.empty() || rest[0] != '/') rest = "/" + rest;
  std::string o = "https://" + host + (n == 443 ? "" : ":" + std::to_string(n)) + rest;
  if (o.back() == '/') o.pop_back();
  return o;
}

// A state as the helper gives it: short strings by name, nothing else.
Json IosSign::cleanState(const Json &o) {
  if (o.kind() != Json::Object) return Json();
  size_t size = 0;
  for (const auto &[k, v] : o.map()) {
    if (v.kind() != Json::String || js::length(k) > 200) return Json();
    size += js::length(k) + js::length(v.s());
  }
  return size && size <= kMaxState ? o : Json();
}

struct IosSign::Ask { // one short question
  std::unique_ptr<Proc> proc;
  std::vector<Json> got;
  std::function<void(std::vector<Json>)> done;
  int timer = 0;
};

IosSign::IosSign(Clock &clock, Hooks h, Json seed, std::string cacheDir) : clock_(clock), h_(std::move(h)), cacheDir_(std::move(cacheDir)), apps_(kEmpty), seed_(cleanState(seed)), kept_(kEmpty) {
  if (on()) apps_ = cleanApps(h_.cfg()["apps"]);
  // Off: the helper isn't run at all (not even to ask what it can do). On: it is, now and then.
  if (on()) boot();
}
IosSign::~IosSign() {
  *alive_ = false;
  if (timer_) clock_.cancel(timer_);
  for (const auto &a : asks_) clock_.cancel(a->timer);
}

void IosSign::welcome() { phone_ = Json(), look(); }
void IosSign::closed() {
  phone_ = Json();
  if (run_ && run_->from == "phone") end(Json{{"kind", "gone"}, {"message", "The iPhone disconnected"}});
  h_.changed();
}
bool IosSign::message(const Json &m) {
  const std::string &t = m["t"].s();
  if (t.compare(0, 5, "sign.") != 0) return false;
  if (!ios()) return true;
  if (t == "sign.state") { // what the iPhone holds
    phone_ = Json{{"signedIn", m["signedIn"].yes()}, {"email", str(m["email"])}, {"until", numOf(m["until"])}, {"auto", !m["auto"].is(false)}, {"expires", numOf(m["expires"])}};
    handOver();
    if (queued_ && phone_["signedIn"].yes()) want(std::exchange(queued_, Json()));
    remember(udid()); // its TwinDesk's date can tell which device it is
    tellPhone();
    automatic();
    h_.changed();
  } else if (t == "sign.start") phoneStart(m, clock_.now() + kDeviceWaitMs);
  else if (t == "sign.set") { // switched in the iPhone's app (after its own warning): the same here, so the two agree
    if (m["on"].kind() == Json::Bool) set(Json{{"on", m["on"]}}, true);
  } else if (t == "sign.box") {
    if (!run_ || run_->from != "phone" || !run_->proc) return true;
    const std::string box = b64(m["box"], kMaxLine), pub = b64(m["pub"], 64);
    if (!box.empty()) run_->proc->say(pub.empty() ? Json{{"box", box}} : Json{{"pub", pub}, {"box", box}});
  } else if (t == "sign.keep") { // the iPhone's copy of the state, for this computer to keep: only when that was switched on here
    const Json state = cleanState(m["state"]);
    const std::string u = udid();
    if (!state || u.empty() || !keep()) return true;
    putKept(u, state);
    h_.changed();
  } else if (t == "sign.stop") {
    if (run_ && run_->from == "phone") stop();
  } else return false;
  return true;
}

void IosSign::boot() {
  if (booted_ || !h_.spawn || stopped_) return;
  booted_ = true;
  lines(Json{{"op", "info"}}, [this](std::vector<Json> l) {
    if (!l.empty() && l.back()["ev"].is("info")) info_ = Json{{"anyIpa", l.back()["anyIpa"].yes()}, {"anisette", str(l.back()["anisette"])}, {"version", str(l.back()["version"], 20)}};
    else booted_ = false; // tried again when switched on again
    look();
  });
  release();
  if (!timer_) every();
}
void IosSign::every() { timer_ = clock_.after(kLookMs, [this] { every(), look(); }); }

// The latest release's version, for Update TwinDesk (looked up at most every 6 hours).
void IosSign::release(bool force) {
  if (!on() || releasing_ || (!force && clock_.now() - latestAt_ < kReleaseMs)) return;
  releasing_ = true;
  h_.release([this, alive = alive_](const std::string &tag) {
    if (!*alive) return;
    const std::string v = !tag.empty() && (tag[0] == 'v' || tag[0] == 'V') ? tag.substr(1) : tag;
    if (!v.empty() && isdigit(uint8_t(v[0]))) latest_ = js::cut(v, 40), latestAt_ = clock_.now();
    releasing_ = false;
    changed();
    automatic();
  });
}

namespace {
const Json *twindeskOf(const Json &apps) {
  for (const Json &a : apps.list()) if (a["twindesk"].yes()) return &a;
  return nullptr;
}
const Json *appOf(const Json &apps, const std::string &bundle) {
  for (const Json &a : apps.list()) if (a["bundleId"].is(bundle)) return &a;
  return nullptr;
}
} // namespace

// TwinDesk on this device, when a newer release is out: {bundleId, version, latest}; null otherwise.
Json IosSign::update(const std::string &udid) const {
  const Json *app = twindeskOf(apps_[udid]);
  if (!app || latest_.empty() || !(*app)["version"] || version::compare(latest_, (*app)["version"].s()) <= 0) return Json();
  return Json{{"bundleId", (*app)["bundleId"]}, {"version", (*app)["version"]}, {"latest", latest_}};
}

// A vault this computer can use. Asking may open the login keyring (Linux): only while TwinDesk iPhone is on, and it's never
// waited for: until it's known there is none, and the iPhone hears of it once there is.
bool IosSign::vaultOk() {
  if (!h_.possible) return false;
  if (!asked_) {
    asked_ = true;
    const auto inside = std::make_shared<bool>(true);
    h_.possible([this, alive = alive_, inside](bool ok) {
      if (!*alive) return;
      possible_ = ok;
      if (*inside) return;
      flush();
      if (ok && on()) changed(), automatic();
      if (*alive && owed_ && !looking_) sayExpired();
    });
    *inside = false;
  }
  return possible_ == 1;
}
void IosSign::whenVault(Then fn) {
  if (vaultOk() || !h_.possible || possible_ >= 0) fn();
  else waits_.push_back(std::move(fn));
}
void IosSign::flush() {
  const auto alive = alive_;
  for (const auto &fn : std::exchange(waits_, {})) if (*alive) fn();
}
// Keep a copy: on by default, but only ever while TwinDesk iPhone is on and there is a vault.
bool IosSign::keep() { return on() && !h_.cfg()["keep"].is(false) && vaultOk(); }

void IosSign::readKept(const std::string &text) {
  if (keptRead_) return; // switched off meanwhile
  keptRead_ = true, kept_ = kEmpty;
  Json o;
  if (!Json::parse(text, o)) return;
  for (const auto &[k, v] : o.map()) if (const Json s = cleanState(v); s.kind() == Json::Object) kept_.set(k, s);
}
// This computer's copies, from the vault. Read only with Keep a copy on, so the system isn't asked for it at all otherwise.
bool IosSign::haveKept(Then again) {
  if (keptRead_) return true;
  if (on() && !h_.cfg()["keep"].is(false) && h_.possible && !vaultOk() && possible_ < 0) return waits_.push_back(std::move(again)), false;
  if (!keep()) return keptRead_ = true, kept_ = kEmpty, true;
  if (!reading_) {
    reading_ = true;
    const auto inside = std::make_shared<bool>(true);
    h_.load([this, alive = alive_, inside](const std::string &text) {
      if (!*alive) return;
      reading_ = false, readKept(text);
      if (*inside) return;
      flush();
      if (*alive && owed_ && !looking_) sayExpired();
    });
    *inside = false;
    if (keptRead_) return true;
  }
  return waits_.push_back(std::move(again)), false;
}

// What the window and the timers need about a kept copy is in the plain settings, so the vault itself (a Keychain prompt on a Mac)
// is only opened when a refresh actually uses the copy, or a new one is stored.
Json IosSign::factsOf(const std::string &udid) {
  if (udid.empty() || !keep()) return Json();
  const Json &all = h_.cfg()["keptFacts"];
  if (all.kind() == Json::Object || all.kind() == Json::Array) return js::truthy(all[udid]) ? all[udid] : Json();
  if (keptRead_) return kept_.has(udid) ? stateFacts(kept_[udid], clock_.now()) : Json();
  // Kept before these facts were: there is a copy when the vault file is there.
  return h_.exists && h_.exists() ? Json{{"signedIn", true}, {"email", ""}, {"until", 0}} : Json();
}

// A state to keep: the vault is written only when it changed (the iPhone sends its copy each time).
void IosSign::putKept(const std::string &udid, const Json &state) {
  if (h_.cfg()["keptHash"][udid].is(sha256Hex(state.text()))) return;
  if (!haveKept([this, udid, state] { if (keep()) putKept(udid, state), changed(); })) return;
  kept_.set(udid, state);
  saveKept();
}
void IosSign::saveFacts() {
  Json facts = kEmpty, hash = kEmpty;
  for (const auto &[u, st] : kept_.map()) facts.set(u, stateFacts(st, clock_.now())), hash.set(u, sha256Hex(st.text()));
  h_.setCfg(Json{{"keptFacts", facts}, {"keptHash", hash}});
}
void IosSign::saveKept() {
  if (!h_.possible) return;
  saveFacts();
  h_.save(kept_.map().empty() ? "" : kept_.text());
}

// iPhones linked over Bluetooth (paired with this computer, not in a session here).
Json IosSign::nearList() const {
  Json o = Json::List{};
  const Json cur = h_.current(), l = h_.nearby();
  for (const Json &d : l.list()) if (d["os"].is("ios") && !(cur && cur["id"].text() == d["id"].text())) o.push(Json{{"id", str(d["id"], 64)}, {"name", str(d["name"], 80)}});
  return o;
}
void IosSign::invite() {
  if (!h_.invite || clock_.now() - invitedAt_ < kInviteMs) return;
  const Json l = nearList();
  if (l.list().empty()) return;
  invitedAt_ = clock_.now();
  for (const Json &d : l.list()) h_.invite(d["id"].s());
}

// The iPhone's app is asked for a refresh: now (Refresh now here), or by itself (cfg.how: 'ask' shows a notification there to
// tap; 'self' refreshes while it's unlocked, else the notification).
void IosSign::want(const Json &o) {
  Json m{{"t", "sign.want"}, {"ask", h_.cfg()["how"].is("ask")}, {"name", ""}};
  if (o["now"].yes()) m.set("now", true);
  if (o["all"].yes()) m.set("all", true); // Refresh all
  if (o["update"]) m.set("update", o["update"]), m.set("name", "TwinDesk"); // the version it goes to
  if (o["app"]) {
    m.set("app", o["app"]);
    for (const auto &[u, l] : apps_.map()) if (const Json *a = appOf(l, o["app"].s())) { m.set("name", (*a)["name"]); break; }
  }
  if (o["expires"]) m.set("expires", o["expires"]);
  h_.send(m);
}

// ---- what the pages show ----

Json IosSign::listed(const std::string &udid) const {
  Json l = Json::List{};
  for (Json a : apps_[udid].list()) a.set("cached", !cached(a["bundleId"].s()).empty()), l.push(std::move(a));
  return l;
}
Json IosSign::view() {
  const Json &c = h_.cfg();
  const std::string u = udid();
  const bool is = on(), can = is ? vaultOk() : bool(h_.possible);
  const Json s = saved(u);
  Json hours = Json::List{}, run, session;
  for (const int h : kRetryHours) hours.push(h);
  if (ios()) session = Json{{"id", str(h_.current()["id"], 64)}, {"name", str(h_.current()["name"], 80)}};
  if (run_) run = Json{{"from", run_->from}, {"step", run_->step}, {"percent", run_->percent}, {"need", run_->need}, {"seen", run_->seen}, {"note", run_->note}, {"ipa", base(run_->ipa)}, {"items", run_->items}};
  return Json{
    // available: this build has the helper (known without running it); ready: it answered.
    {"on", is}, {"available", bool(h_.spawn)}, {"ready", bool(info_)}, {"anyIpa", info_["anyIpa"].yes()}, {"anisette", anisette()}, {"server", js::truthy(c["server"]) ? c["server"] : Json("")},
    {"auto", !c["auto"].is(false)}, {"days", c["days"] ? c["days"] : Json(3)}, {"how", c["how"].is("ask") ? "ask" : "self"}, {"which", c["which"].is("twindesk") ? "twindesk" : "all"},
    {"retry", retryOf(c)}, {"retries", hours}, {"keep", !c["keep"].is(false) && can}, {"canKeep", can}, {"cache", !c["cache"].is(false)},
    {"devices", devices_}, {"udid", u}, {"near", is ? nearList() : Json(Json::List{})}, {"session", session}, {"apps", listed(u)}, {"phone", phone_}, {"kept", factsOf(u)},
    {"saved", s ? Json{{"email", s["email"]}, {"other", !s["udid"].is(u)}} : Json()}, {"pending", pending_ && pending_["udid"].is(u)}, {"ids", ids_}, {"twindeskIpa", !twindeskIpa(u).empty()},
    {"update", update(u)}, {"latest", latest_}, {"autoUpdate", c["update"].yes()}, {"expired", is ? expired(u) : Json()}, {"ipa", base(ipa_)}, {"run", run}, {"last", last_}};
}

bool IosSign::sees(const std::string &udid) const {
  return std::any_of(devices_.list().begin(), devices_.list().end(), [&](const Json &d) { return d["udid"].is(udid); });
}
// The iPhone or iPad this session is with, among the ones the system sees: the one on the cable the session runs through, the
// one picked for this phone before, or the only one there is.
std::string IosSign::udid() {
  if (const std::string mine = byPhone(); !mine.empty()) return mine;
  for (const auto &u : h_.usbSerials()) if (sees(u)) return u;
  const Json &c = h_.cfg(), &picked = ios() ? c["device"][phoneId()] : c["alone"];
  if (picked && sees(picked.s())) return picked.s();
  return devices_.list().size() == 1 ? devices_.at(0)["udid"].s() : "";
}
// The apps last seen on each device, kept for the next start (the 5 last looked at).
void IosSign::saveApps() {
  const Json l = lastOf(apps_, 5), &was = h_.cfg()["apps"];
  if (l.text() != (js::truthy(was) ? was : kEmpty).text()) h_.setCfg(Json{{"apps", l}});
}
// The connected iPhone's own device among those seen: the one whose TwinDesk runs out when the iPhone's own profile does
// (sign.state's expires), when exactly one does ("" otherwise).
std::string IosSign::byPhone() const {
  const double e = ios() ? phone_["expires"].num() : 0;
  std::set<std::string> hits;
  if (e != 0) for (const Json &d : devices_.list()) for (const Json &a : apps_[d["udid"].s()].list()) if (a["twindesk"].yes() && std::fabs(a["expires"].num() - e) < 120) hits.insert(d["udid"].s());
  return hits.size() == 1 ? *hits.begin() : "";
}
// The device found for the connected iPhone is kept as its own, so its apps are listed there even while this computer doesn't see
// it (sign.info) and a later look starts from it.
void IosSign::remember(const std::string &udid) {
  if (udid.empty() || !ios() || phoneId().empty()) return;
  Json d = h_.cfg()["device"];
  if (d[phoneId()].is(udid)) return;
  if (d.kind() != Json::Object) d = kEmpty;
  d.set(phoneId(), udid);
  h_.setCfg(Json{{"device", d}});
}

// The IPA kept for an app, by its bundle id as installed ("" none).
std::string IosSign::cached(const std::string &bundle) const {
  if (cacheDir_.empty() || !isBundle(bundle)) return "";
  const std::string f = joined(cacheDir_, bundle + ".ipa");
  return isFile(f) ? f : "";
}
// After an install: the IPA it came from is kept. A TwinDesk build installed from a file becomes the TwinDesk this computer
// refreshes with. TwinDesk from the kept copy, or downloaded and kept by the helper: nothing to do.
void IosSign::cache(const Run &r, const Json &done) {
  const std::string &b = done["bundleId"].s();
  if (cacheDir_.empty() || !isBundle(b) || r.ipa.empty() || h_.cfg()["cache"].is(false)) return;
  const std::string to = joined(cacheDir_, isTwinDesk(b) ? kTwinDeskIpa : b + ".ipa");
  if (pathOf(r.ipa).lexically_normal() == pathOf(to).lexically_normal()) return;
  h_.disk([this, alive = alive_, from = r.ipa, to, dir = cacheDir_]() -> std::function<void()> {
    std::error_code e;
    const auto part = pathOf(to + ".part"); // never half of one under its name
    fs::create_directories(pathOf(dir), e);
    if (!fs::copy_file(pathOf(from), part, fs::copy_options::overwrite_existing, e) || (fs::rename(part, pathOf(to), e), e)) fs::remove(part, e);
    return [this, alive, dir] {
      if (!*alive) return;
      if (!h_.cfg()["cache"].is(false)) return changed();
      h_.disk([dir]() -> std::function<void()> { std::error_code e; fs::remove_all(pathOf(dir), e); return [] {}; }); // switched off meanwhile
    };
  });
}

void IosSign::tellPhone() {
  if (!ios()) return;
  const Json v = view();
  // Not seen right now: the apps as last looked at on the device that is this iPhone.
  const std::string u = v["udid"].s(), known = !u.empty() ? u : h_.cfg()["device"][phoneId()].s();
  // Available once switched on here: the device is looked for when a refresh starts (it may be seen over Wi-Fi only then). seen: the
  // system sees it now. on: switched on here (the iPhone's app follows it); switched: just now, by the person here (only then does an
  // iPhone that is on follow it off).
  h_.send(Json{{"on", v["on"]}, {"switched", switched_}, {"t", "sign.info"}, {"available", v["on"].yes() && v["ready"].yes()}, {"seen", !u.empty()}, {"anyIpa", v["anyIpa"]}, {"anisette", v["anisette"]},
    {"keep", v["on"].yes() && v["keep"].yes()}, {"days", v["days"]}, {"apps", known == u ? v["apps"] : listed(known)}, {"busy", bool(run_)}, {"latest", v["latest"]}, {"autoUpdate", v["autoUpdate"]}});
}
void IosSign::changed() { tellPhone(), switched_ = false, h_.changed(); }

// ---- the helper ----

// Every line a short request answers with (appids: the state, then the list).
void IosSign::lines(const Json &req, std::function<void(std::vector<Json>)> done) {
  const auto a = std::make_shared<Ask>();
  a->done = std::move(done);
  const auto over = [this, w = std::weak_ptr<Ask>(a)] {
    const auto a = w.lock();
    if (!a || !asks_.erase(a)) return;
    clock_.cancel(a->timer);
    a->done(std::move(a->got));
  };
  asks_.insert(a);
  a->timer = clock_.after(30000, over);
  if (h_.spawn) a->proc = h_.spawn(kMaxAnswer, [w = std::weak_ptr<Ask>(a)](const Json &m) { if (const auto a = w.lock()) a->got.push_back(m); }, over);
  a->proc ? a->proc->say(req) : over();
}

// The Apple ID's app IDs, read with this computer's copy of the session (nothing is changed at Apple).
void IosSign::listIds() {
  const std::string u = udid();
  const bool has = bool(factsOf(u));
  if ((has && !haveKept([this] { listIds(); })) || !info_ || idsBusy_) return;
  const Json state = has ? kept_[u] : Json();
  if (state.kind() != Json::Object) return ids_ = Json{{"error", "View app IDs needs the developer session stored on this computer"}}, changed();
  idsBusy_ = true, ids_ = flag("loading");
  changed();
  lines(Json{{"op", "appids"}, {"state", state}}, [this, u](std::vector<Json> out) {
    for (const Json &x : out) if (x["ev"].is("state")) {
      const Json st = cleanState(x["state"]);
      if (st && keep()) putKept(u, st);
      break;
    }
    const Json v = out.empty() ? Json() : out.back();
    if (v["ev"].is("appids")) {
      Json l = Json::List{};
      for (size_t k = 0; k < std::min<size_t>(200, v["ids"].list().size()); k++) { const Json &a = v["ids"].at(k); l.push(Json{{"id", str(a["id"])}, {"name", str(a["name"], 100)}, {"expires", numOf(a["expires"])}}); }
      const auto count = [&](const char *k) { return v[k].kind() == Json::Number ? v[k] : Json(); };
      ids_ = Json{{"at", clock_.now()}, {"team", str(v["team"], 20)}, {"teamName", str(v["teamName"], 100)}, {"max", count("max")}, {"available", count("available")}, {"list", l}};
    } else {
      const std::string why = str(v["message"], 300);
      ids_ = Json{{"error", why.empty() ? "Apple didn’t answer" : why}};
    }
    idsBusy_ = false;
    changed();
  });
}

// TwinDesk's own IPA as this computer keeps it (Store IPAs on): the last release downloaded, or a build installed from a file. The
// helper checks it is TwinDesk before using it.
std::string IosSign::twindeskIpa(const std::string &udid) const {
  if (cacheDir_.empty() || h_.cfg()["cache"].is(false)) return "";
  if (const std::string f = joined(cacheDir_, kTwinDeskIpa); isFile(f)) return f;
  const Json *a = twindeskOf(apps_[udid]);
  return a ? cached((*a)["bundleId"].s()) : "";
}
// A refresh of an app that is on the device: the helper installs Apple's new profiles only, and signs and installs the app again
// only when that can't be done (AltStore refreshes the same way).
void IosSign::refreshOnly(Json &req, const std::string &udid, const std::string &bundle) const {
  if (const Json *a = bundle.empty() ? twindeskOf(apps_[udid]) : appOf(apps_[udid], bundle)) req.set("profile_only", (*a)["bundleId"]);
}
// Refresh all: every app on the device in one run (the helper's refresh_all). TwinDesk's IPA is the kept copy or the release;
// another app's is its kept IPA, needed only if it must be signed again. Without other-IPA installs, TwinDesk is the only app.
void IosSign::all(Json &req, const std::string &udid) {
  Json l = Json::List{};
  for (const Json &a : apps_[udid].list()) {
    if (!a["twindesk"].yes() && !info_["anyIpa"].yes()) continue;
    Json one{{"bundle", a["bundleId"]}};
    if (a["twindesk"].yes()) one.set("twindesk", true);
    else if (const std::string f = cached(a["bundleId"].s()); !f.empty()) one.set("ipa", f);
    l.push(std::move(one));
  }
  req.set("refresh_all", l);
  twinDesk(req, udid);
}
// A run that installs TwinDesk itself: from the kept copy, else downloaded and then kept. fresh (an update, or a kept copy older than
// the TwinDesk on the device would be): the latest release is downloaded, and kept in place of the old copy.
void IosSign::twinDesk(Json &req, const std::string &udid, bool fresh) const {
  const std::string f = fresh || update(udid).kind() == Json::Object ? "" : twindeskIpa(udid);
  if (!f.empty()) req.set("twindesk_ipa", f);
  else if (!cacheDir_.empty() && !h_.cfg()["cache"].is(false)) req.set("save_ipa", joined(cacheDir_, kTwinDeskIpa));
}

// The devices the system sees and what's sideloaded on the one this session is with.
void IosSign::look(Then done) {
  if (!done) done = [] {};
  if (!h_.spawn || stopped_ || looking_) return done();
  if (!on()) { // off: nothing is looked at, and the apps last seen are forgotten
    devices_ = Json::List{}, apps_ = kEmpty;
    if (js::truthy(h_.cfg()["apps"])) h_.setCfg(Json{{"apps", Json()}});
    return changed(), done();
  }
  looking_ = true;
  release(); // at most every 6 hours
  lines(Json{{"op", "devices"}}, [this, done](std::vector<Json> l) {
    devices_ = Json::List{};
    const Json d = l.empty() ? Json() : l.back();
    for (size_t k = 0; k < std::min<size_t>(20, d["devices"].list().size()); k++) {
      const Json &x = d["devices"].at(k);
      if (isUdid(x["udid"].s())) devices_.push(Json{{"udid", x["udid"]}, {"name", str(x["name"], 80)}, {"usb", x["usb"].yes()}, {"wifi", js::truthy(x["ip"])}});
    }
    // The apps on the device this session is with; with an iPhone connected and more than one device seen, on each (at most 5), so
    // its TwinDesk tells which one it is (byPhone).
    std::vector<std::string> which;
    const std::string first = udid();
    if (!first.empty() && !(ios() && devices_.list().size() > 1)) which = {first};
    else for (size_t k = 0; k < std::min<size_t>(5, devices_.list().size()); k++) which.push_back(devices_.at(k)["udid"].s());
    std::reverse(which.begin(), which.end());
    looked(std::move(which), done);
  });
}
void IosSign::looked(std::vector<std::string> which, Then done) {
  if (!which.empty()) {
    const std::string u = which.back();
    which.pop_back();
    return lines(Json{{"op", "apps"}, {"udid", u}}, [this, u, which, done](std::vector<Json> l) {
      if (!l.empty() && l.back()["apps"].kind() == Json::Array) {
        Json a = cleanApps(Json{{u, l.back()["apps"]}})[u];
        if (a.kind() != Json::Array) a = Json::List{};
        std::stable_sort(a.items().begin(), a.items().end(), [](const Json &p, const Json &q) { return p["expires"].num() < q["expires"].num(); });
        apps_.set(u, std::move(a));
      }
      looked(which, done);
    });
  }
  saveApps();
  const std::string u = udid();
  remember(u);
  if (!u.empty() && seed_ && !pending_) pending_ = Json{{"udid", u}, {"state", std::exchange(seed_, Json())}}, handOver();
  looking_ = false;
  changed();
  automatic();
  sayExpired();
  done();
}

// The anisette server a sign-in uses: the person's own (Sign-in server), else the helper's.
std::string IosSign::anisette() const { return h_.cfg()["server"] ? h_.cfg()["server"].s() : info_["anisette"].s(); }

// A signing run: the request's first line in, its events out to event() until it ends.
void IosSign::start(const std::string &from, const std::string &udid, Json req) {
  last_ = Json();
  if (const std::string a = anisette(); !a.empty()) req.set("anisette", a); // a session kept goes on with the server it was made with (the helper)
  if (run_) return; // never: ready() says so before
  run_ = std::make_unique<Run>();
  Run *const r = run_.get();
  r->from = from, r->udid = udid, r->ipa = req["ipa"].s();
  if (req.has("refresh_all")) {
    r->items = Json::List{};
    for (const Json &a : req["refresh_all"].list()) {
      const Json *app = appOf(apps_[udid], a["bundle"].s());
      r->items.push(Json{{"bundleId", a["bundle"]}, {"name", app && (*app)["name"] ? (*app)["name"] : a["bundle"]}, {"twindesk", a["twindesk"].yes()}, {"status", "wait"}});
    }
  }
  r->proc = h_.spawn(kMaxLine * 2, [this, r](const Json &m) { if (run_.get() == r && m["ev"].kind() == Json::String) event(m); }, [this, r] { if (run_.get() == r) end(Json{{"kind", "other"}, {"message", "The signing helper stopped"}}); });
  if (!r->proc) return end(Json{{"kind", "other"}, {"message", "The signing helper didn’t start"}});
  r->proc->say(req);
  changed();
}

void IosSign::event(const Json &ev) {
  Run &r = *run_;
  const bool toPhone = r.from == "phone";
  const std::string &e = ev["ev"].s();
  const auto seen = [&] {
    for (const Json &x : r.seen.list()) if (x.is(r.step)) return;
    r.seen.push(r.step);
  };
  const auto asks = [&](Json n) { r.need = std::move(n), needNo_++; };
  if (e == "key") {
    if (toPhone) h_.send(Json{{"t", "sign.key"}, {"pub", b64(ev["pub"], 64)}});
    return;
  }
  if (e == "step") r.step = str(ev["step"], 20), r.percent = 0, r.need = Json(), seen();
  else if (e == "progress") {
    std::string step = str(ev["step"], 20);
    if (step.empty()) step = "install";
    if (step != r.step) r.step = step, r.need = Json(), seen();
    r.percent = std::max(0.0, std::min(100.0, numOf(ev["percent"])));
  } else if (e == "need2fa") {
    Json l = Json::List{};
    for (size_t k = 0; k < std::min<size_t>(10, ev["numbers"].list().size()); k++) l.push(Json{{"id", numOf(ev["numbers"].at(k)["id"])}, {"number", str(ev["numbers"].at(k)["number"], 40)}});
    asks(Json{{"what", "code"}, {"sms", ev["sms"].yes()}, {"error", str(ev["error"])}, {"numbers", l}});
  } else if (e == "needcert") {
    // Any of them may be revoked, when the person picks it: another tool's only after a warning.
    Json l = Json::List{};
    for (size_t k = 0; k < std::min<size_t>(20, ev["certs"].list().size()); k++) {
      const Json &c = ev["certs"].at(k);
      l.push(Json{{"serial", str(c["serial"], 80)}, {"name", str(c["name"], 100)}, {"machine", str(c["machine"], 100)}, {"expires", numOf(c["expires"])}, {"ours", c["ours"].yes() || c["machine"].is("TwinDesk")}});
    }
    asks(Json{{"what", "cert"}, {"certs", l}});
  } else if (e == "state") {
    if (!toPhone) return gotState(r.udid, cleanState(ev["state"])); // else sealed: the iPhone's to open
  } else if (e == "note") return r.note = str(ev["message"], 300), changed(); // said on this page only
  else if (e == "item") {
    // One app of a Refresh all: profile (asked of Apple), sign, done, skip or failed.
    const std::string status = str(ev["status"], 10), id = str(ev["bundleId"]);
    Json *it = nullptr;
    for (Json &x : r.items.items()) if (x["bundleId"].is(id)) { it = &x; break; }
    const bool over = status == "done" || status == "skip" || status == "failed";
    if (!it || (!over && status != "profile" && status != "sign")) return;
    add(*it, Json{{"status", status}, {"expires", numOf(ev["expires"])}, {"kind", str(ev["kind"], 20)}, {"message", str(ev["message"], 300)}, {"detail", str(ev["detail"], 300)}, {"until", numOf(ev["until"])}, {"profileOnly", ev["profileOnly"].yes()}});
    if (over) tried_[r.udid + " " + id] = clock_.now();
    if (toPhone) h_.send(Json{{"t", "sign.ev"}, {"ev", "item"}, {"bundleId", id}, {"name", (*it)["name"]}, {"status", status}, {"expires", (*it)["expires"]}, {"kind", (*it)["kind"]}, {"message", (*it)["message"]}, {"until", (*it)["until"]}});
    return changed();
  } else if (e == "done") {
    r.finished = Json{{"expires", numOf(ev["expires"])}, {"bundleId", str(ev["bundleId"])}, {"device", str(ev["device"], 80)}, {"profileOnly", ev["profileOnly"].yes()}};
    if (ev["all"].yes()) add(r.finished, Json{{"all", true}, {"done", numOf(ev["done"])}, {"skipped", numOf(ev["skipped"])}, {"failed", numOf(ev["failed"])}});
  } else if (e == "error") {
    const std::string kind = str(ev["kind"], 20);
    r.failed = Json{{"kind", kind.empty() ? "other" : kind}, {"code", ev["code"].kind() == Json::Number ? ev["code"] : Json()}, {"message", str(ev["message"], 300)}, {"detail", str(ev["detail"], 300)}};
  } else return;
  // The iPhone gets the events as they are (its sealed state among them), cut to what it shows.
  if (toPhone) {
    Json out{{"t", "sign.ev"}, {"ev", e}};
    if (e == "state") out.set("box", b64(ev["box"], kMaxLine));
    else if (e == "need2fa" || e == "needcert") add(out, r.need);
    else if (e == "done") add(out, r.finished);
    else if (e == "error") add(out, r.failed);
    else add(out, Json{{"step", r.step}, {"percent", r.percent}});
    h_.send(out);
  }
  // The helper's last word (its state came before it): the run is over, whatever it does next.
  if (r.failed.kind() == Json::Object || r.finished.kind() == Json::Object) return end(Json(r.failed), Json(r.finished));
  changed();
}

// A state made by a run answered here: for the iPhone's app (now, or when it connects) and, when this computer keeps a copy, the vault.
void IosSign::gotState(const std::string &udid, const Json &state) {
  if (state.kind() != Json::Object || udid.empty()) return;
  pending_ = Json{{"udid", udid}, {"state", state}};
  if (on()) whenVault([this, udid, state] { if (keep()) putKept(udid, state); });
  handOver();
}
void IosSign::handOver() {
  if (pending_.kind() != Json::Object || !ios() || !pending_["udid"].is(udid())) return;
  h_.send(Json{{"t", "sign.keep"}, {"state", pending_["state"]}});
  pending_ = Json();
  h_.handed();
}

void IosSign::end(const Json &failed, const Json &done) {
  if (!run_) return;
  const std::unique_ptr<Run> r = std::move(run_); // with it the helper
  r->proc.reset();
  const bool bad = failed.kind() == Json::Object;
  if (!bad && done.kind() == Json::Object) {
    cache(*r, done);
    if (r->from == "phone") remember(r->udid); // the device this iPhone's app is on, for the next time it isn't on its cable
  }
  // Why it failed, for the log: no Apple ID, address or token in it.
  if (bad && !failed["kind"].is("stopped")) h_.log("[iossign] " + r->from + ", step " + r->step + ": " + str(failed["kind"], 30) + (failed["code"] ? " " + Json::number(failed["code"].num()) : "") + ": " + plain(failed["message"].s() + " " + failed["detail"].s()));
  last_ = bad ? Json{{"error", failed}, {"from", r->from}} : Json{{"done", done.kind() == Json::Object ? done : kEmpty}, {"from", r->from}, {"at", clock_.now()}};
  if (r->items.kind() == Json::Array) last_.set("items", r->items); // Refresh all: how each app went
  if (bad && r->from == "phone" && failed["kind"].is("gone")) last_ = Json();
  changed();
  look();
}

// ---- runs ----

// An IPA the person picked: a file of theirs ending in .ipa, as it is on disk.
std::string IosSign::ipa(const std::string &path, bool fromPhone, double size) const {
  if (path.empty()) return "";
  std::error_code e;
  const fs::path real = fs::canonical(path[0] == '~' ? pathOf(home().u8string() + path.substr(1)) : fs::absolute(pathOf(path), e), e);
  if (e || !fs::is_regular_file(real, e)) return "";
  const std::string r = real.u8string();
  std::string ext = r.size() > 4 ? r.substr(r.size() - 4) : "";
  for (char &c : ext) c = char(tolower(uint8_t(c)));
  const uintmax_t n = fs::file_size(real, e);
  if (e || ext != ".ipa" || n > kMaxIpa) return "";
  if (!fromPhone) return r;
  const std::string mine = fs::canonical(home(), e).u8string() + char(fs::path::preferred_separator);
  return e || r.compare(0, mine.size(), mine) != 0 || (size != 0 && double(n) != size) ? "" : r;
}

std::string IosSign::ready(const std::function<void(const Json &)> &no) {
  const auto say = [&](const char *message, const char *kind = "other") { return no(Json{{"kind", kind}, {"message", message}}), std::string(); };
  if (!info_) return say("The signing helper isn’t in this build");
  if (!on()) return say("TwinDesk iPhone is off on this computer");
  if (run_) return say("A refresh is already running", "busy");
  const std::string u = udid();
  if (u.empty()) return say(!devices_.list().empty() ? "Choose which iPhone this is on the computer" : "This computer doesn’t see the iPhone: connect its cable once and tap Trust", "device");
  return u;
}

// The iPhone asks for a refresh (or an install of a file it sent): sealed from here on. The iPhone just came to the front for it (a
// notification tapped): the system may see it over Wi-Fi only a moment later, so it's looked for a while first.
void IosSign::phoneStart(const Json &m, int64_t until) {
  if (!info_ || !on() || run_ || !udid().empty() || !ios() || clock_.now() >= until) return phoneGo(m);
  h_.send(Json{{"t", "sign.ev"}, {"ev", "step"}, {"step", "find"}, {"percent", 0}});
  look([this, m, until] { udid().empty() ? void(clock_.after(4000, [this, alive = alive_, m, until] { if (*alive) phoneStart(m, until); })) : phoneStart(m, until); });
}
void IosSign::phoneGo(const Json &m) {
  const auto fail = [this](const Json &e) {
    Json o{{"t", "sign.ev"}, {"ev", "error"}};
    add(o, e), h_.send(o);
  };
  const auto no = [&](const char *why) { fail(Json{{"kind", "other"}, {"message", why}}); };
  const std::string u = ready(fail);
  if (u.empty()) return;
  Json req{{"op", "install"}, {"sealed", true}, {"udid", u}};
  if (m["fresh"].yes()) req.set("new_cert", true); // Start over, from the iPhone: TwinDesk's certificate revoked, a new one made
  // An app installed from here before, by its kept IPA; TwinDesk itself too when its IPA is kept (a build installed from a file
  // stays that build), else TwinDesk's latest release.
  const bool app = js::truthy(m["app"]), file = js::truthy(m["ipa"]), any = info_["anyIpa"].yes();
  const std::string bundle = str(m["app"]), again = app ? cached(bundle) : "";
  if (m["all"].yes()) all(req, u); // Refresh all, asked on the iPhone
  else if (m["update"].yes() && !app && !file) twinDesk(req, u, true); // Update TwinDesk: the release, signed and installed
  else if (!app && !file) twinDesk(req, u), refreshOnly(req, u);
  else if (!again.empty() && any) req.set("ipa", again), refreshOnly(req, u, bundle);
  else if (app && any && appOf(apps_[u], bundle)) req.set("no_ipa", true), refreshOnly(req, u, bundle);
  else if (app) return no("That app isn’t on the device");
  else if (!any) return no("This computer’s TwinDesk only installs TwinDesk");
  else {
    const std::string f = ipa(str(m["ipa"]["path"], 1000), true, numOf(m["ipa"]["size"]));
    if (f.empty()) return no("That file isn’t on the computer yet");
    req.set("ipa", f);
  }
  start("phone", u, std::move(req));
}

void IosSign::saidLast(Json l) { last_ = std::move(l), h_.changed(); }
std::function<void(const Json &)> IosSign::failHere(const char *from) {
  return [this, from](const Json &e) { saidLast(Json{{"error", e}, {"from", from}}); };
}

// Typed in this window: {email, password}. Nothing of it is kept.
void IosSign::signIn(const Json &o) {
  const std::string u = ready(failHere("here"));
  if (u.empty()) return;
  Json req{{"op", "install"}, {"udid", u}, {"email", str(o["email"])}, {"password", str(o["password"], 500)}};
  if (pending_["udid"].is(u)) req.set("state", pending_["state"]); // the same certificate and identity as before
  else if (factsOf(u).kind() == Json::Object) {
    if (!haveKept([this, o] { signIn(o); })) return;
    if (kept_.has(u)) req.set("state", kept_[u]);
  }
  if (!ipa_.empty()) req.set("ipa", ipa_);
  else twinDesk(req, u);
  ipa_.clear();
  start("here", u, std::move(req));
}

// A saved session to install with instead of the password: this device's kept copy, else one this computer keeps for another device
// (the same Apple ID registers this one too). {udid, email} or null.
Json IosSign::saved(const std::string &udid) {
  if (udid.empty() || !keep()) return Json();
  const auto ok = [&](const Json &f) { return js::truthy(f["signedIn"]) && (!js::truthy(f["until"]) || numOf(f["until"]) > double(clock_.now())); };
  if (const Json own = factsOf(udid); ok(own)) return Json{{"udid", udid}, {"email", own["email"].s()}};
  for (const auto &[u, f] : h_.cfg()["keptFacts"].map()) if (u != udid && ok(f)) return Json{{"udid", u}, {"email", str(f["email"])}};
  return Json();
}

// Install (Install, Reinstall, an IPA chosen here) with the saved session: no Apple ID or password typed. The state it makes is this
// device's, kept and handed to its app as a sign-in's is.
void IosSign::installSaved() {
  const std::string u = ready(failHere("here"));
  if (u.empty()) return;
  const Json s = saved(u);
  if (s.kind() == Json::Object && !haveKept([this] { installSaved(); })) return;
  const Json state = s.kind() == Json::Object ? kept_[s["udid"].s()] : Json();
  if (state.kind() != Json::Object) return failHere("here")(Json{{"kind", "auth"}, {"message", "No saved session: sign in with your Apple ID and password"}});
  Json req{{"op", "install"}, {"udid", u}, {"state", state}};
  if (!ipa_.empty()) req.set("ipa", ipa_);
  else twinDesk(req, u);
  ipa_.clear();
  start("here", u, std::move(req));
}

// With this computer's kept copy, no iPhone app needed.
void IosSign::refreshKept(bool update) {
  const std::string u = ready(failHere("kept"));
  if (u.empty() || !haveKept([this, update] { refreshKept(update); }) || !kept_.has(u)) return;
  if (!js::truthy(h_.cfg()["keptFacts"])) saveFacts(); // a copy kept before the facts were
  Json req{{"op", "install"}, {"udid", u}, {"state", kept_[u]}};
  if (update) return twinDesk(req, u, true), start("kept", u, std::move(req));
  if (!ipa_.empty()) req.set("ipa", ipa_);
  else if (noIpa_) req.set("no_ipa", true);
  else twinDesk(req, u);
  if (ipa_.empty() || !only_.empty()) refreshOnly(req, u, only_); // a new IPA chosen: installed as it is
  ipa_.clear(), only_.clear(), noIpa_ = false;
  start("kept", u, std::move(req));
}

// Refresh now, whichever way there is: the kept copy, or the iPhone's app. Only near over Bluetooth: it's invited, and asked once it's back.
void IosSign::refresh() {
  if (factsOf(udid()).kind() == Json::Object) return refreshKept();
  if (signedIn() && ipa_.empty()) return want(flag("now"));
  if (ios() || nearList().list().empty()) return;
  queued_ = flag("now"), invitedAt_ = 0;
  invite();
  saidLast(Json{{"info", "Waking TwinDesk on the iPhone over Bluetooth…"}});
}
// Refresh all: this computer's copy of the session, or the iPhone's app (asked now; it starts the run with sign.start {all}).
void IosSign::refreshAll(bool read) { // read: it waited for the vault
  const std::string u = udid();
  if (read && keep() && !js::truthy(h_.cfg()["keptFacts"])) saveFacts(); // also when the iPhone's own run came first meanwhile
  if (run_ || !info_) return;
  if (read || factsOf(u).kind() == Json::Object) {
    if (ready(failHere("kept")).empty() || !haveKept([this] { refreshAll(true); })) return;
    if (!js::truthy(h_.cfg()["keptFacts"])) saveFacts();
    if (!kept_.has(u)) return;
    Json req{{"op", "install"}, {"udid", u}, {"state", kept_[u]}};
    return all(req, u), start("kept", u, std::move(req));
  }
  const Json both{{"now", true}, {"all", true}};
  if (signedIn()) return want(both);
  if (ios() || nearList().list().empty()) return;
  queued_ = both, invitedAt_ = 0;
  invite();
  saidLast(Json{{"info", "Waking TwinDesk on the iPhone over Bluetooth…"}});
}

// Expired apps signed again, all in one run (Refresh all): with the saved session, an Apple ID and password typed here, or the
// iPhone's own App refresh when TwinDesk there still runs. udid: the device the page showed, picked first when several are seen.
void IosSign::revive(const Json &o) {
  if (run_ || !info_) return;
  if (o["udid"].kind() == Json::String && !o["udid"].is(udid()) && sees(o["udid"].s())) set(Json{{"udid", o["udid"]}});
  const auto fail = failHere("here");
  const std::string u = ready(fail);
  if (u.empty()) return;
  Json req{{"op", "install"}, {"udid", u}};
  all(req, u);
  if (req["refresh_all"].list().empty()) return fail(Json{{"kind", "other"}, {"message", "There’s nothing to refresh on the device"}});
  for (const Json &a : req["refresh_all"].list()) tried_[u + " " + a["bundle"].s()] = clock_.now();
  revive(o, u, std::move(req));
}
// The same once the vault is read, with the apps as they were when it was asked for: they may be read again meanwhile.
void IosSign::revive(const Json &o, const std::string &u, Json req) {
  if (run_ || !info_) return;
  const auto fail = failHere("here");
  std::string email = o["email"].s();
  const auto space = [](char c) { return c == ' ' || (c >= 9 && c <= 13); };
  while (!email.empty() && space(email.back())) email.pop_back();
  while (!email.empty() && space(email[0])) email.erase(0, 1);
  if (!email.empty() && o["password"].kind() == Json::String && o["password"]) {
    req.set("email", js::cut(email, 200)), req.set("password", str(o["password"], 500));
    if (pending_["udid"].is(u)) req.set("state", pending_["state"]); // the same certificate and identity as before
    else if (factsOf(u).kind() == Json::Object) {
      if (!haveKept([this, o, u, req] { revive(o, u, req); })) return;
      if (kept_.has(u)) req.set("state", kept_[u]);
    }
    return start("here", u, std::move(req));
  }
  if (const Json s = saved(u); s.kind() == Json::Object) {
    if (!haveKept([this, o, u, req] { revive(o, u, req); })) return;
    if (kept_.has(s["udid"].s())) return req.set("state", kept_[s["udid"].s()]), start("kept", u, std::move(req));
  }
  if (signedIn()) return want(Json{{"now", true}, {"all", true}});
  fail(Json{{"kind", "auth"}, {"message", "No saved session: sign in with your Apple ID and password"}});
}

// Expired apps on a device: the one this session is with (or picked) when it has any; else, as last looked at, a device whose
// TwinDesk has expired (seen: the system sees it now). null: none.
Json IosSign::expired(const std::string &udid) const {
  const double now = double(clock_.now()) / 1000;
  const auto out = [&](const std::string &u) {
    Json l = Json::List{};
    for (const Json &a : apps_[u].list()) if (a["expires"] && a["expires"].num() <= now) l.push(Json{{"bundleId", a["bundleId"]}, {"name", a["name"]}, {"expires", a["expires"]}, {"twindesk", a["twindesk"]}});
    return l;
  };
  const auto name = [&](const std::string &u) {
    for (const Json &d : devices_.list()) if (d["udid"].is(u)) return d["name"].s();
    return std::string();
  };
  if (!udid.empty()) {
    const Json l = out(udid);
    return l.list().empty() ? Json() : Json{{"udid", udid}, {"name", name(udid)}, {"seen", true}, {"apps", l}};
  }
  for (auto it = apps_.map().rbegin(); it != apps_.map().rend(); ++it) if (const Json l = out(it->first); twindeskOf(l)) return Json{{"udid", it->first}, {"name", name(it->first)}, {"seen", sees(it->first)}, {"apps", l}};
  return Json();
}
// TwinDesk has expired on a device and nothing here started its refresh: said once for each expiry (cfg.told).
void IosSign::sayExpired() {
  owed_ = !run_ && on() && (reading_ || (h_.possible && asked_ && possible_ < 0)); // a refresh may be about to start: once the vault has answered
  if (run_ || owed_ || !on()) return;
  const Json x = expired(udid()), *td = twindeskOf(x["apps"]);
  if (!td) return;
  const std::string key = x["udid"].s() + " " + Json::number((*td)["expires"].num());
  if (h_.cfg()["told"].is(key)) return;
  h_.setCfg(Json{{"told", key}});
  h_.expired(Json{{"udid", x["udid"]}, {"name", x["name"]}, {"seen", x["seen"]}});
}

// Update TwinDesk on the device to the latest release: this computer's copy, or the iPhone's app.
void IosSign::updateTwinDesk() {
  const std::string u = udid();
  if (run_ || !info_ || update(u).kind() != Json::Object) return;
  tried_[u + " update"] = clock_.now();
  if (js::truthy(factsOf(u)["signedIn"])) return refreshKept(true);
  if (signedIn()) want(Json{{"now", true}, {"update", latest_}});
}
// One app again, from its kept IPA: with this computer's copy of the session, or by asking the iPhone. Without its IPA too: a refresh
// installs Apple's new profiles only, and the IPA is needed only when the app has to be signed again (the helper says so then).
void IosSign::refreshApp(const std::string &bundle) {
  const std::string file = cached(bundle), u = udid();
  if (u.empty() || run_ || !info_ || !info_["anyIpa"].yes() || !appOf(apps_[u], bundle)) return;
  tried_[u + " " + bundle] = clock_.now();
  if (js::truthy(factsOf(u)["signedIn"])) return ipa_ = file, only_ = bundle, noIpa_ = file.empty(), refreshKept();
  if (signedIn()) want(Json{{"now", true}, {"app", bundle}});
}
// An IPA chosen in this window ("" none): the next run typed here, or with the kept copy, installs it.
void IosSign::setIpa(const std::string &file) { ipa_ = !file.empty() && info_["anyIpa"].yes() ? ipa(file) : "", h_.changed(); }

// One action from the window: {a: 'look' | 'set' | 'signin' | 'installSaved' | 'refresh' | 'answer' | 'stop' | 'ipa', …}.
void IosSign::act(const Json &o) {
  const std::string &a = o["a"].s();
  if (a == "look") look();
  else if (a == "set") set(o);
  else if (a == "signin") signIn(o);
  else if (a == "installSaved") installSaved();
  else if (a == "refresh") refresh();
  else if (a == "all") refreshAll();
  else if (a == "revive") revive(o);
  else if (a == "update") updateTwinDesk();
  else if (a == "release") release(true);
  else if (a == "answer") answer(o);
  else if (a == "stop") stop();
  else if (a == "ipa") setIpa("");
  else if (a == "app") refreshApp(str(o["bundleId"]));
  else if (a == "appids") listIds();
}

// An answer typed here to a run answered here: {code} | {sms} | {devices} | {resend} | {revoke: [serial]} | {abort}.
void IosSign::answer(const Json &a) {
  if (!run_ || run_->from == "phone" || run_->need.kind() != Json::Object || a.kind() != Json::Object) return;
  Json out = kEmpty;
  if (a["code"].kind() == Json::String) {
    std::string c;
    for (const char x : a["code"].s()) if (x >= '0' && x <= '9' && c.size() < 8) c += x;
    out.set("code", c);
  } else if (a["sms"].kind() == Json::Number && std::floor(a["sms"].num()) == a["sms"].num()) out.set("sms", a["sms"]);
  else if (a["devices"].yes()) out.set("devices", true);
  else if (a["resend"].yes()) out.set("resend", true);
  else if (a["revoke"].kind() == Json::Array) { // another tool's only after its warning (the window's dialog)
    Json l = Json::List{};
    for (const Json &s : a["revoke"].list()) for (const Json &c : run_->need["certs"].list()) if (s.kind() == Json::String && c["serial"].is(s.s())) { l.push(s); break; }
    out.set("revoke", l);
  } else out.set("abort", true);
  run_->need = Json();
  if (run_->proc) run_->proc->say(out);
  h_.changed();
}
void IosSign::stop() { if (run_) end(Json{{"kind", "stopped"}, {"message", "Stopped"}}); }

int64_t IosSign::triedAt(const std::string &key) const {
  const auto i = tried_.find(key);
  return i == tried_.end() ? 0 : i->second;
}
// Time for it? An app runs out within cfg.days (TwinDesk, and with cfg.which 'all' every app here): this computer's copy does it, or
// the iPhone's app is asked (it decides: its own switch, cfg.how, and only while it's unlocked). With cfg.which 'all' and other apps
// installable, one due app refreshes them all, as AltStore does: one sign-in, every app's new profile. Not in a session but near over
// Bluetooth: invited, and asked once it's back.
void IosSign::automatic() {
  const Json &c = h_.cfg();
  if (!on() || c["auto"].is(false) || run_ || !info_) return;
  const std::string u = udid();
  const int64_t t = clock_.now();
  const double days = daysOf(c);
  const auto soon = [&](const Json &expires) { return expires && expires.num() * 1000 - double(t) <= days * 86400000; };
  const auto rested = [&](const std::string &key) { return t - triedAt(key) >= int64_t(retryOf(c)) * 3600 * 1000; };
  const Json apps = u.empty() ? Json(Json::List{}) : apps_[u]; // a copy: a run may look again
  const bool viaPhone = signedIn() && phone_["auto"].yes();
  // Update TwinDesk by itself (cfg.update): before any refresh, as installing the release refreshes it too.
  if (c["update"].yes() && update(u).kind() == Json::Object && rested(u + " update")) {
    const bool viaCopy = js::truthy(factsOf(u)["signedIn"]);
    if (viaCopy || viaPhone) {
      tried_[u + " update"] = t;
      return viaCopy ? refreshKept(true) : want(Json{{"update", latest_}});
    }
  }
  const bool every = !c["which"].is("twindesk") && info_["anyIpa"].yes(); // every app here, not only TwinDesk
  Json due;
  for (const Json &a : apps.list()) if (soon(a["expires"]) && (a["twindesk"].yes() || every) && rested(u + " " + a["bundleId"].s())) { due = a; break; }
  const bool found = due.kind() == Json::Object;
  // The system doesn't see the device (no cable, no Wi-Fi sync right now), but the iPhone said when its TwinDesk runs out: asked
  // anyway, as it comes to the front for it and is seen then.
  const bool phoneDue = u.empty() && ios() && phone_.kind() == Json::Object && soon(phone_["expires"]) && rested("phone " + phoneId());
  if (!found && !phoneDue) {
    // Not in a session: an iPhone near over Bluetooth is woken when this computer has a copy of its apps' dates and one is due (its
    // session then comes back, and with it this check).
    if (!ios()) for (const auto &[k, l] : apps_.map()) for (const Json &a : l.list()) if (a["twindesk"].yes() && soon(a["expires"])) return invite();
    return;
  }
  const bool viaCopy = js::truthy(factsOf(u)["signedIn"]);
  if (!viaPhone && !viaCopy) return;
  // One due, others here: one Refresh all run, so every app gets its new profile together.
  if (every && found && apps.list().size() > 1) {
    for (const Json &x : apps.list()) tried_[u + " " + x["bundleId"].s()] = t;
    return viaCopy ? refreshAll() : want(Json{{"all", true}, {"expires", due["expires"]}});
  }
  if (phoneDue) {
    tried_["phone " + phoneId()] = t;
    return want(Json{{"expires", phone_["expires"]}, {"all", every}}); // the iPhone knows its own apps
  }
  const std::string bundle = due["bundleId"].s();
  tried_[u + " " + bundle] = t;
  if (!due["twindesk"].yes()) { // only with other apps installable
    const std::string file = cached(bundle);
    if (viaCopy) return ipa_ = file, only_ = bundle, noIpa_ = file.empty(), refreshKept();
    return want(Json{{"app", bundle}, {"expires", due["expires"]}});
  }
  if (viaCopy) return refreshKept();
  want(Json{{"expires", due["expires"]}});
}

// ---- settings ----

void IosSign::set(const Json &o, bool fromPhone) {
  if (o.kind() != Json::Object) return;
  Json patch = kEmpty;
  const auto is = [&](const char *k) { return o[k].kind() == Json::Bool; };
  if (is("on")) {
    patch.set("on", o["on"]);
    if (!fromPhone && o["on"].yes() != on()) switched_ = true;
    if (o["on"].yes()) clock_.after(0, [this, alive = alive_] { if (*alive) boot(); });
    else stop();
    if (!o["on"].yes()) keptRead_ = true, kept_ = kEmpty, saveKept(), pending_ = Json(), queued_ = Json(); // off: nothing of it stays here (the Keep a copy setting does)
  }
  if (o["server"].kind() == Json::String && !fromPhone) if (const auto u = serverUrl(o["server"].s())) patch.set("server", *u);
  if (is("auto")) patch.set("auto", o["auto"]);
  if (is("update")) patch.set("update", o["update"]);
  if (const double d = o["days"].kind() == Json::Number ? o["days"].num() : 0; d >= 1 && d <= 6 && std::floor(d) == d) patch.set("days", o["days"]);
  if (o["how"].is("ask") || o["how"].is("self")) patch.set("how", o["how"]);
  if (o["which"].is("all") || o["which"].is("twindesk")) patch.set("which", o["which"]);
  for (const int h : kRetryHours) if (o["retry"].is(h)) patch.set("retry", h), tried_.clear();
  if (is("cache")) {
    patch.set("cache", o["cache"]);
    if (!o["cache"].yes() && !cacheDir_.empty()) h_.disk([this, alive = alive_, dir = cacheDir_]() -> std::function<void()> { // switched off: the kept IPAs go
      std::error_code e;
      fs::remove_all(pathOf(dir), e);
      return [this, alive] { if (*alive) changed(); };
    });
  }
  if (is("keep")) {
    if (!o["keep"].yes()) patch.set("keep", false), keptRead_ = true, kept_ = kEmpty, saveKept(); // switched off: this computer's copies go
    else if (vaultOk()) patch.set("keep", true);
    else if (h_.possible && possible_ < 0) whenVault([this] { if (vaultOk()) set(flag("keep")); });
  }
  if (o["udid"].kind() == Json::String && sees(o["udid"].s())) {
    if (ios() && !phoneId().empty()) {
      Json d = h_.cfg()["device"];
      if (d.kind() != Json::Object) d = kEmpty;
      d.set(phoneId(), o["udid"]), patch.set("device", d);
    } else patch.set("alone", o["udid"]);
  }
  h_.setCfg(patch);
  if ((patch["keep"].yes() || patch["on"].yes()) && keep() && ios()) tellPhone(); // the iPhone sends its copy
  look();
  changed();
}

void IosSign::close() {
  stopped_ = true;
  if (timer_) clock_.cancel(std::exchange(timer_, 0));
  stop();
}

} // namespace td
