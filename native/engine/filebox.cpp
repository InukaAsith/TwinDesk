// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "filebox.h"
#include "crypto.h"
#include <algorithm>
#include <chrono>

namespace td {

namespace {
constexpr int kAwakeMs = 60000; // after the last byte (shared/awake.js)

int64_t clockNow() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }
std::string inId(const std::string &from, const std::string &root) { return "i:" + Json(Json::List{from, root}).text(); }
Json paths(const std::vector<std::string> &l) {
  Json::List o;
  for (const auto &p : l) o.push_back(p);
  return o;
}
Json names(const std::vector<std::string> &l) {
  Json::List o;
  for (const auto &p : l) o.push_back(places::base(p));
  return o;
}
} // namespace

FileBox::FileBox(Loop &loop, const std::string &data, std::string downloads, const std::string &key, const std::string &cert, Hooks hooks)
    : loop_(loop), downloads_(std::move(downloads)), on_(std::move(hooks)), outbox_(loop, &disk_, places::join(data, "outbox.json"), waits()), disk_(loop), fx2_(Fx2::off() ? nullptr : std::make_unique<Fx2>(loop)),
      partials_(loop, places::join(data, "partials.json"), Partials::Hooks{clockNow, [](const std::string &d) { return places::room(d); }}),
      tx_(loop, Transfers::Hooks{[this] { on_.change(); }, {}}), shared_(loop, disk_, partials_, tx_) {
  if (fx2_) fx2_->listen(key, cert);
  const std::string incoming = places::join(data, "incoming");

  Receive::Hooks r;
  r.send = [this](const Json &m) { on_.send(m); };
  r.accepts = [this] { return on_.settings()["acceptFromMac"].yes(); };
  r.folder = [this] { return folder(); };
  r.peer = on_.peer;
  r.connected = [this] { return on_.session().has_value() || !on_.peer().id.empty(); };
  r.changed = r.recent = [this] { on_.change(); };
  r.batch = [this](const Receive::Ended &e) {
    on_.log("[files] " + std::to_string(e.files) + " of " + std::to_string(e.count) + " came" + (e.ok ? "" : ", not all"));
    if (e.kind == "paste" && on_.pasted) on_.pasted(e);
  };
  r.show = [this](const std::vector<std::string> &l, bool pasted) {
    if (l.empty()) return;
    if (pasted) on_.helper("selectItems", Json{{"dir", places::dir(l[0])}, {"names", names(l)}}, {});
    else on_.reveal(l[0]);
  };
  r.clipReceived = [this] { return on_.settings()["clipReceived"].yes(); };
  r.toClipboard = [this](const std::vector<std::string> &l) { on_.helper("clipFiles", Json{{"paths", paths(l)}}, {}); };
  r.flickOpen = [this] { return on_.settings()["flickOpen"].yes(); };
  r.front = [this](std::function<void(Receive::Front)> go) {
    on_.helper("frontFolder", Json(), [go](const Json &m) { go({m["path"].s(), m["path"].s().empty() && m["app"] ? Json{{"hwnd", m["hwnd"]}} : Json()}); });
  };
  r.into = [this](const std::vector<std::string> &l, const Json &app) { on_.helper("pasteFiles", Json{{"paths", paths(l)}, {"hwnd", app["hwnd"]}}, {}); };
  r.flickShow = [this](const std::string &d, const std::vector<std::string> &l) { on_.helper("selectItems", Json{{"dir", d}, {"names", names(l)}}, {}); };
  receive_ = std::make_unique<Receive>(shared_, incoming, r);
  shared_.clean(incoming, folder());

  Files::Hooks f;
  f.session = on_.session;
  f.chunk = [this](const std::string &id, int64_t seq, std::string &&d) { receive_->chunk(id, seq, std::move(d)); };
  f.deliver = [this](const Json &m) { message(m); };
  f.send = on_.send;
  f.awake = [this] { move(); };
  f.fallback = [this](const std::string &from, const std::string &to, const std::string &why) { on_.log("[files] " + from + " → " + to + ": " + why); };
  f.randomHex = randomHex;
  files_ = std::make_unique<Files>(loop, disk_, net, f, fx2_.get());
  files_->receiver(receive_->receiver());
  files_->pressure([this](const std::string &id, std::function<void()> go) { return receive_->pressure(id, std::move(go)); });

  Sending::Hooks s;
  s.send = on_.send, s.ble = on_.ble, s.backlog = on_.backlog, s.changed = on_.change, s.log = on_.log;
  s.peer = [this] { return who(); };
  sending_ = std::make_unique<Sending>(loop, disk_, *files_, tx_, outbox_, s);
}

