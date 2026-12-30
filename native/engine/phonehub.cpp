// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonehub.h"
#include "js.h"
#include <chrono>
#include <filesystem>
#include <fstream>

namespace td {
namespace fs = std::filesystem;
namespace {
constexpr int64_t kPairWatch = 5 * 60000; // looking for the phone's pairing, this long after setup or Forget
constexpr int kPairPoll = 3000;
const char *const kWhat[] = {"calls", "messages", "media", "files"};
bool what(const Json &v) { return std::any_of(std::begin(kWhat), std::end(kWhat), [&](const char *w) { return v.is(w); }); }

// What the pages may ask the phone for, and its answers, passed to the window: which switch each needs.
const char *asks(const Json &t) {
  static const std::map<std::string, const char *> m{
      {"call.do", "calls"}, {"call.log", "calls"}, {"contacts", "calls"}, {"sms.threads", "messages"}, {"sms.thread", "messages"}, {"sms.part", "messages"}, {"sms.send", "messages"},
      {"media.list", "media"}, {"media.thumb", "media"}, {"media.view", "media"}, {"media.save", "media"}, {"media.delete", "media"}, {"media.albums", "media"},
      {"fs.list", "files"}, {"fs.do", "files"}, {"fs.save", "files"}};
  const auto i = t.kind() == Json::String ? m.find(t.s()) : m.end();
  return i == m.end() ? nullptr : i->second;
}
const char *answers(const Json &t) {
  static const std::map<std::string, const char *> m{
      {"call.done", "calls"}, {"call.log", "calls"}, {"contacts", "calls"},
      {"sms.threads", "messages"}, {"sms.thread", "messages"}, {"sms.part", "messages"}, {"sms.sent", "messages"}, {"sms.new", "messages"},
      {"media.list", "media"}, {"media.thumb", "media"}, {"media.view", "media"}, {"media.delete", "media"}, {"media.albums", "media"},
      {"fs.list", "files"}, {"fs.done", "files"}};
  const auto i = t.kind() == Json::String ? m.find(t.s()) : m.end();
  return i == m.end() ? nullptr : i->second;
}

std::string str(const Json &v, size_t n = 200) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
std::string orNone(const Json &v) { return js::truthy(v) ? js::str(v) : ""; } // String(v || '')
bool whole(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) && std::floor(v.num()) == v.num(); }
bool space(uint32_t u) { return (u >= 9 && u <= 13) || u == 32 || u == 0xa0 || u == 0x1680 || (u >= 0x2000 && u <= 0x200a) || u == 0x2028 || u == 0x2029 || u == 0x202f || u == 0x205f || u == 0x3000 || u == 0xfeff; }
std::string trim(const std::string &s) { // JavaScript's
  size_t from = std::string::npos, to = 0;
  for (size_t k = 0; k < s.size();) {
    const uint8_t c = uint8_t(s[k]);
    const size_t len = c < 0x80 ? 1 : c < 0xe0 ? 2 : c < 0xf0 ? 3 : 4;
    uint32_t u = len == 1 ? c : c & (0xff >> (len + 1));
    for (size_t n = 1; n < len; n++) u = u << 6 | (k + n < s.size() ? uint8_t(s[k + n]) & 63u : 0);
    if (!space(u)) from = std::min(from, k), to = std::min(k + len, s.size());
    k += len;
  }
  return from == std::string::npos ? "" : s.substr(from, to - from);
}
double number(const Json &v) { // Number(v) || 0
  double d = 0;
  if (v.kind() == Json::Number || v.kind() == Json::Bool) d = v.num();
  else if (v.kind() == Json::String) {
    const std::string s = trim(v.s());
    if (!s.empty() && s.find_first_not_of("0123456789.eE+-") == std::string::npos) {
      char *end = nullptr;
      d = std::strtod(s.c_str(), &end);
      if (*end) d = 0;
    }
  }
  return std::isfinite(d) ? d : 0;
}
bool control(const std::string &s) { return std::any_of(s.begin(), s.end(), [](char c) { return uint8_t(c) < 0x20; }); }
std::string picture(const Json &v, size_t most) { // a data: URL of one
  if (v.kind() != Json::String) return "";
  const std::string &s = v.s();
  size_t at = 0;
  for (const char *head : {"data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,"}) if (!s.compare(0, strlen(head), head)) at = strlen(head);
  if (!at || at == s.size() || s.size() > most) return "";
  return std::all_of(s.begin() + ptrdiff_t(at), s.end(), [](char c) { return isalnum(uint8_t(c)) || c == '+' || c == '/' || c == '='; }) ? s : "";
}
std::string fileName(const Json &v) {
  if (v.kind() != Json::String) return "";
  const std::string t = trim(v.s());
  return t.empty() || js::length(v.s()) > 255 || v.s().find('/') != std::string::npos || control(v.s()) || t == "." || t == ".." ? "" : t;
}
Json ids(const Json &v) {
  Json l = Json::List{};
  for (const Json &x : v.list()) {
    if (x.kind() != Json::String) continue;
    const std::string &s = x.s();
    const size_t from = !s.empty() && s[0] >= 'a' && s[0] <= 'z';
    if (s.size() > from && s.size() - from <= 18 && s.find_first_not_of("0123456789", from) == std::string::npos && l.list().size() < 300) l.push(x);
  }
  return l;
}
Json pathsOf(const Json &v) {
  Json l = Json::List{};
  for (const Json &x : v.list()) if (const auto p = PhoneHub::phonePath(x); p && !p->empty() && l.list().size() < 500) l.push(*p);
  return l;
}
} // namespace

std::optional<std::string> PhoneHub::phonePath(const Json &v) {
  if (v.kind() != Json::String || js::length(v.s()) > 1000) return std::nullopt;
  std::string out;
  for (size_t at = 0; at <= v.s().size();) {
    const size_t end = std::min(v.s().find('/', at), v.s().size());
    const std::string p = v.s().substr(at, end - at);
    at = end + 1;
    if (p.empty() || p == ".") continue;
    if (p == ".." || control(p)) return std::nullopt;
    out += (out.empty() ? "" : "/") + p;
  }
  return out;
}

PhoneHub::PhoneHub(Clock &clock, Json &hub, Hooks h, std::string audioLimit, bool audioStore)
    : clock_(clock), s_(hub), h_(std::move(h)), audioLimit_(std::move(audioLimit)), audioStore_(audioStore) {}
