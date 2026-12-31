// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "chats.h"
#include "crypto.h"
#include "jstext.h"
#include "store.h"
#include <cmath>
#include <mutex>

namespace td {

namespace {

constexpr size_t kConvs = 100, kItems = 150, kViewConvs = 60, kViewItems = 80; // per phone, per conversation

std::string str(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
bool isObject(const Json &v) { return v.kind() == Json::Object; }

// An app's name (com.viber.voip), and not a texting app's: those are Messages' texts.
bool isChatApp(const std::string &app) {
  const auto letter = [](char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); };
  if (app.empty() || app.size() > 200 || !letter(app[0]) || app.back() == '.') return false;
  bool dot = false;
  for (size_t k = 0; k < app.size(); k++) {
    const char c = app[k];
    if (c == '.') {
      if (app[k - 1] == '.') return false;
      dot = true;
    } else if (!letter(c) && !(c >= '0' && c <= '9') && c != '_') return false;
  }
  return dot && app != "com.google.android.apps.messaging" && app != "com.samsung.android.messaging" && app != "com.android.mms" && app != "com.android.messaging";
}
bool isJpeg(const std::string &s) { // /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/
  static const std::string head = "data:image/jpeg;base64,";
  return s.size() > head.size() && s.compare(0, head.size(), head) == 0 &&
         std::all_of(s.begin() + ptrdiff_t(head.size()), s.end(), [](char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '+' || c == '/' || c == '='; });
}
std::string base36(uint64_t n) {
  std::string o;
  do o.insert(o.begin(), "0123456789abcdefghijklmnopqrstuvwxyz"[n % 36]);
  while (n /= 36);
  return o;
}

} // namespace

// One writes at a time, and never what's older than what's there.
struct Chats::File {
  std::filesystem::path path;
  std::mutex lock;
  uint64_t asked = 0, there = 0;
};

Chats::Chats(Clock &c, bool solo, const std::filesystem::path &dir, Hooks h) : clock_(c), solo_(solo), h_(std::move(h)), file_(std::make_shared<File>()) {
  file_->path = dir / "chats.json";
  load();
}
Chats::~Chats() { clock_.cancel(timer_); }

void Chats::load() {
  const Json j = Store(file_->path.parent_path()).read("chats.json", {});
  for (const auto &[id, convs] : j["phones"].map()) {
    Convs l;
    for (const auto &[key, x] : convs.map()) {
      if (!isObject(x)) continue;
      Conv c;
      c.key = key, c.app = x["app"].s(), c.appName = x["appName"].s(), c.name = x["name"].s(), c.id = x["id"].s();
      c.group = x["group"].yes(), c.pic = x["pic"].yes(), c.reply = x["reply"].yes(), c.at = x["at"].num();
      if (!x["avatar"].s().empty()) c.avatar = std::make_shared<const std::string>(x["avatar"].s());
      for (const Json &i : x["items"].list()) if (isObject(i))
        c.items.push_back({i["at"].num(), i["from"].s(), i["text"].s(), i["me"].yes(), i["local"].yes(), i["pic"].s(), i["ref"].s(), i.has("error") ? std::optional<std::string>(i["error"].s()) : std::nullopt});
      l.push_back(std::move(c));
    }
    phones_.emplace_back(id, std::move(l));
  }
}
Json Chats::json(const Item &i) {
  Json o{{"at", i.at}, {"from", i.from}, {"text", i.text}, {"me", i.me}};
  if (i.local) o.set("local", true);
  if (!i.pic.empty()) o.set("pic", i.pic);
  if (!i.ref.empty()) o.set("ref", i.ref);
  if (i.error) o.set("error", *i.error);
  return o;
}
std::string Chats::text(const Phones &p) {
  // Written a conversation at a time: the whole can be megabytes.
  std::string o = "{\"phones\":{";
  for (size_t n = 0; n < p.size(); n++) {
    o += (n ? "," : "") + Json(p[n].first).text() + ":{";
    bool first = true;
    for (const Conv &c : p[n].second) {
      Json x{{"key", c.key}, {"app", c.app}, {"items", Json::List{}}, {"appName", c.appName}, {"name", c.name}, {"group", c.group}, {"pic", c.pic}};
      for (const Item &i : c.items) x.ref("items").push(json(i));
      if (c.avatar) x.set("avatar", *c.avatar);
      if (!c.id.empty()) x.set("id", c.id), x.set("reply", c.reply);
      x.set("at", c.at);
      o += (first ? "" : ",") + Json(c.key).text() + ":" + x.text(), first = false;
    }
    o += "}";
  }
  return o + "}}";
}
void Chats::save() {
  clock_.cancel(timer_);
  timer_ = clock_.after(1500, [this] {
    timer_ = 0;
    // What's written is copied here (texts only: some hundred KB at most), made and written away from the loop.
    h_.away([f = file_, n = ++file_->asked, p = std::make_shared<const Phones>(phones_), log = h_.log] {
      const std::string s = text(*p);
      std::lock_guard<std::mutex> g(f->lock);
      if (n < f->there) return;
      f->there = n;
      auto tmp = f->path;
      tmp += ".tmp";
      std::error_code e;
      {
        std::ofstream o(tmp, std::ios::binary | std::ios::trunc);
        o << s;
        o.flush();
        if (!o) e = std::make_error_code(std::errc::io_error);
      }
      if (!e) std::filesystem::rename(tmp, f->path, e);
      if (e && log) log("[chats] save: " + e.message());
    });
  });
}
void Chats::stop() {
  clock_.cancel(timer_), timer_ = 0;
  const std::string s = text(phones_);
  std::lock_guard<std::mutex> g(file_->lock);
  file_->there = ++file_->asked;
  auto tmp = file_->path; // a kill now can't cut it short
  tmp += "." + randomHex(4) + ".tmp";
  std::error_code e;
  {
    std::ofstream o(tmp, std::ios::binary | std::ios::trunc);
    o << s;
    o.flush();
    if (!o) e = std::make_error_code(std::errc::io_error);
  }
  if (!e) std::filesystem::rename(tmp, file_->path, e);
  if (e) std::filesystem::remove(tmp, e);
}

// ---- the phones ----

void Chats::welcome(const std::string &id) {
  if (!solo_ && !h_.phone(id)) return;
  const auto x = std::find_if(up_.begin(), up_.end(), [&](const auto &u) { return solo_ || u.first == id; });
  if (x == up_.end()) up_.emplace_back(id, std::nullopt);
  else x->first = id, x->second.reset();
  sync();
}
void Chats::closed(const std::string &id) {
  up_.erase(std::remove_if(up_.begin(), up_.end(), [&](const auto &u) { return solo_ || u.first == id; }), up_.end());
}
bool Chats::live() const { // the phone shown is connected
  if (solo_) return !up_.empty();
  const std::string id = h_.who();
  return std::any_of(up_.begin(), up_.end(), [&](const auto &u) { return u.first == id; });
}
void Chats::sync() {
  const bool on = h_.want();
  for (size_t n = 0; n < up_.size(); n++) {
    if (up_[n].second == on) continue;
    if (h_.send(up_[n].first, Json{{"t", "chat.want"}, {"on", on}}) || solo_) up_[n].second = on;
  }
}
Chats::Convs *Chats::convs(const std::string &id) {
  const auto x = std::find_if(phones_.begin(), phones_.end(), [&](const auto &p) { return p.first == id; });
  return x == phones_.end() ? nullptr : &x->second;
}
void Chats::message(const std::string &from, const Json &m) {
  if (!solo_ && !h_.phone(from)) return;
  const std::string id = solo_ ? h_.who() : from;
  if (m["t"].is("chat.conv")) conv(m, id);
  else if (m["t"].is("chat.picd")) went(m, id);
}
void Chats::conv(const Json &m, const std::string &dev) {
  const std::string app = str(m["app"], 80), key = str(m["key"], 300);
  if (!isChatApp(app) || key.empty() || dev.empty() || m["items"].kind() != Json::Array) return;
  heard_ = true;
  Convs *l = convs(dev);
  if (!l) phones_.emplace_back(dev, Convs{}), l = &phones_.back().second;
  const std::string k = app + "|" + key;
  auto at = std::find_if(l->begin(), l->end(), [&](const Conv &c) { return c.key == k; });
  if (at == l->end()) {
    Conv fresh;
    fresh.key = k, fresh.app = app;
    at = l->insert(l->end(), std::move(fresh));
  }
  Conv &c = *at;
  if (const std::string s = str(m["appName"], 60); !s.empty()) c.appName = s;
  else if (c.appName.empty()) c.appName = app;
  if (const std::string s = str(m["name"], 200); !s.empty()) c.name = s;
  c.group = m["group"].yes(), c.pic = m["pic"].yes();
  if (const std::string &s = m["avatar"].s(); s.size() < 60000 && isJpeg(s) && !(c.avatar && *c.avatar == s)) c.avatar = std::make_shared<const std::string>(s);
  if (!m["id"].s().empty()) c.id = str(m["id"], 200), c.reply = m["reply"].yes();
  // A message replaces one of those kept before this update, each at most once, never another of the same update: two
  // people, or one twice, saying "Yes" a second apart are two messages, and what's sent again still merges without doubles.
  std::vector<char> taken(c.items.size());
  const auto &items = m["items"].list();
  for (size_t n = items.size() > 60 ? items.size() - 60 : 0; n < items.size(); n++) {
    const Json &x = items[n];
    Item it;
    const double when = js::number(x["at"]);
    it.at = when > 0 ? std::floor(when + 0.5) : double(clock_.now());
    it.from = str(x["from"], 120), it.text = str(x["text"], 4000), it.me = x["me"].yes();
    if (it.text.empty()) continue;
    const auto same = [&](const Item &y) { return y.me == it.me && y.text == it.text && std::fabs(y.at - it.at) < (y.local ? 5 * 60000 : 1500); };
    size_t i = 0;
    while (i < taken.size() && (taken[i] || !same(c.items[i]))) i++;
    if (i < taken.size()) taken[i] = 1, c.items[i] = std::move(it); // the phone's copy, for one typed here too
    else c.items.push_back(std::move(it));
  }
  std::stable_sort(c.items.begin(), c.items.end(), [](const Item &a, const Item &b) { return a.at < b.at; });
  if (c.items.size() > kItems) c.items.erase(c.items.begin(), c.items.end() - ptrdiff_t(kItems));
  c.at = c.items.empty() ? double(clock_.now()) : c.items.back().at;
  for (; l->size() > kConvs;) l->erase(std::min_element(l->begin(), l->end(), [](const Conv &a, const Conv &b) { return a.at < b.at; }));
  save(), h_.change();
}

// ---- what's answered here ----

void Chats::typed(Conv &c, Item i) { // shown at once; the phone's own copy replaces it
  i.at = c.at = double(clock_.now()), i.me = i.local = true;
  c.items.push_back(std::move(i));
  save(), h_.change();
}
bool Chats::reply(const std::string &key, const Json &said, const Json &image, bool gone) {
  if (gone) return remove(key); // Delete chat: off this list, not the phone's
  Conv *c = nullptr;
  if (Convs *l = convs(h_.who())) for (Conv &x : *l) if (x.key == key) c = &x;
  const std::string t = said.kind() == Json::String ? js::cut(js::trim(said.s()), 5000) : "";
  if (js::truthy(image)) return picture(c, t, image.s());
  if (!c || c->id.empty() || !c->reply || t.empty() || !live()) return false;
  h_.send(h_.who(), Json{{"t", "notif.reply"}, {"id", c->id}, {"text", t}});
  Item i;
  i.text = t;
  return typed(*c, std::move(i)), true;
}
bool Chats::picture(Conv *c, const std::string &text, const std::string &image) {
  if (!c || !c->pic || !live() || image.size() > 6000000 || !isJpeg(image)) return false;
  Item i;
  i.text = text, i.pic = "sending", i.ref = "p" + base36(uint64_t(clock_.now())) + randomHex(2);
  h_.send(h_.who(), Json{{"t", "chat.pic"}, {"ref", i.ref}, {"id", c->id}, {"app", c->app}, {"chat", c->key.substr(std::min(c->key.size(), c->app.size() + 1))}, {"image", image}, {"text", text}});
  return typed(*c, std::move(i)), true;
}
void Chats::went(const Json &m, const std::string &from) { // sent, open on the phone to send there, or not sent
  const std::string ref = str(m["ref"], 60);
  Convs *l = convs(from);
  if (!l || ref.empty()) return;
  for (Conv &c : *l) {
    const auto it = std::find_if(c.items.begin(), c.items.end(), [&](const Item &x) { return x.ref == ref; });
    if (it == c.items.end()) continue;
    it->pic = js::truthy(m["ok"]) ? js::truthy(m["opened"]) ? "opened" : "sent" : "failed";
    if (it->pic == "failed") it->error = str(m["error"], 120);
    return save(), h_.change();
  }
}
bool Chats::remove(const std::string &key) {
  Convs *l = convs(h_.who());
  if (!l) return false;
  const auto x = std::find_if(l->begin(), l->end(), [&](const Conv &c) { return c.key == key; });
  if (x == l->end()) return false;
  l->erase(x);
  return save(), h_.change(), true;
}
void Chats::clear() {
  phones_.erase(std::remove_if(phones_.begin(), phones_.end(), [id = h_.who()](const auto &p) { return p.first == id; }), phones_.end());
  save(), h_.change();
}
Json Chats::view() {
  sync();
  const Convs *l = convs(h_.who());
  if (!l && !heard_) return {};
  std::vector<const Conv *> by;
  if (l) for (const Conv &c : *l) by.push_back(&c);
  std::stable_sort(by.begin(), by.end(), [](const Conv *a, const Conv *b) { return a->at > b->at; });
  if (by.size() > kViewConvs) by.resize(kViewConvs);
  const bool on = live();
  Json o = Json::List{};
  for (const Conv *c : by) {
    Json items = Json::List{};
    for (size_t n = c->items.size() > kViewItems ? c->items.size() - kViewItems : 0; n < c->items.size(); n++) items.push(json(c->items[n]));
    o.push(Json{{"key", c->key}, {"app", c->app}, {"appName", c->appName}, {"name", c->name}, {"group", c->group}, {"reply", c->reply && on}, {"pic", c->pic && on},
      {"avatar", c->avatar ? *c->avatar : ""}, {"at", c->at}, {"items", std::move(items)}});
  }
  return o;
}

} // namespace td