Outbox::Hooks FileBox::waits() {
  Outbox::Hooks o;
  o.now = clockNow;
  o.hours = [this] { return on_.settings()["outboxHours"].num(24); };
  o.peer = [this] { return who(); };
  o.go = [this](const Outbox::Entry &e) { sending_->go(e); };
  o.changed = [this] { on_.change(); };
  o.id = [] { return randomHex(16); };
  return o;
}
std::optional<Outbox::Who> FileBox::who() const {
  const Receive::Peer p = on_.peer();
  if (p.id.empty()) return {};
  return Outbox::Who{p.id, p.name};
}

FileBox::~FileBox() {
  loop_.cancel(awake_);
  sending_.reset(), files_.reset(), receive_.reset();
}

void FileBox::move() {
  if (!awake_) on_.busy(true);
  loop_.cancel(awake_);
  awake_ = loop_.after(kAwakeMs, [this] { awake_ = 0, on_.busy(false); });
}

void FileBox::connected() {
  const auto s = on_.session();
  if (fx2_) fx2_->need(s && !s->host ? "guest" : "host", true);
  files_->reset(), sending_->connected();
}
void FileBox::closed() {
  if (fx2_) fx2_->need("host", false), fx2_->need("guest", false);
  sending_->closed(), files_->reset(), receive_->closed();
}

bool FileBox::message(const Json &m) {
  const std::string &t = m["t"].s();
  if (t == "files.done" || t == "files.ctl") return sending_->message(m), true;
  if (t.rfind("file.", 0) != 0) return false;
  if (files_->incoming(m)) return true;
  if (t == "file.offer") receive_->offer(m);
  else if (t == "file.chunk") receive_->chunk(m);
  else if (t == "file.end") receive_->end(m);
  else if (t == "file.cancel") receive_->cancel(m), sending_->message(m);
  else sending_->message(m);
  return true;
}

std::string FileBox::folder() { return received_.folder(on_.settings()["receivedFolder"].s(), downloads_, clockNow()); }

Json FileBox::view() {
  Json::List recent;
  for (const auto &r : receive_->recent()) recent.push_back(Receive::shown(r));
  Json o = sending_->view();
  o.set("transfers", transfers()), o.set("recent", recent), o.set("received", folder()), o.set("incoming", receive_->view());
  return o;
}