PhoneHub::~PhoneHub() {
  alive_.reset();
  if (pairTimer_) clock_.cancel(pairTimer_);
  for (auto &[id, w] : waits_) clock_.cancel(w.timer);
}

std::optional<PhoneHub::Peer> PhoneHub::phone() const {
  const auto p = h_.peer();
  return p && p->phone() ? p : std::nullopt;
}
bool PhoneHub::on(const char *w) const { return js::truthy(s_[w]); }

// ---- a phone comes and goes ----

PhoneHub::Backup *PhoneHub::load(std::unique_ptr<Backup> &b, const std::function<std::unique_ptr<Backup>()> &make, const std::function<bool()> &isOn, bool ask) {
  if (!b && make && (ask || (isOn && isOn()))) b = make();
  return b.get();
}

// A phone's session started (or this was made while one is connected).
void PhoneHub::started() {
  h_.unasked(); // a new connection doesn't keep the Save before it
  if (out_) out_->reset();
  state_ = call_ = Json(), unread_ = 0;
  asked_.clear();
  load(backup_, h_.backup, h_.backupOn, false);
  load(contacts_, h_.contacts, h_.contactsOn, false);
  policy();
  applyAudio();
  for (Part *p : {share_.get(), tether_.get(), net_.get()}) if (p) p->started();
  h_.change();
}

void PhoneHub::stopped() {
  h_.unasked(); // the Save's files may no longer come
  if (out_) out_->reset();
  for (Part *p : {share_.get(), tether_.get(), net_.get()}) if (p) p->stopped();
  for (Backup *b : {backup_.get(), contacts_.get()}) if (b) b->stop();
  const Json had = std::exchange(call_, Json());
  state_ = chats_ = Json();
  chatsAsked_++;
  asked_.clear();
  if (sound_) sound_->stop(), sound_->forget();
  applyAudio();
  if (had) h_.call(Json(), had);
  h_.change();
}

void PhoneHub::policy() {
  Json m{{"t", "hub.policy"}};
  for (const char *w : kWhat) m.set(w, on(w));
  m.set("backup", on("media") && backup_ && backup_->wanted());
  m.set("bt", h_.audio && on("calls") && on("callAudio") && !s_["callVia"].is("link")); // be this computer's hands-free (none on a Mac)
  h_.send(m);
  askMissing();
}

// One switched on whose permission was never given would stay silently off on the phone. Asked for once each session, and only once the
// phone says it hasn't been.
void PhoneHub::askMissing() {
  if (!state_) return;
  for (const char *w : kWhat) {
    if (!on(w) || asked_.count(w) || !state_[w]["perm"].is("ask")) continue;
    asked_.insert(w);
    h_.send(Json{{"t", "hub.ask"}, {"what", w}});
  }
}

void PhoneHub::message(const Json &m, const Peer &from) {
  if (!from.phone()) return;
  const Json &t = m["t"];
  std::vector<std::function<void()>> answered;
  for (auto i = waits_.begin(); i != waits_.end();) {
    if (!t.is(i->second.type) || !i->second.match(m)) { ++i; continue; }
    clock_.cancel(i->second.timer);
    answered.push_back([done = std::move(i->second.done), m] { done(&m, ""); });
    i = waits_.erase(i);
  }
  const auto its = safe([this, m](int) {
    const Json &t = m["t"];
    if (t.is("hub.state")) state(m);
    else if (t.is("hub.set")) { // switched on the phone: this computer keeps the setting
      if (!what(m["what"])) return;
      s_.set(m["what"].s(), js::truthy(m["on"]));
      h_.save();
      applyAudio();
      h_.change();
    } else if (t.is("hub.bt")) {
      if (js::truthy(m["unpair"])) forget(true); // it forgot this computer
    } else if (t.is("call.state")) onCall(m);
    else if (t.is("share.offer")) {
      if (share_) share_->offer(m);
    } else if (t.is("share.set")) {
      if (share_) share_->act("serve", Json{{"on", js::truthy(m["serve"])}});
    } else if (t.is("media.index") || t.is("media.has") || t.is("media.backup") || t.is("media.changed")) { // Photo backup's, never the window's
      if (!tapped(m) && backup_ && on("media")) backup_->answer(m);
    } else if (const char *w = answers(t)) answer(m, w);
  });
  its(0);
  for (const auto &fn : answered) fn();
}

void PhoneHub::state(const Json &m) {
  const auto perm = [](const Json &x) { const Json &p = x["perm"]; return p.is("ok") || p.is("partial") || p.is("ask") || p.is("none") ? p.s() : "ask"; };
  const auto missing = [](const Json &x) {
    Json l = Json::List{};
    for (const Json &v : x["missing"].list()) if (v.kind() == Json::String && l.list().size() < 8) l.push(v);
    return l;
  };
  const auto sims = [](const Json &x, bool text) {
    Json l = Json::List{};
    for (const Json &v : x["sims"].list()) {
      const Json &id = v["id"];
      if ((text ? id.kind() == Json::String : whole(id)) && l.list().size() < 4) l.push(Json{{"id", text ? Json(js::cut(id.s(), 200)) : id}, {"label", str(v["label"], 40)}});
    }
    return l;
  };
  const auto yes = [](const Json &v) { return js::truthy(v); };
  const Json &bt = m["bt"], &calls = m["calls"], &texts = m["messages"], &media = m["media"], &files = m["files"], &people = m["contacts"];
  const auto no = [](const Json &v) { return v.kind() == Json::Bool && !v; };
  // It couldn't drop its old pairing: this computer forgets the phone too, or it keeps keys the phone no longer has and TwinDesk's own
  // Bluetooth LE link to it fails on them.
  if (yes(bt["forget"]) && !state_["bt"]["forget"] && audio_) audio_->unpair();
  Json s;
  s.set("calls", Json{{"perm", perm(calls)}, {"missing", missing(calls)}, {"sims", sims(calls, true)}, {"companion", yes(calls["companion"])}}); // companion: Hold and the keypad work
  s.set("messages", Json{{"perm", perm(texts)}, {"missing", missing(texts)}, {"sims", sims(texts, false)}, {"mms", yes(texts["mms"])}});
  s.set("media", Json{{"perm", perm(media)}, {"remove", yes(media["remove"])}, {"backup", yes(media["backup"])}});
  s.set("files", Json{{"perm", perm(files)}, {"one", yes(files["one"])}, {"folders", yes(files["folders"])}});
  s.set("bt", Json{{"allowed", !no(bt["allowed"])}, {"radio", !no(bt["radio"])}, {"name", str(bt["name"], 100)}, {"bonded", bt["bonded"].kind() == Json::Bool ? bt["bonded"] : Json()},
                   {"le", yes(bt["le"])}, {"bonding", yes(bt["bonding"])}, {"forget", yes(bt["forget"])}});
  s.set("opens", yes(m["opens"]));
  s.set("contacts", people.kind() == Json::Object || people.kind() == Json::Array ? Json{{"on", yes(people["on"])}, {"perm", perm(people)}} : Json());
  state_ = std::move(s);
  if (audio_) audio_->phone(state_["bt"]["name"].s());
  if (backup_) backup_->kick(true); // a pass, if backup is on
  if (contacts_) contacts_->kick(false);
  askMissing(); // only now it's known which still weren't asked for
  h_.change();
}

