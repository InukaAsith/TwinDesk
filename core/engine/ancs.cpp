// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "ancs.h"
#include "ancscall.h"
#include "ancspeople.h"
#include "jstext.h"

namespace td {
namespace {
// Apple's services and what they're written and say through; small letters, as the helpers match them.
constexpr const char *kNotifications = "9fbf120d-6301-42d9-8c58-25e699a21dbd", *kControl = "69d1d8f3-45e1-49a8-9821-9bbdfdaad9d9", *kData = "22eac6e9-24d6-4bb5-be44-b36ace7c7bfb",
                      *kRemote = "9b3c81d8-57b1-4a8a-b8df-0e56f7ca51c2", *kEntity = "2f7cabce-808d-411f-9a0c-bb92ba96c102", *kBattery = "00002a19-0000-1000-8000-00805f9b34fb";
enum { kSilent = 1, kBefore = 4, kPositive = 8, kNegative = 16 };
enum { kIncoming = 1, kMissed = 2, kSocial = 4 };
constexpr const char *kSignals[] = {"notif", "call", "media", "battery"};
constexpr const char *kSms = "com.apple.MobileSMS";

std::string text(std::string_view b) { // TextDecoder's: a mark at its start goes
  return js::utf8(b.substr(0, 3) == "\xef\xbb\xbf" ? b.substr(3) : b);
}
uint32_t u32(const std::string &b, size_t at) { return uint32_t(uint8_t(b[at])) | uint32_t(uint8_t(b[at + 1])) << 8 | uint32_t(uint8_t(b[at + 2])) << 16 | uint32_t(uint8_t(b[at + 3])) << 24; }
std::string le(uint32_t v) { return {char(v), char(v >> 8), char(v >> 16), char(v >> 24)}; }
// (which, how long in two bytes, it) again and again; one that's cut off is left out.
std::map<int, std::string> tuples(const std::string &b, size_t at) {
  std::map<int, std::string> o;
  while (at + 3 <= b.size()) {
    const size_t len = uint8_t(b[at + 1]) | size_t(uint8_t(b[at + 2])) << 8;
    if (at + 3 + len > b.size()) break;
    o[uint8_t(b[at])] = text(std::string_view(b).substr(at + 3, len));
    at += 3 + len;
  }
  return o;
}
bool mode(const Json &m) { return m.is("app") || m.is("hybrid") || m.is("ancs"); }
bool any(const Json &a) { return std::any_of(std::begin(kSignals), std::end(kSignals), [&](const char *k) { return js::truthy(a[k]); }); }
std::string cut(const Json &v, size_t n) { return js::cut(js::orNone(v), n); }
bool hex(const std::string &s, size_t least, size_t most, const char *also) {
  return s.size() >= least && s.size() <= most && std::all_of(s.begin(), s.end(), [&](char c) { return isxdigit(uint8_t(c)) || (c && strchr(also, c)); });
}
} // namespace

// ---- the bytes ----

void AncsFeed::want(Want w) {
  const bool media = w.media && !want_.media;
  want_ = w;
  if (ready_ && media) subscribe();
}
void AncsFeed::reset() {
  ready_ = false, asked_.clear(), calls_.clear(), appsAsked_.clear(), track_ = {}, player_ = {};
}
void AncsFeed::ready() {
  ready_ = true;
  if (want_.media) subscribe();
}
void AncsFeed::closed() {
  reset(); // the apps' names are the phone's: kept
  h_.call(Json());
}
void AncsFeed::subscribe() {
  h_.write(kEntity, std::string("\0\0\1", 3));     // the player: its name, how it plays
  h_.write(kEntity, std::string("\2\0\1\2\3", 5)); // the track: artist, album, title, how long
}

void AncsFeed::data(const std::string &uuid, const std::string &b) {
  if (uuid == kNotifications) source(b);
  else if (uuid == kData) attributes(b);
  else if (uuid == kEntity) playing(b);
  else if (uuid == kBattery && want_.battery && !b.empty() && uint8_t(b[0]) <= 100) h_.battery(uint8_t(b[0]));
}

// One came, changed or went. What it says has to be asked for.
void AncsFeed::source(const std::string &b) {
  if (b.size() < 8) return;
  const int flags = uint8_t(b[1]), kind = uint8_t(b[2]);
  const uint32_t uid = u32(b, 4);
  if (b[0] == 2) {
    if (calls_.erase(uid) && calls_.empty()) h_.call(Json());
    asked_.erase(uid);
    return;
  }
  const bool call = kind == kIncoming, missed = kind == kMissed;
  if (call ? !want_.call : !(want_.notif || (missed && want_.call))) return;
  // Silenced ones and ones already there aren't shown; missed calls and messages are still listed.
  if (!call && (flags & (kSilent | kBefore)) && !missed && kind != kSocial) return;
  asked_[uid] = {kind, flags};
  const std::string most = std::string("\0\4", 2); // 1024 bytes of each text
  std::string ask = std::string(1, '\0') + le(uid) + '\0' + '\1' + most + '\2' + most;
  if (!call) ask += '\3' + most + '\5';
  h_.write(kControl, ask);
}

void AncsFeed::attributes(const std::string &b) {
  if (b.empty()) return;
  if (b[0] == 1) { // an app's name
    const size_t end = b.find('\0', 1);
    if (end == std::string::npos) return;
    const std::string id = text(std::string_view(b).substr(1, end - 1));
    if (!id.empty()) apps_[id] = js::trim(tuples(b, end + 1)[0]);
    return;
  }
  if (b[0] || b.size() < 5) return;
  const uint32_t uid = u32(b, 1);
  const auto i = asked_.find(uid);
  if (i == asked_.end()) return; // not asked for, or it went meanwhile
  const Asked its = i->second;
  asked_.erase(i);
  std::map<int, std::string> a = tuples(b, 5);
  const std::string app = js::trim(a[0]);
  if (!app.empty() && !apps_.count(app) && appsAsked_.insert(app).second) h_.write(kControl, '\1' + app + std::string(2, '\0'));
  if (its.category == kIncoming) {
    Json can = Json::List{};
    if (its.flags & kPositive) can.push("answer");
    if (its.flags & kNegative) can.push("end");
    calls_.insert(uid);
    return h_.call(Json{{"state", "ringing"}, {"dir", "in"}, {"name", js::trim(a[1].empty() ? a[2] : a[1])}, {"number", ""}, {"uid", uid}, {"can", can}});
  }
  const int64_t now = h_.now();
  int64_t at = now;
  if (!js::stamp(a[5], false, at) || at > now + 60000) at = now;
  const auto name = apps_.find(app);
  Json n{{"id", "ancs:" + std::to_string(uid)}, {"uid", uid}, {"app", app}, {"appName", name == apps_.end() ? "" : name->second},
         {"title", js::trim(a[1])}, {"subtitle", js::trim(a[2])}, {"body", js::trim(a[3])}, {"at", at}};
  if (its.category == kMissed) n.set("missed", true);
  if (its.flags & kBefore) n.set("old", true);
  if (its.flags & kSilent) n.set("quiet", true);
  h_.notif(n);
}

void AncsFeed::playing(const std::string &b) {
  if (!want_.media || b.size() < 3) return;
  const int of = b[0], what = b[1];
  const std::string v = text(std::string_view(b).substr(3));
  if (of == 2 && what == 3) {
    const double d = js::real(v);
    track_.duration = std::isnan(d) ? 0 : d;
  } else if (of == 2 && what >= 0 && what < 3) (what == 0 ? track_.artist : what == 1 ? track_.album : track_.title) = v;
  else if (of == 0 && what == 0) player_.name = v;
  else if (of == 0 && what == 1) { // "state,rate,elapsed"
    const size_t rate = v.find(','), at = rate == std::string::npos ? rate : v.find(',', rate + 1);
    const std::string state = v.substr(0, rate);
    size_t k = 0;
    for (size_t n = 0; n < state.size() && js::space(js::letter(state, n));) k = n;
    if (k < state.size() && (state[k] == '-' || state[k] == '+')) k++;
    if (k < state.size() && state[k] >= '0' && state[k] <= '9') { // parseInt has something
      const size_t end = state.find_first_not_of("0123456789", k);
      player_.playing = js::real(state.substr(0, end)) == 1;
      const double e = at == std::string::npos ? NAN : js::real(v.substr(at + 1, v.find(',', at + 1) - at - 1));
      if (std::isfinite(e)) player_.elapsed = e;
      player_.at = h_.now();
    }
  } else if (of != 0 || what != 2) return; // the queue: nothing shown
  if (track_.title.empty() && track_.artist.empty() && player_.name.empty()) return h_.media(Json{{"none", true}});
  h_.media(Json{{"title", track_.title}, {"artist", track_.artist}, {"album", track_.album}, {"appName", player_.name}, {"playing", player_.playing},
                {"duration", track_.duration}, {"position", player_.elapsed}, {"positionAt", player_.at ? player_.at : h_.now()}});
}

void AncsFeed::media(const std::string &a) {
  static const std::map<std::string, int> all{{"play", 0}, {"pause", 1}, {"toggle", 2}, {"toggle_play_pause", 2}, {"next", 3}, {"prev", 4}, {"previous", 4}, {"volume_up", 5}, {"volume_down", 6},
    {"advance_repeat", 7}, {"advance_shuffle", 8}, {"skip_forward", 9}, {"skip_backward", 10}, {"like", 11}, {"dislike", 12}, {"bookmark", 13}};
  const auto i = all.find(js::lower(a));
  if (i != all.end()) h_.write(kRemote, std::string(1, char(i->second)));
}
void AncsFeed::act(const Json &uid, bool yes) { h_.write(kControl, '\2' + le(uint32_t(int64_t(uid.num()))) + char(yes ? 0 : 1)); }

// ---- what the pages list ----

Json AncsLog::Call::json() const {
  Json o{{"type", type}, {"name", name}, {"number", number}, {"at", at}, {"dur", dur}, {"app", app}};
  if (id) o.set("id", id);
  return o;
}
Json AncsLog::Thread::json() const {
  Json l = Json::List{};
  for (const Text &x : items) {
    Json o{{"at", x.at}, {"text", x.text}, {"from", x.from}};
    if (x.mine) o.set("mine", true), o.set("maybe", x.maybe);
    l.push(std::move(o));
  }
  return Json{{"key", key}, {"app", app}, {"appName", appName}, {"sms", sms}, {"name", name}, {"items", l}, {"unread", unread}, {"at", at}};
}

std::shared_ptr<AncsLog::Call> AncsLog::call(Call c) {
  c.id = ++next_;
  if (!c.at) c.at = clock_.now();
  const auto e = std::make_shared<Call>(std::move(c));
  calls_.insert(calls_.begin(), e);
  std::stable_sort(calls_.begin(), calls_.end(), [](const auto &a, const auto &b) { return a->at > b->at; });
  if (calls_.size() > 100) calls_.resize(100);
  stamp++;
  return e;
}
void AncsLog::change(const std::shared_ptr<Call> &c, const std::function<void(Call &)> &fn) {
  if (c) fn(*c), stamp++;
}
// iOS's own "missed call": the one that just rang here, or one from before.
void AncsLog::missed(const Json &n) {
  const std::string &name = n["title"].s();
  const int64_t at = int64_t(n["at"].num());
  for (const auto &c : calls_) {
    if (c->name != name || std::llabs(c->at - at) >= 120000 || (c->type != "missed" && c->dur)) continue;
    if (c->type == "in") change(c, [](Call &x) { x.type = "missed"; });
    return;
  }
  Call c;
  c.type = "missed", c.name = name, c.at = at, c.app = n["app"].is("com.apple.mobilephone") ? "" : n["appName"].s();
  call(std::move(c));
}
void AncsLog::text(const Json &n) {
  // Chat apps' notifications are conversations too: the title is who, or the group.
  static const std::set<std::string> chats{kSms, "net.whatsapp.WhatsApp", "net.whatsapp.WhatsAppSMB", "ph.telegra.Telegraph", "com.facebook.Messenger", "org.whispersystems.signal",
    "com.viber", "jp.naver.line", "com.tencent.xin", "com.hammerandchisel.discord", "com.tinyspeck.chatlyio", "com.microsoft.skype.teams", "com.skype.skype", "com.google.Dynamite", "im.vector.app"};
  const std::string &app = n["app"].s(), &title = n["title"].s(), &body = n["body"].s();
  if (!chats.count(app) || title.empty()) return;
  const std::string key = app + "\n" + title;
  const int64_t at = int64_t(n["at"].num());
  auto t = thread(key);
  const bool fresh = !t;
  if (fresh) t = std::make_shared<Thread>(), t->key = key, t->app = app, t->name = title, t->sms = app == kSms;
  if (std::any_of(t->items.begin(), t->items.end(), [&](const Text &x) { return x.at == at && x.text == body; })) return; // said again when it connects again
  if (n["appName"]) t->appName = n["appName"].s();
  Text x;
  x.at = at, x.text = body, x.from = n["subtitle"].s();
  t->items.push_back(std::move(x));
  std::stable_sort(t->items.begin(), t->items.end(), [](const Text &a, const Text &b) { return a.at < b.at; });
  if (t->items.size() > 100) t->items.erase(t->items.begin());
  t->at = t->items.back().at;
  if (!n["old"]) t->unread++, unread++;
  if (fresh) threads_.push_back(t);
  if (threads_.size() > 60) threads_.erase(std::min_element(threads_.begin(), threads_.end(), [](const auto &a, const auto &b) { return a->at < b->at; }));
  stamp++;
}
void AncsLog::mine(const std::string &key, const std::string &text, bool maybe) {
  const auto t = thread(key);
  if (!t) return;
  t->at = std::max(clock_.now(), t->at + 1);
  t->items.push_back({t->at, text, "", true, maybe});
  if (t->items.size() > 100) t->items.erase(t->items.begin());
  stamp++;
}
void AncsLog::seen(const std::string &key) {
  const auto t = thread(key);
  if (!t || !t->unread) return;
  unread = std::max(0, unread - t->unread), t->unread = 0, stamp++;
}
void AncsLog::clear(bool calls) {
  if (calls) calls_.clear();
  else threads_.clear(), unread = 0;
  stamp++;
}
std::shared_ptr<AncsLog::Thread> AncsLog::thread(const std::string &key) const {
  const auto i = std::find_if(threads_.begin(), threads_.end(), [&](const auto &t) { return t->key == key; });
  return i == threads_.end() ? nullptr : *i;
}
Json AncsLog::calls() const {
  Json l = Json::List{};
  for (const auto &c : calls_) l.push(c->json());
  return l;
}
std::vector<std::shared_ptr<AncsLog::Thread>> AncsLog::threads() const {
  auto l = threads_;
  std::stable_sort(l.begin(), l.end(), [](const auto &a, const auto &b) { return a->at > b->at; });
  return l;
}

// ---- the settings ----

Json Ancs::clean(const Json &a) {
  Json o;
  for (const char *k : kSignals) o.set(k, a[k].yes());
  const bool some = any(o);
  const auto unlessOff = [&](const char *k) { return !(a[k].kind() == Json::Bool && !a[k]); };
  const auto named = [&](const char *k) { return a[k].kind() == Json::String ? js::cut(a[k].s(), 200) : std::string(); };
  o.set("talk", unlessOff("talk")), o.set("ring", unlessOff("ring")), o.set("mic", named("mic")), o.set("out", named("out")), o.set("book", a["book"].yes());
  o.set("mode", mode(a["mode"]) ? a["mode"] : Json(some ? "hybrid" : "app")); // older ones have none: a signal on meant both links
  o.set("off", a["off"].yes());
  const Json &d = a["dev"];
  o.set("dev", d["addr"].kind() == Json::String && hex(d["addr"].s(), 12, 36, "-") ? Json{{"addr", js::lower(d["addr"].s())}, {"name", cut(d["name"], 100)}} : Json());
  return o;
}

// A mode with Bluetooth needs a signal (all four, when none was on), a signal switched on needs such a mode, and the last one switched
// off ends it.
Json Ancs::merge(const Json &now, const Json &p) {
  const Json was = clean(now);
  Json with = was;
  for (const auto &[k, v] : p.map()) with.set(k, v);
  Json next = clean(with);
  if (!p.has("off") && (mode(p["mode"]) || js::truthy(p["dev"]))) next.set("off", false); // picked: linked again
  if (mode(p["mode"])) {
    if (!p["mode"].is("app") && !any(next)) for (const char *k : kSignals) next.set(k, true);
    if (!p["mode"].is("app") && was["mode"].is("app") && !p.has("notif")) next.set("notif", true); // what the mode is for
  } else if (std::any_of(std::begin(kSignals), std::end(kSignals), [&](const char *k) { return p.has(k); })) {
    if (!any(next)) next.set("mode", "app");
    else if (was["mode"].is("app")) next.set("mode", "hybrid");
  }
  return next;
}

// ---- the link ----

namespace {
AncsFeed::Hooks feed(const Ancs::Hooks &h) {
  AncsFeed::Hooks f;
  f.write = [&h](const char *uuid, const std::string &b) { h.helper("ancsWrite", Json{{"uuid", uuid}, {"data", js::base64(b)}}); };
  return f;
}
} // namespace

Ancs::Ancs(Clock &clock, const Json &settings, Hooks h) : log(clock), clock_(clock), s_(settings), h_(std::move(h)), had_(js::truthy(s_["dev"])), feed_([this] {
  AncsFeed::Hooks f = feed(h_);
  f.now = [this] { return clock_.now(); };
  f.call = [this](const Json &c) {
    if (!ringing_ && !c) return;
    ringing_ = c;
    h_.call();
  };
  f.media = [this](const Json &m) { media_ = m["none"] ? Json() : m, h_.change(); };
  f.battery = [this](int level) { level_ = level, h_.change(); };
  f.notif = [this](const Json &n) {
    n["missed"] ? log.missed(n) : log.text(n);
    h_.change();
    if (!n["old"] && !n["quiet"] && want().notif) h_.notif(n); // else it's only listed
  };
  return f;
}(), want()) {}
Ancs::~Ancs() {
  if (timer_) clock_.cancel(timer_);
}

AncsFeed::Want Ancs::want() const {
  if (s_["mode"].is("app") || js::truthy(s_["off"])) return {}; // the TwinDesk app only
  return {js::truthy(s_["notif"]), js::truthy(s_["call"]), js::truthy(s_["media"]), js::truthy(s_["battery"])};
}

void Ancs::up() { // the bridge starts again
  down("");
  started_.clear();
  apply();
}
void Ancs::exit() {
  if (pairing()) pair_.set("state", "failed"), pair_.set("why", "helper");
  down("");
  if (!started_.empty()) started_.clear(), feed_.closed();
  if (book) book->exit();
  if (text) text->exit();
}

// Windows and Linux give a MAC, the Mac an id of its own: letters of a number and dashes, and nothing else gets to the helper.
void Ancs::device(std::string addr) {
  addr = hex(addr, 1, addr.size(), "-") && addr.find_first_not_of('-') != std::string::npos ? js::lower(addr) : "";
  if (addr == addr_) return;
  addr_ = addr;
  apply();
}

void Ancs::applySettings() {
  const Json &dev = s_["dev"];
  if (!dev && had_) addr_ = h_.windows ? "000000000000" : "", name_.clear(); // Unlink
  had_ = js::truthy(dev);
  if (js::truthy(dev) && !h_.selfRetry && dev["addr"].s() != addr_) addr_ = dev["addr"].s(), name_.clear(); // another picked
  feed_.want(want());
  apply();
  if (app) app->tell();
}

void Ancs::apply() {
  // While one is being paired nothing else here holds its Bluetooth: it got in the pairing's way.
  const std::string to = want().any() && !pairing() ? addr_ : "";
  if (started_ == to) return;
  if (timer_) clock_.cancel(std::exchange(timer_, 0));
  if (!started_.empty()) started_.clear(), h_.helper("ancsStop", Json()), feed_.closed(), down("");
  if (to.empty()) return;
  const auto w = want();
  h_.helper("ancsStart", Json{{"addr", to}, {"notif", w.notif}, {"call", w.call}, {"media", w.media}, {"battery", w.battery}});
  started_ = to;
}

void Ancs::event(const std::string &name, const Json &ev) {
  const auto unless = [&](const char *k) { return !(ev[k].kind() == Json::Bool && !ev[k]); };
  if (name == "ancs.caps") {
    caps_ = Json{{"self", js::truthy(ev["selfBond"])}, {"radio", js::truthy(ev["radio"])}, {"le", unless("le")}, {"central", unless("central")}};
    h_.change();
  } else if (name == "ancs.found") {
    found_ = Json::List{};
    for (const Json &d : ev["devices"].list()) if (found_.list().size() < 10)
      found_.push(Json{{"addr", js::lower(js::orNone(d["addr"]))}, {"name", js::cut(js::truthy(d["name"]) ? js::str(d["name"]) : "iPhone", 100)}, {"bond", js::truthy(d["bond"])}, {"on", js::truthy(d["on"])}});
    h_.change();
  } else if (name == "ancs.bond") bonded(ev), h_.change();
  else if (name == "ancs.ready") {
    if (started_.empty()) return;
    tries_ = 0, linked_ = true, why_.clear();
    const std::string its = js::orNone(ev["name"]), had = js::orNone(s_["dev"]["name"]);
    name_ = js::cut(!its.empty() ? its : !had.empty() ? had : "iPhone", 100);
    if (js::truthy(ev["addr"])) h_.save(Json{{"addr", js::str(ev["addr"])}, {"name", name_}});
    feed_.ready();
    if (book) book->linked();
    h_.change();
  } else if (name == "ancs.closed") {
    feed_.closed();
    down(js::orNone(ev["why"]));
    if (started_.empty() || h_.selfRetry) return; // it stays wanted: out of range, asleep, Bluetooth off
    static const int kRetry[] = {5, 15, 30, 60, 120};
    if (timer_) clock_.cancel(timer_);
    timer_ = clock_.after(kRetry[std::min<size_t>(tries_++, 4)] * 1000, [this] {
      timer_ = 0;
      if (!started_.empty()) started_.clear(), apply();
    });
  } else if (name == "ancs.data") feed_.data(js::lower(js::orNone(ev["uuid"])), js::unbase64(js::orNone(ev["data"])));
  else {
    if (book) book->event(name, ev);
    if (text) text->event(name, ev);
  }
}

void Ancs::down(const std::string &why) { // nothing live is kept
  const bool was = linked_ || media_ || level_.kind() != Json::Null || why_ != why;
  linked_ = false, why_ = why, media_ = level_ = Json();
  if (was) h_.change();
}

void Ancs::scan() {
  h_.helper("ancsCaps", Json());
  h_.helper("ancsFind", Json());
}

// ---- pairing it from TwinDesk itself ----

bool Ancs::pairing() const {
  const Json &st = pair_["state"];
  return pair_ && double(clock_.now()) < pair_["until"].num() + 10000 && (st.is("starting") || st.is("looking") || st.is("pairing"));
}

// With the app there: a key the iPhone gets from the QR code (or its session), advertises with, and is found by.
Json Ancs::bond(const std::string &name, bool watch, const std::function<void(const Json &)> &tell) {
  if (pairing() && pair_["watch"].yes() == watch && double(clock_.now()) < pair_["until"].num()) return pair_;
  const std::string key = watch ? "" : h_.key();
  std::string url;
  if (!watch) {
    url = "twindesk://ancs?k=" + key + "&n=";
    for (const char c : name) {
      char x[4];
      if (isalnum(uint8_t(c)) && uint8_t(c) < 0x80) url += c;
      else if (c && strchr("*-._", c)) url += c;
      else if (c == ' ') url += '+';
      else std::snprintf(x, sizeof x, "%%%02X", uint8_t(c)), url += x;
    }
  }
  pair_ = Json{{"state", "starting"}, {"watch", watch}, {"url", url}, {"until", clock_.now() + 115000}, {"name", ""}, {"pin", ""}, {"why", ""}};
  apply(); // the link goes first
  h_.helper("ancsBond", Json{{"key", key}, {"watch", watch}});
  if (tell && !watch) tell(Json{{"k", key}, {"n", name}});
  h_.change();
  return pair_;
}
void Ancs::bondStop(const std::function<void(const Json &)> &tell) {
  if (!pair_) return;
  pair_ = Json();
  h_.helper("ancsBondStop", Json());
  apply(); // back as it was
  if (tell) tell(Json{{"off", true}});
  h_.change();
}
void Ancs::bonded(const Json &ev) {
  const Json &st = ev["state"];
  if (!pair_ || !(st.is("looking") || st.is("pairing") || st.is("done") || st.is("failed"))) return;
  const std::string pin = ev["pin"].kind() == Json::String ? ev["pin"].s() : "";
  const bool good = !pin.empty() && pin.size() <= 6 && js::digits(pin) == pin;
  pair_.set("state", st), pair_.set("name", cut(ev["name"], 100)), pair_.set("pin", good ? std::string(6 - pin.size(), '0') + pin : ""), pair_.set("why", cut(ev["why"], 60));
  if (!st.is("done")) return apply(); // failed: the link is back as it was
  if (const std::string addr = js::orNone(ev["addr"]); hex(addr, 12, 12, "")) { // that iPhone from now on
    const std::string its = js::lower(addr);
    h_.save(Json{{"addr", its}, {"name", pair_["name"] ? pair_["name"] : Json("iPhone")}});
    name_.clear(), tries_ = 0, addr_ = its;
  }
  apply();
  scan();
}

// ---- the windows ----

std::string Ancs::deviceName() const { return !name_.empty() ? name_ : js::orNone(s_["dev"]["name"]); }
int Ancs::stamp() const { return log.stamp + (book ? book->stamp() : 0); }
std::string Ancs::nameOf(const std::string &number) const { return book ? book->nameOf(number) : ""; }

Json Ancs::view(const Json &near) const {
  Json v = clean(s_);
  const Json dev = v["dev"];
  v.set("running", linked_), v.set("wanted", want().any()), v.set("name", !name_.empty() ? name_ : dev["name"].s()), v.set("why", why_), v.set("near", near);
  v.set("found", found_), v.set("caps", caps_), v.set("bond", pair_), v.set("nowPlaying", now()), v.set("level", level_);
  v.set("talk", hands ? hands->talk() : Json()), v.set("now", hands ? hands->now() : Json()), v.set("stamp", stamp()), v.set("unread", log.unread);
  v.set("contacts", book ? Json{{"state", book->state()}, {"count", book->contacts().list().size()}} : Json());
  v.set("app", app && app->any()), v.set("replies", text != nullptr);
  return v;
}

Json Ancs::act(const Json &m, std::function<void(const Json &)> done) {
  const Json &what = m["do"];
  if (what.is("log")) {
    Json t = Json::List{};
    for (const auto &x : log.threads()) t.push(x->json());
    return Json{{"stamp", log.stamp}, {"calls", book ? book->merge(log.calls()) : log.calls()}, {"threads", t}};
  }
  if (what.is("contacts")) return book ? book->contacts() : Json(Json::List{});
  if (what.is("pull")) { if (book) book->pull(m["force"].yes()); }
  else if (what.is("media")) { if (media_) media(js::orNone(m["a"])); }
  else if (what.is("reply")) {
    if (!done) done = [](const Json &) {};
    if (!text) done(Json{{"why", "failed"}});
    else text->reply(js::orNone(m["key"]), js::orNone(m["text"]), [this, done](const Json &r) { h_.change(), done(r); });
  } else if (what.is("seen")) log.seen(js::orNone(m["key"])), h_.change();
  else if (what.is("clear")) {
    if (book && m["what"].is("calls")) book->forgetCalls();
    log.clear(m["what"].is("calls")), h_.change();
  } else if (m.kind() == Json::Object && hands) hands->act(m);
  return Json();
}

Json Ancs::now() const {
  if (!media_) return Json();
  return Json{{"title", media_["title"]}, {"artist", media_["artist"]}, {"album", media_["album"]}, {"app", ""}, {"appName", media_["appName"]}, {"next", true}, {"prev", true}, {"playing", media_["playing"]},
              {"position", media_["position"].num() * 1000}, {"duration", media_["duration"].num() * 1000}, {"at", media_["positionAt"]}, {"speed", 1}, {"seek", false}, {"art", ""}};
}
Json Ancs::phoneMedia(const Json &view) const {
  if (js::truthy(view["now"]) || !media_) return view;
  return Json{{"on", true}, {"why", ""}, {"now", now()}, {"ancs", true}}; // ancs: shown by the Bluetooth side's own switch, not Audio's
}
bool Ancs::mediaButton(const Json &view, const std::string &a) {
  if (js::truthy(view["now"]) || !media_) return false;
  return media(a), true;
}

// ---- the TwinDesk app there ----

bool AncsApp::any() const {
  const auto l = h_.paired();
  return std::any_of(l.begin(), l.end(), [](const Paired &d) { return d.os == "ios"; });
}
// Only the iPhone this is about gets the lists: with several paired, the one of that name.
bool AncsApp::isIt(const Peer &p) const {
  if (ancs_.addr().find_first_not_of('0') == std::string::npos) return false; // none, or whichever is paired
  std::vector<Paired> l = h_.paired();
  l.erase(std::remove_if(l.begin(), l.end(), [](const Paired &d) { return d.os != "ios"; }), l.end());
  if (l.size() != 1) {
    const std::string name = ancs_.deviceName();
    l.erase(std::remove_if(l.begin(), l.end(), [&](const Paired &d) { return d.name.empty() || d.name != name; }), l.end());
  }
  return l.size() == 1 && l[0].id == p.id;
}
void AncsApp::client(const Peer &p, const std::string &os) {
  if (os == "ios") closed(p), told_.push_back({p, ""}), tell();
}
void AncsApp::closed(const Peer &p) {
  told_.erase(std::remove_if(told_.begin(), told_.end(), [&](const Told &t) { return t.peer.id == p.id && t.peer.session == p.session; }), told_.end());
}
void AncsApp::tell() {
  std::vector<std::pair<Peer, Json>> out;
  for (Told &t : told_) {
    const bool mine = isIt(t.peer);
    Json m{{"t", "ancs.state"}, {"mode", h_.mode()}, {"on", mine && ancs_.linked()}, {"stamp", mine ? ancs_.stamp() : 0}};
    if (std::string s = m.text(); s != t.was) t.was = std::move(s), out.emplace_back(t.peer, std::move(m));
  }
  for (const auto &[p, m] : out) h_.send(p, m);
}
void AncsApp::ask(const Json &m, const Peer &p) {
  if (std::none_of(told_.begin(), told_.end(), [&](const Told &t) { return t.peer.id == p.id && t.peer.session == p.session; }) || !isIt(p)) return;
  if (m["do"].is("seen")) return void(ancs_.act(Json{{"do", "seen"}, {"key", cut(m["key"], 400)}}));
  if (!m["do"].is("log")) return;
  const Json all = ancs_.act(Json{{"do", "log"}});
  Json calls = Json::List{}, threads = Json::List{};
  for (const Json &c : all["calls"].list()) if (calls.list().size() < 80)
    calls.push(Json{{"type", c["type"]}, {"name", cut(c["name"], 100)}, {"number", cut(c["number"], 40)}, {"at", c["at"]}, {"dur", c["dur"]}, {"app", cut(c["app"], 40)}});
  for (const auto &t : ancs_.log.threads()) {
    if (threads.list().size() == 30) break;
    Json l = Json::List{};
    for (size_t k = t->items.size() > 15 ? t->items.size() - 15 : 0; k < t->items.size(); k++) l.push(Json{{"at", t->items[k].at}, {"text", js::cut(t->items[k].text, 600)}, {"from", js::cut(t->items[k].from, 100)}});
    threads.push(Json{{"key", t->key}, {"name", js::cut(t->name, 100)}, {"app", js::cut(t->appName, 40)}, {"sms", t->sms}, {"unread", t->unread}, {"at", t->at}, {"items", l}});
  }
  h_.send(p, Json{{"t", "ancs.log"}, {"calls", calls}, {"threads", threads}});
}

} // namespace td