Json FileBox::transfers() {
  Json::List o;
  const auto row = [&o](Json j, Json::List can) { j.set("can", std::move(can)), o.push_back(std::move(j)); };
  const auto all = outbox_.all();
  std::set<std::string> known;
  for (size_t i = 0; i < all.size(); i++) {
    const Outbox::Entry &e = *all[i];
    Json j{{"id", "o:" + e.id}, {"dir", "out"}, {"name", e.name}, {"peerName", e.peerName}, {"state", e.state}, {"error", e.error}, {"at", double(e.at)},
      {"files", e.counted && e.files ? e.files : e.doneFiles + double(e.planned ? e.list.size() : e.paths.size())}, {"bytes", e.bytes}, {"moved", e.doneBytes}, {"filesDone", e.doneFiles}, {"speed", 0}, {"left", Json()}, {"now", Json::List{}}};
    if (!e.batch.empty()) {
      known.insert(e.batch);
      const Json p = tx_.progress(e.batch);
      for (const auto &[k, v] : p.map()) j.set(k, v);
    }
    Json::List can{"cancel"};
    if (e.state == "active") can.push_back("pause"), can.push_back("stop");
    else can.push_back(e.state == "waiting" ? "pause" : "resume");
    if (i > 0) can.push_back("up"), can.push_back("top");
    if (i + 1 < all.size()) can.push_back("down");
    row(std::move(j), std::move(can));
  }
  for (const auto &t : tx_.live()) { // a paste, and what comes in
    if (t.kind == "backup" || known.count(t.key)) continue;
    Json j{{"id", t.dir == "in" ? inId(t.peer, t.root) : "b:" + t.key}, {"dir", t.dir}, {"name", t.name}, {"peerName", t.peerName}, {"state", "active"}, {"error", ""}, {"at", double(t.at)}, {"files", t.files}, {"bytes", t.bytes}};
    const Json p = tx_.progress(t.key);
    for (const auto &[k, v] : p.map()) j.set(k, v);
    row(j, t.dir == "in" && t.ctl ? Json::List{"pause", "stop", "cancel"} : Json::List{"cancel"});
  }
  for (const auto &b : partials_.batches()) {
    if (b->live || b->name.empty()) continue;
    const bool there = b->ctl && receive_->from() == b->from && receive_->connected();
    row(Json{{"id", inId(b->from, b->root)}, {"dir", "in"}, {"name", b->name}, {"peerName", b->peerName}, {"state", b->state.empty() ? "waiting" : b->state}, {"error", b->error}, {"at", double(b->at)},
      {"files", b->files}, {"bytes", b->bytes}, {"moved", b->moved}, {"filesDone", b->filesDone}, {"speed", 0}, {"left", Json()}, {"now", Json::List{}}}, there ? Json::List{"cancel", "resume"} : Json::List{"cancel"});
  }
  for (const auto &f : tx_.finished)
    row(Json{{"id", f.id}, {"dir", f.dir}, {"name", f.name}, {"peer", f.peer}, {"peerName", f.peerName}, {"state", f.state}, {"error", f.error}, {"at", double(f.at)}, {"files", f.files}, {"bytes", f.bytes},
      {"moved", f.moved}, {"filesDone", f.filesDone}, {"speed", 0}, {"left", Json()}, {"now", Json::List{}}}, f.path.empty() ? Json::List{"remove"} : Json::List{"remove", "open", "show"});
  return o;
}

void FileBox::act(const std::string &op, const Json &id) {
  if (op == "pauseAll" || op == "resumeAll" || op == "cancelAll") {
    const std::string one = op.substr(0, op.size() - 3);
    const Json all = transfers();
    for (const Json &x : all.list())
      for (const Json &c : x["can"].list()) if (c.is(one)) act(one, x["id"]);
    return;
  }
  if (op == "clear") return tx_.finished.clear(), tx_.changed();
  const std::string &s = id.s();
  if (s.rfind("o:", 0) == 0) {
    const Outbox::Entry *e = outbox_.get(s.substr(2));
    if (!e) return;
    const std::string id = e->id, batch = e->batch, cont = e->cont, peer = e->peer;
    const bool active = e->state == "active";
    if (op == "up" || op == "down" || op == "top") return outbox_.move(id, op) ? sending_->reorder() : void();
    if (op == "pause" || op == "stop") active ? sending_->pause(batch, op == "stop" ? "stopped" : "paused") : outbox_.hold(id);
    else if (op == "resume") outbox_.resume(id);
    else if (op == "cancel") {
      if (active) return void(sending_->cancelBatch(batch));
      outbox_.remove(id);
      if (!cont.empty()) sending_->abandon(peer, cont); // what's there of it goes over there too
    }
    return;
  }
  if (s.rfind("b:", 0) == 0) return op == "cancel" ? void(sending_->cancelBatch(s.substr(2))) : void();
  if (s.rfind("i:", 0) == 0) {
    Json at;
    if (!Json::parse(s.substr(2), at)) return;
    const std::string from = at.at(0).s(), root = at.at(1).s();
    const bool theirs = receive_->from() == from;
    if (op == "cancel") {
      if (theirs) receive_->cancelIn(root);
      partials_.forget(from, root), tx_.changed();
    } else if (theirs && (op == "pause" || op == "resume" || op == "stop")) receive_->ctl(root, op);
    return;
  }
  const auto f = std::find_if(tx_.finished.begin(), tx_.finished.end(), [&](const auto &x) { return x.id == s; });
  if (f == tx_.finished.end()) return;
  const std::string path = f->path;
  if (op == "remove") tx_.finished.erase(f), tx_.changed();
  else if (op == "show" && !path.empty()) on_.reveal(path);
  else if (op == "open" && !path.empty()) on_.open(path);
}

} // namespace td