// ---- from the window ----

void PhoneHub::act(const Json &r) {
  if (r.kind() != Json::Object) return;
  const Json &d = r["do"], &a = r["a"];
  if (d.is("set")) {
    if (!what(r["what"])) return;
    const bool to = js::truthy(r["on"]);
    s_.set(r["what"].s(), to);
    h_.save();
    if (phone()) policy();
    if (r["what"].is("calls") && !to && sound_) sound_->stop();
    applyAudio();
    h_.change();
  } else if (d.is("opt")) {
    const Json &via = r["callVia"], &dev = r["btDevice"];
    if (r["callAudio"].kind() == Json::Bool) {
      s_.set("callAudio", r["callAudio"]);
      if (!r["callAudio"] && sound_) sound_->stop();
    }
    if (via.is("auto") || via.is("bt") || via.is("link")) {
      s_.set("callVia", via);
      if (via.is("bt") && sound_) sound_->stop();
    }
    for (const char *k : {"callRing", "callPause"}) if (r[k].kind() == Json::Bool) s_.set(k, r[k]);
    if (dev.kind() == Json::String) btDevice(js::cut(dev.s(), 400)); // Windows' are long
    h_.save();
    if (phone()) policy();
    if (dev.kind() == Json::String && audio_) audio_->stop(), audio_.reset();
    applyAudio();
    h_.change();
  } else if (d.is("ask")) {
    if (what(r["what"]) || r["what"].is("bt")) h_.send(Json{{"t", "hub.ask"}, {"what", r["what"]}});
  } else if (d.is("upload")) upload(r["path"], r["paths"]);
  else if (d.is("seen")) {
    if (std::exchange(unread_, 0)) h_.change();
  } else if (d.is("send")) ask(r["msg"]);
  else if (d.is("audio")) audioAct(orNone(a));
  else if (d.is("chat")) chatAct(orNone(a), str(r["pkg"]));
  else if (d.is("text")) textAct(orNone(a), str(r["id"], 20));
  else if (d.is("call")) callAct(orNone(a), r);
  else if (d.is("share")) { if (share_) share_->act(orNone(a), r); }
  else if (d.is("tether")) { if (tether_) tether_->act(orNone(a), r); }
  else if (d.is("phonenet")) { if (net_) net_->act(orNone(a), r); }
  else if (d.is("out")) {
    if (!out_) {
      if (!(a.is("drag") || a.is("play") || a.is("open")) || !phone() || !h_.out) return;
      out_ = h_.out();
    }
    out_->act(r);
  } else if (d.is("copyImage")) copyImage(r["data"]);
  else if (d.is("shareImage")) shareImage(r["data"], r["name"]);
  else if (d.is("openImage")) openImage(r["data"], r["name"], r["with"].yes());
  else if (d.is("backup") || d.is("contacts")) { // {a: 'load'} as its settings open, then its own
    Backup *b = d.is("backup") ? load(backup_, h_.backup, nullptr, true) : load(contacts_, h_.contacts, nullptr, true);
    if (!b) return;
    if (a.is("load")) h_.change();
    else b->act(r);
  }
}

// What a page asks the phone for: only the fields each takes, only while that one is on.
void PhoneHub::ask(const Json &m) {
  const char *w = m.kind() == Json::Object ? asks(m["t"]) : nullptr;
  const auto to = w && on(w) ? phone() : std::nullopt;
  if (!to) return;
  const Json &t = m["t"];
  const auto n = [](const Json &v, int most, int other) { return std::max(1.0, std::min(double(most), whole(v) ? v.num() : other)); };
  Json out{{"t", t}};
  if (t.is("call.do")) return callAct(str(m["a"], 20), m);
  if (t.is("call.log")) out.set("n", n(m["n"], 300, 100));
  else if (t.is("contacts")) out.set("q", str(m["q"], 80));
  else if (t.is("sms.threads")) out.set("n", n(m["n"], 300, 60));
  else if (t.is("sms.thread")) out.set("id", str(m["id"], 20)), out.set("before", number(m["before"])), out.set("n", n(m["n"], 200, 50));
  else if (t.is("sms.part")) out.set("id", str(m["id"], 40));
  else if (t.is("sms.send")) {
    out.set("to", str(m["to"], 60)), out.set("body", str(m["body"], 5000)), out.set("ref", str(m["ref"], 60));
    if (whole(m["sim"]) && m["sim"].num() >= 0) out.set("sim", m["sim"]);
    // An MMS (phones that say messages.mms): a picture, everyone in a group.
    Json addrs = Json::List{};
    for (const Json &a : m["addrs"].list()) if (const std::string s = trim(str(a, 60)); !s.empty() && addrs.list().size() < 20) addrs.push(s);
    if (addrs.list().size() > 1) out.set("addrs", addrs);
    if (const std::string p = td::picture(m["image"], 6000000); !p.empty()) out.set("image", p);
  } else if (t.is("media.list")) {
    const Json &k = m["kind"], &al = m["album"];
    out.set("kind", k.is("all") || k.is("photos") || k.is("videos") || k.is("screenshots") ? k : Json("all"));
    out.set("before", str(m["before"], 40)), out.set("n", n(m["n"], 500, 120));
    const std::string s = orNone(al); // Android's number of it, the iPhone's name for it
    if (!s.empty() && s.size() <= 80 && std::all_of(s.begin(), s.end(), [](char c) { return isalnum(uint8_t(c)) || strchr("/_:.-", c); })) out.set("album", al);
  } else if (t.is("media.view")) out.set("id", str(m["id"], 40));
  else if (t.is("media.thumb") || t.is("media.save") || t.is("media.delete")) {
    if (t.is("media.delete") && !state_["media"]["remove"]) return; // an older phone app
    out.set("ids", ids(m["ids"]));
    if (t.is("media.delete") && out["ids"].list().empty()) return;
  } else if (t.is("fs.list")) {
    const auto p = phonePath(m["path"]);
    if (!p) return;
    out.set("path", *p), out.set("hidden", js::truthy(m["hidden"]));
  } else if (t.is("fs.do")) {
    const auto p = phonePath(m["path"]);
    const Json &a = m["a"];
    if (!p || !(a.is("mkdir") || a.is("rename") || a.is("delete"))) return;
    out.set("a", a), out.set("path", *p), out.set("ref", str(m["ref"], 60));
    if (a.is("delete")) {
      out.set("paths", pathsOf(m["paths"]));
      if (out["paths"].list().empty()) return;
    } else {
      out.set("name", fileName(m["name"]));
      if (!out["name"]) return;
    }
  } else if (t.is("fs.save")) {
    out.set("paths", pathsOf(m["paths"]));
    if (out["paths"].list().empty()) return;
  }
  // Save: the files come back as an ordinary Send, taken even with Take files from it off, since they were asked for here.
  if (t.is("media.save") || t.is("fs.save")) h_.asked(*to);
  h_.send(out);
}

// Files from here into a folder on the phone: it's told where this batch goes, then that goes as Send does.
void PhoneHub::upload(const Json &dir, const Json &paths) {
  const auto p = phonePath(dir);
  if (!p || !on("files") || !phone() || !h_.files) return;
  const auto go = [this, p = *p](const std::vector<std::string> &all) {
    std::vector<std::string> l; // not what was just dragged off the page: it came from there
    for (const auto &x : all) if (!x.empty() && l.size() < 1000 && !(out_ && out_->owns(x))) l.push_back(x);
    if (l.empty() || !phone()) return;
    const std::string batch = h_.uuid();
    h_.send(Json{{"t", "fs.expect"}, {"batch", batch}, {"path", p}});
    if (!h_.files(l, batch)) h_.data(Json{{"t", "fs.done"}, {"ok", false}, {"error", "Nothing to send"}, {"path", p}});
  };
  if (paths.kind() != Json::Array) {
    if (h_.choose) h_.choose(safe(go));
    return;
  }
  std::vector<std::string> l;
  for (const Json &x : paths.list()) if (x.kind() == Json::String) l.push_back(x.s());
  go(l);
}

// Answer, Decline, End, Call, Mute. Over Bluetooth the microphone that's muted is this computer's, else the phone's.
void PhoneHub::callAct(const std::string &a, const Json &m) {
  if (!on("calls") || !phone()) return;
  const Json go{{"t", "call.do"}, {"a", a}};
  const auto with = [&](const char *k, Json v) { Json g = go; g.set(k, std::move(v)); return g; };
  if (a == "mute") {
    muted_ = js::truthy(m["on"]);
    const Json v = audio_ ? audio_->view() : Json();
    if (soundHere()) sound_->mute(muted_);
    else if (v["state"].is("ready") && !(v["canMute"].kind() == Json::Bool && !v["canMute"])) audio_->mute(muted_);
    else h_.send(with("on", muted_));
    h_.change();
  } else if (a == "dial") {
    std::string to;
    for (const char c : str(m["number"], 60)) if ((c >= '0' && c <= '9') || (c && strchr("+*#,;", c))) to += c;
    if (to.empty()) return;
    fromHere_ = clock_.now();
    Json g = with("number", to);
    if (const std::string sim = str(m["sim"]); !sim.empty()) g.set("sim", sim);
    h_.send(g);
  } else if (a == "answer" || a == "end" || a == "silence") {
    if (a == "answer") fromHere_ = clock_.now();
    h_.send(go);
  } else if (a == "hold") h_.send(with("on", js::truthy(m["on"])));
  else if (a == "dtmf") {
    const std::string k = js::str(m["key"]);
    if (k.size() == 1 && strchr("0123456789*#", k[0])) h_.send(with("key", k));
  }
}

// ---- from the phone ----

void PhoneHub::onCall(const Json &m) {
  if (!on("calls")) return;
  const Json was = call_, &st = m["state"];
  if (!st.is("ringing") && !st.is("offhook")) {
    call_ = Json(), muted_ = false, fromHere_ = 0;
    if (was && sound_ && sound_->view()["app"].is(was["pkg"].s())) sound_->stop();
    if (was && audio_) audio_->idle(); // the microphone as it was, the next call here again
    if (was) ended_ = was, ended_.set("missed", was["state"].is("ringing") && was["dir"].is("in")), ended_.set("at", clock_.now());
  } else {
    const auto keep = [&](std::string now, const char *k) { return now.empty() && was ? was[k].s() : now; };
    Json can = Json::List{};
    for (const Json &x : m["can"].list()) if (x.is("hold") || x.is("dtmf") || x.is("silence")) can.push(x);
    call_ = Json{{"state", st}, {"number", keep(str(m["number"], 40), "number")}, {"name", keep(str(m["name"], 100), "name")}, {"photo", keep(td::picture(m["photo"], 60000), "photo")}, {"dir", m["dir"].is("out") ? "out" : "in"}};
    call_.set("since", was && was["state"].is(st.s()) ? was["since"] : Json(clock_.now())); // this computer's clock
    call_.set("held", js::truthy(m["held"])), call_.set("silenced", js::truthy(m["silenced"]));
    call_.set("quiet", m["quiet"].yes()); // it's in Do Not Disturb and doesn't let this one ring
    call_.set("can", can);
    call_.set("app", str(m["app"], 60)), call_.set("pkg", str(m["pkg"])); // a call in an app; "" for the phone line
  }
  // One under way with the hands-free link up: its sound comes here (the phone may keep it where it started there), unless it was sent to
  // the phone during this call. Over our own connection only one answered or dialed here does so by itself: with one answered on the phone,
  // somebody holds it.
  if (st.is("offhook") && !was["state"].is("offhook")) {
    pulled_ = false;
    const bool here = fromHere_ && clock_.now() - fromHere_ < 90000;
    clock_.after(1200, safe([this, here] {
      if (!call_["state"].is("offhook") || pulled_) return;
      if (here && on("callAudio") && viaLink()) return pulled_ = true, bring(call_["pkg"].s());
      const Json v = audio_ ? audio_->view() : Json();
      if (!v["state"].is("ready") || js::truthy(v["here"]) || (v["canMove"].kind() == Json::Bool && !v["canMove"])) return;
      pulled_ = true;
      audio_->transfer(true);
    }));
  }
  h_.call(call_, was);
  h_.change();
}

bool PhoneHub::quietCall() const { return call_["quiet"].yes() && call_["state"].is("ringing") && h_.followDnd(); }

void PhoneHub::answer(const Json &its, const char *w) {
  if (!on(w)) return;
  Json m = its;
  if (m.has("data")) m.set("data", td::picture(m["data"], 12000000)); // pictures only
  if (m["t"].is("sms.new") && js::truthy(m["msg"]) && !js::truthy(m["msg"]["out"])) unread_++, h_.change();
  if (!tapped(m)) h_.data(m);
}

bool PhoneHub::tapped(const Json &m) {
  bool own = false;
  for (const auto &[id, fn] : std::map<int, std::function<bool(const Json &)>>(taps_)) own = fn(m) || own;
  return own;
}

// ---- a call's sound over Bluetooth ----

// The Bluetooth device the connected phone is: each phone its own.
std::string PhoneHub::btDevice() const {
  const auto p = phone();
  return p ? orNone(s_["btDevices"][p->id]) : "";
}
void PhoneHub::btDevice(const std::string &id) {
  const auto p = phone();
  if (!p) return;
  Json all = s_["btDevices"].kind() == Json::Object ? s_["btDevices"] : Json();
  all.set(p->id, id);
  s_.set("btDevices", all);
  h_.save();
}

// There only while Calls and its Bluetooth are on, with a phone. An iPhone's is another piece (shared/ancscall.js).
void PhoneHub::applyAudio() {
  const auto p = phone();
  if (!h_.audio || !on("calls") || !on("callAudio") || s_["callVia"].is("link") || !p || p->os == "ios") {
    unwatchPair();
    if (audio_) audio_->stop(), audio_.reset(), h_.change();
    return;
  }
  if (audio_) return;
  AudioHooks a;
  a.device = [this] { return btDevice(); };
  a.save = safe([this](const std::string &id) { btDevice(id); });
  a.change = safe([this] { h_.change(); });
  a.address = safe([this](const std::string &at) { if (phone()) h_.send(Json{{"t", "hub.bt"}, {"address", at}}); });
  audio_ = h_.audio(std::move(a));
  if (audio_) audio_->start(state_["bt"]["name"].s());
}

void PhoneHub::audioAct(const std::string &a) {
  const Json st = sound_ ? sound_->view()["state"] : Json();
  if (a == "phone" && (st.is("starting") || st.is("on"))) return pulled_ = true, sound_->stop();
  if (a == "here" && call_ && viaLink()) return pulled_ = true, bring(call_["pkg"].s());
  if (!audio_) return;
  if (a == "here" || a == "phone") pulled_ = true, audio_->transfer(a == "here");
  else if (a == "connect") audio_->start(state_["bt"]["name"].s());
  else if (a == "check") audio_->check(); // back in the window: paired meanwhile?
  else if (a == "settings") pairHere();
  else if (a == "forget") forget(false);
}

// This computer's Bluetooth settings, where the person pairs the phone (TwinDesk doesn't); it's looked for until it's there.
void PhoneHub::pairHere() {
  if (h_.btSettings) h_.btSettings();
  watchPair();
}

// Both forget each other, so neither keeps keys the other dropped, and the settings open to pair again. The phone hears first: over
// Bluetooth LE the session may go with the pairing.
void PhoneHub::forget(bool fromPhone) {
  h_.unasked();
  if (!audio_) return;
  if (!fromPhone && phone()) h_.send(Json{{"t", "hub.bt"}, {"address", orNone(audio_->view()["address"])}, {"unpair", true}});
  audio_->unpair();
  pairHere();
}

void PhoneHub::watchPair() {
  if (pairTimer_) clock_.cancel(pairTimer_);
  look(clock_.now() + kPairWatch);
  h_.change();
}
void PhoneHub::look(int64_t until) {
  pairTimer_ = clock_.after(kPairPoll, safe([this, until] {
    const Json st = audio_ ? audio_->view()["state"] : Json();
    if (!st || st.is("ready") || st.is("connecting") || st.is("off") || clock_.now() > until) return unwatchPair();
    look(until);
    audio_->check();
  }));
}
void PhoneHub::unwatchPair() {
  if (!pairTimer_) return;
  clock_.cancel(std::exchange(pairTimer_, 0));
  h_.change();
}

// ---- and over our own connection ----

PhoneHub::Sound *PhoneHub::sound() {
  if (!sound_ && h_.sound) sound_ = h_.sound();
  return sound_.get();
}
bool PhoneHub::canLink() const {
  const auto p = phone();
  return h_.sound && p && p->os == "android" && h_.adb && h_.adb();
}
// It would go that way now: picked, or Bluetooth can't carry it.
bool PhoneHub::viaLink() const {
  if (!canLink() || s_["callVia"].is("bt")) return false;
  if (s_["callVia"].is("link")) return true;
  const Json v = audio_ ? audio_->view() : Json();
  return !(v["state"].is("ready") && !(v["canMove"].kind() == Json::Bool && !v["canMove"]));
}
bool PhoneHub::soundHere() const { return sound_ && sound_->view()["state"].is("on"); }
void PhoneHub::bring(const std::string &app) {
  Sound *c = sound();
  if (c) c->mute(muted_), c->start(app);
}

// A game's or a chat app's voice chat, which the phone doesn't tell as a call.
void PhoneHub::chatAct(const std::string &a, const std::string &pkg) {
  if (!on("calls") || !h_.sound || !phone()) return;
  if (a == "phone") { if (sound_) sound_->stop(); }
  else if (a == "here") { if (!call_ || call_["pkg"].is(pkg)) bring(pkg); } // a call has the sound
  else if (a == "find" && !chats_["busy"]) {
    const int mine = ++chatsAsked_;
    chats_ = Json{{"busy", true}, {"items", Json::List{}}, {"error", ""}};
    h_.change();
    Sound *c = sound();
    if (c) c->chats(safe([this, mine](const Json &items, const std::string &error) {
      if (chatsAsked_ != mine) return; // another phone meanwhile
      chats_ = Json{{"busy", false}, {"items", error.empty() ? items : Json(Json::List{})}, {"error", error}};
      h_.change();
    }));
  }
}

// A conversation marked or deleted on the phone itself.
void PhoneHub::textAct(const std::string &a, const std::string &id) {
  if (!on("messages") || !phone() || !h_.sound) return;
  smsmanage::manage(canLink() ? h_.shell : nullptr, a, id, safe([this, a, id](Json r) {
    Json m{{"t", "sms.managed"}, {"a", a}, {"id", id}};
    for (const auto &[k, v] : r.map()) m.set(k, v);
    h_.data(m);
  }));
}

// ---- Photos' viewer ----

std::string PhoneHub::picture(const Json &data) const {
  const std::string p = td::picture(data, 40000000);
  const std::string b = p.empty() ? "" : js::unbase64(std::string_view(p).substr(p.find(',') + 1));
  return !b.empty() && h_.readable(b) ? b : "";
}
bool PhoneHub::copyImage(const Json &data) {
  const std::string b = picture(data);
  if (!b.empty()) h_.copy(b);
  return !b.empty();
}
bool PhoneHub::shareImage(const Json &data, const Json &name) {
  const std::string b = h_.share ? picture(data) : "", file = b.empty() ? "" : tempPhoto(b, name);
  if (file.empty()) return false;
  const std::string base = fs::u8path(file).filename().u8string();
  return h_.share(file, base.substr(0, base.size() - 4)), true;
}
bool PhoneHub::openImage(const Json &data, const Json &name, bool with) {
  const std::string b = picture(data), file = b.empty() ? "" : tempPhoto(b, name);
  if (!file.empty()) h_.open(file, with);
  return !file.empty();
}

// As a file in the temporary folder's TwinDesk Photos, emptied of those over an hour old.
std::string PhoneHub::tempPhoto(const std::string &bytes, const Json &name) {
  std::error_code e;
  const fs::path dir = fs::u8path(h_.temp) / "TwinDesk Photos";
  fs::create_directories(dir, e);
  for (fs::directory_iterator i(dir, e), end; !e && i != end; i.increment(e)) {
    std::error_code no;
    const auto at = fs::last_write_time(i->path(), no);
    if (!no && fs::file_time_type::clock::now() - at > std::chrono::hours(1)) fs::remove(i->path(), no);
  }
  std::string base = fileName(name);
  if (base.empty()) base = "Photo";
  if (const size_t dot = base.rfind('.'); dot != std::string::npos) base.resize(dot);
  for (char &c : base) if (strchr("\\:*?\"<>|", c)) c = '_';
  base = js::cut(base, 120);
  const fs::path file = dir / fs::u8path((base.empty() ? "Photo" : base) + ".jpg");
  std::ofstream f(file, std::ios::binary | std::ios::trunc);
  f.write(bytes.data(), std::streamsize(bytes.size()));
  f.close();
  if (!f) return h_.log("[hub] photo file: it couldn’t be written"), "";
  return file.u8string();
}

// ---- asked, and waited for ----

void PhoneHub::request(const Json &m, const std::string &type, std::function<bool(const Json &)> match, std::function<void(const Json *, const std::string &)> done) {
  if (!phone()) return done(nullptr, "The phone went away");
  const int id = ++nextWait_;
  Wait w{type, match ? std::move(match) : [](const Json &) { return true; }, std::move(done)};
  w.timer = clock_.after(30000, safe([this, id] {
    const auto i = waits_.find(id);
    if (i == waits_.end()) return;
    const auto done = std::move(i->second.done);
    waits_.erase(i);
    done(nullptr, "The phone didn’t answer");
  }));
  waits_[id] = std::move(w);
  ask(m);
}

void PhoneHub::textBackup(std::function<void(std::function<void(const std::string &)>)> pick, std::function<bool(const std::string &, const std::string &)> write, std::function<void(const Json &)> done) {
  const auto no = [done](const std::string &why) { done(Json{{"ok", false}, {"error", why}}); };
  const bool texts = on("messages"), calls = on("calls");
  const auto p = phone();
  if (texts_) return no("A backup is already under way");
  if (!p) return no("Connect the phone first");
  if (!texts && !calls) return no("Turn on Messages or Calls first");
  pick(safe([=, name = p->name](const std::string &file) {
    if (file.empty()) return done(Json{{"ok", false}, {"canceled", true}});
    const auto progress = [this](Json to) { texts_ = std::move(to), h_.change(); };
    progress(Json{{"threads", 0}, {"of", 0}, {"messages", 0}});
    textbackup::collect([this](const Json &m, const std::string &type, std::function<bool(const Json &)> match, std::function<void(const Json *, const std::string &)> then) { request(m, type, std::move(match), std::move(then)); },
                        texts, calls, progress, safe([=](textbackup::Data *d, const std::string &why) {
      const bool ok = d && write(file, textbackup::file(*d, name, clock_.now()));
      progress(Json());
      if (!ok) return no(why.empty() ? "The backup didn’t finish" : why);
      done(Json{{"ok", true}, {"path", file}, {"threads", d->threads.list().size()}, {"messages", d->messages}, {"calls", d->calls.list().size()}});
    }));
  }));
}

Json PhoneHub::view() const {
  const auto p = phone();
  Json v;
  for (const char *w : kWhat) v.set(w, on(w));
  v.set("callAudio", on("callAudio"));
  v.set("callRing", !(s_["callRing"].kind() == Json::Bool && !s_["callRing"])), v.set("callPause", on("callPause"));
  v.set("callVia", s_["callVia"] ? s_["callVia"] : Json("auto")), v.set("btDevice", btDevice());
  v.set("connected", bool(p)), v.set("name", p ? p->name : "");
  v.set("supported", bool(state_)); // it answered: an older one doesn't know these
  v.set("perm", state_), v.set("call", call_), v.set("ended", ended_), v.set("unread", unread_), v.set("muted", muted_);
  v.set("audio", audio_ ? audio_->view() : Json()), v.set("canAudio", bool(h_.audio)), v.set("audioLimit", audioLimit_), v.set("audioStore", audioStore_);
  Json link;
  if (h_.sound) {
    link = Json{{"can", canLink()}, {"via", viaLink()}};
    const Json s = sound_ ? sound_->view() : Json{{"state", "off"}, {"app", ""}, {"error", ""}};
    for (const auto &[k, x] : s.map()) link.set(k, x);
    link.set("chats", chats_);
  }
  v.set("link", link);
  v.set("btSettings", bool(h_.btSettings)), v.set("pairWatch", pairTimer_ != 0);
  v.set("share", share_ ? share_->view() : Json()), v.set("tether", tether_ ? tether_->view() : Json()), v.set("phoneNet", net_ ? net_->view() : Json());
  v.set("shareSheet", bool(h_.share));
  const auto b = [](const std::unique_ptr<Backup> &b, bool has) { return !has ? Json() : b ? b->view() : Json{{"loaded", false}}; };
  v.set("backup", b(backup_, bool(h_.backup))), v.set("contacts", b(contacts_, bool(h_.contacts)));
  return v;
}

// ---- which phone ----

HubLink::HubLink(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) { refresh("", false); }
HubLink::~HubLink() { alive_.reset(); }

void HubLink::joined(const Peer &p) {
  if (!p.phone() || p.id != id_ || id_.empty()) return refresh();
  last_ = p;
  h_.client(p); // its phone again, a new session
}
void HubLink::left(const std::optional<Peer> &p) {
  if (!p || p->id != id_ || id_.empty()) return refresh(); // another: nothing here changes
  id_.clear(), last_.reset();
  h_.closed(*p);
  refresh(p->id);
  clock_.after(0, [this, id = p->id, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) refresh(id); }); // once the rest has moved on from it too
}
void HubLink::refresh(const std::string &gone) { refresh(gone, true); }
void HubLink::refresh(const std::string &gone, bool say) {
  if (current() && h_.held()) return;
  const auto c = h_.active();
  const std::string next = c && c->phone() && c->id != gone && h_.peer(c->id) ? c->id : "";
  if (next == id_) return;
  std::optional<Peer> was;
  if (!id_.empty()) was = h_.peer(id_), was = was ? was : last_; // gone already: as it was last seen
  id_ = next;
  last_ = current();
  if (was) {
    const std::string to = last_ ? last_->name.empty() ? next : last_->name : "no phone";
    h_.log("[phone] Calls, Messages and Photos leave " + (was->name.empty() ? was->id : was->name) + " for " + to);
    h_.send(was->id, Json{{"t", "hub.policy"}, {"calls", false}, {"messages", false}, {"media", false}, {"files", false}, {"bt", false}});
    h_.closed(*was);
  }
  if (last_ && say) h_.client(*last_);
}

// ---- texts, on the phone itself ----
// Android lets only the phone's texting app change its texts, and the shell: whose right to is on for that moment, and put back as it was.

std::string smsmanage::command(const std::string &a, const std::string &thread) {
  if (thread.empty() || thread.size() > 18 || thread.find_first_not_of("0123456789") != std::string::npos) return "";
  const std::string where = "thread_id=" + thread, w = a == "delete" ? where : where + " AND read=0";
  const auto store = [](const char *s) { return std::string("--uri content://") + s; };
  std::string does;
  if (a == "read") for (const char *s : {"sms", "mms"}) does += (does.empty() ? "" : " && ") + ("content update " + store(s) + " --bind read:i:1 --bind seen:i:1 --where \"" + where + " AND read=0\"");
  else if (a == "unread") { // said of the newest one that came in, as the texting apps do
    const auto id = [&](const char *s) { return "id=$(content query " + store(s) + "/inbox --projection _id --where \"" + where + "\" --sort \"date DESC\" | sed -n '1s/.*_id=\\([0-9]*\\).*/\\1/p'); "; };
    const auto set = [&](const char *s) { return "content update " + store(s) + "/$id --bind read:i:0; "; };
    does = id("sms") + "if [ -n \"$id\" ]; then " + set("sms") + "else " + id("mms") + "[ -n \"$id\" ] && " + set("mms") + "fi";
  } else if (a == "delete") for (const char *s : {"sms", "mms"}) does += (does.empty() ? "" : " && ") + ("content delete " + store(s) + " --where \"" + where + "\"");
  else return "";
  // Done is what the phone's store says after, not that the command ran.
  const auto left = [&](const char *s) { return "content query " + store(s) + " --projection _id --where \"" + w + "\" | grep -q '^Row:'"; };
  const std::string check = a == "unread" ? "{ " + left("sms") + " || " + left("mms") + "; }" : "! " + left("sms") + " && ! " + left("mms");
  return "was=$(appops get com.android.shell WRITE_SMS | sed -n 's/.*WRITE_SMS: \\([a-z]*\\).*/\\1/p' | head -1); appops set com.android.shell WRITE_SMS allow; { " + does + "; } 2>&1; " + check +
         "; r=$?; appops set com.android.shell WRITE_SMS ${was:-default}; exit $r";
}

void smsmanage::manage(const std::function<void(const std::string &, int, Adb::Done)> &shell, const std::string &a, const std::string &thread, std::function<void(Json)> done) {
  const auto no = [](const char *why) { return Json{{"ok", false}, {"error", why}}; };
  const std::string line = command(a, thread);
  if (line.empty()) return done(no("Not done"));
  if (!shell) return done(no("Needs wireless debugging or a USB cable (Connection)"));
  shell(line, 15000, [no, done = std::move(done)](const Adb::Result &r) {
    const std::string all = r.out + r.err; // `content` says its errors and still ends well
    const bool bad = r.code || all.find("Error while accessing provider") != std::string::npos || all.find("Exception") != std::string::npos || all.find("[ERROR]") != std::string::npos;
    done(bad ? no("The phone didn’t allow it") : Json{{"ok", true}});
  });
}

// ---- the texts and calls, into a file ----

namespace {
constexpr int kThreads = 300, kPage = 200, kPages = 500;
struct Collect : std::enable_shared_from_this<Collect> {
  textbackup::Request request;
  bool calls = false;
  std::function<void(const Json &)> progress;
  std::function<void(textbackup::Data *, const std::string &)> done;
  textbackup::Data out;
  Json threads;
  size_t at = 0;
  double before = 0;
  int page = 0, read = 0;
  std::string id;
  std::set<std::string> seen;
  std::vector<Json> kept; // of this conversation

  static Json item(const Json &m) {
    Json o{{"id", orNone(m["id"])}, {"at", number(m["at"])}, {"out", js::truthy(m["out"])}};
    if (js::truthy(m["from"])) o.set("from", js::str(m["from"]));
    o.set("body", m["body"].kind() == Json::String ? m["body"] : Json(""));
    if (js::truthy(m["status"])) o.set("status", m["status"]);
    Json parts = Json::List{};
    for (const Json &p : m["parts"].list()) parts.push(Json{{"type", orNone(p["type"])}});
    if (!parts.list().empty()) o.set("parts", parts);
    return o;
  }
  void ask(const Json &m, const char *type, std::function<bool(const Json &)> match, void (Collect::*then)(const Json &)) {
    request(m, type, std::move(match), [me = shared_from_this(), then](const Json *a, const std::string &why) { a ? ((*me).*then)(*a) : me->done(nullptr, why); });
  }
  void begin(bool texts) { texts ? ask(Json{{"t", "sms.threads"}, {"n", kThreads}}, "sms.threads", nullptr, &Collect::listed) : log(); }
  void listed(const Json &r) { threads = r["items"], next(); }
  void next() {
    for (; at < threads.list().size(); at++) {
      id = orNone(threads.at(at)["id"]);
      if (id.empty()) continue;
      seen.clear(), kept.clear(), before = 0, page = 0;
      return more();
    }
    log();
  }
  void more() {
    ask(Json{{"t", "sms.thread"}, {"id", id}, {"before", before}, {"n", kPage}}, "sms.thread", [id = id, before = before](const Json &m) { return js::str(m["id"]) == id && number(m["before"]) == before; }, &Collect::paged);
  }
  // The next page is asked from just after this one's oldest time, not from it: those that share that time (an MMS's is whole seconds)
  // would be left out. The ones already kept come again, and go by their id. A page with nothing new ends it.
  void paged(const Json &a) {
    const Json &items = a["items"];
    std::vector<Json> fresh;
    double oldest = 0;
    bool any = false;
    for (const Json &m : items.list()) {
      Json o = item(m);
      const double t = number(m["at"]);
      oldest = any ? std::min(oldest, t) : t, any = true;
      if (!o["id"] || !seen.count(o["id"].s())) fresh.push_back(std::move(o));
    }
    for (const Json &m : fresh) if (m["id"]) seen.insert(m["id"].s());
    kept.insert(kept.begin(), fresh.begin(), fresh.end());
    if (js::truthy(a["more"]) && any && !fresh.empty() && oldest + 1 != before && ++page < kPages) return before = oldest + 1, more();
    std::stable_sort(kept.begin(), kept.end(), [](const Json &x, const Json &y) { return x["at"].num() < y["at"].num(); });
    const Json &t = threads.at(at++);
    Json addrs = Json::List{}, l = Json::List{};
    for (const Json &x : t["addrs"].list()) addrs.push(js::str(x));
    for (Json &m : kept) l.push(std::move(m));
    out.messages += int(kept.size());
    out.threads.push(Json{{"id", id}, {"name", js::truthy(t["name"]) ? t["name"] : Json("")}, {"addrs", addrs}, {"messages", l}});
    progress(Json{{"threads", ++read}, {"of", threads.list().size()}, {"messages", out.messages}});
    next();
  }
  void log() { calls ? ask(Json{{"t", "call.log"}, {"n", 300}}, "call.log", nullptr, &Collect::logged) : done(&out, ""); }
  void logged(const Json &r) {
    for (const Json &c : r["items"].list()) {
      out.calls.push(Json{{"number", orNone(c["number"])}, {"name", orNone(c["name"])}, {"type", orNone(c["type"])}, {"at", number(c["at"])}, {"duration", number(c["dur"])}});
    }
    done(&out, "");
  }
};
void pretty(const Json &v, size_t deep, std::string &o) { // JSON.stringify(v, null, 1)
  const bool list = v.kind() == Json::Array;
  const size_t n = list ? v.list().size() : v.map().size();
  if ((!list && v.kind() != Json::Object) || !n) return void(o += v.text());
  o += list ? '[' : '{';
  for (size_t k = 0; k < n; k++) {
    o += k ? ",\n" : "\n", o.append(deep + 1, ' ');
    if (!list) o += Json(v.map()[k].first).text() + ": ";
    pretty(list ? v.list()[k] : v.map()[k].second, deep + 1, o);
  }
  o += '\n', o.append(deep, ' '), o += list ? ']' : '}';
}
} // namespace

void textbackup::collect(Request request, bool texts, bool calls, std::function<void(const Json &)> progress, std::function<void(Data *, const std::string &)> done) {
  const auto c = std::make_shared<Collect>();
  c->request = std::move(request), c->calls = calls, c->progress = std::move(progress), c->done = std::move(done);
  c->begin(texts);
}

std::string textbackup::file(const Data &d, const std::string &phone, int64_t at) {
  const std::time_t s = std::time_t(at / 1000);
  std::tm t{};
#ifdef _WIN32
  gmtime_s(&t, &s);
#else
  gmtime_r(&s, &t);
#endif
  char day[32], when[48];
  std::strftime(day, sizeof day, "%Y-%m-%dT%H:%M:%S", &t);
  std::snprintf(when, sizeof when, "%s.%03dZ", day, int(at % 1000));
  std::string o;
  pretty(Json{{"app", "TwinDesk"}, {"kind", "texts-and-calls"}, {"v", 1}, {"phone", phone}, {"exportedAt", when}, {"conversations", d.threads}, {"calls", d.calls}}, 0, o);
  return o + '\n';
}

} // namespace td
