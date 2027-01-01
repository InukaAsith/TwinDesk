// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "filebox.h"
#include "crypto.h"
#include <filesystem>
#include <algorithm>
#include <chrono>

namespace td {

namespace {
constexpr int kAwakeMs = 60000; // after the last byte (shared/awake.js)

int64_t clockNow() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }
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
    : loop_(loop), downloads_(std::move(downloads)), on_(std::move(hooks)), disk_(loop), fx2_(Fx2::off() ? nullptr : on_.devices ? std::make_unique<Fx2>(loop, 2000, true) : std::make_unique<Fx2>(loop)),
      partials_(loop, places::join(data, "partials.json"), Partials::Hooks{clockNow, [](const std::string &d) { return places::room(d); }}),
      tx_(loop, Transfers::Hooks{[this] { on_.change(); }, {}}), outbox_(loop, disk_, places::join(data, "outbox.json"), waits()), queue_(tx_, outbox_, &partials_, buttons()), shared_(loop, disk_, partials_, tx_),
      incoming_(places::join(data, "incoming")), drags_(places::join(data, "drag")) {
  if (fx2_) fx2_->listen(key, cert);
  shared_.flickOff = on_.flickOff;
  shared_.clean(incoming_, folder());
  DragIn::clean(disk_, drags_);
  if (!on_.devices) {
    unit("");
    return;
  }
  all_ = std::make_unique<FilesMesh>(loop, disk_, net, fx2_.get());
  all_->active = [this] { on_.active(); };
  all_->onFallback = [this](const std::string &from, const std::string &to, const std::string &why) { on_.log("[files] " + from + " → " + to + ": " + why); };
}

FileBox::Unit *FileBox::known(const std::string &id) {
  for (auto &u : units_) if (u->id == id) return u.get();
  return nullptr;
}
FileBox::Unit &FileBox::unit(const std::string &to) {
  std::string id;
  if (on_.devices) {
    id = to;
    if (const auto l = id.empty() ? on_.devices() : std::vector<std::string>{}; !l.empty()) id = l.front();
  }
  if (Unit *u = known(id)) return *u;
  Unit &u = *units_.emplace_back(std::make_unique<Unit>());
  u.id = id, u.of = on_.device(id);

  Receive::Hooks r;
  r.send = [&u](const Json &m) { u.of.send(m); };
  r.accepts = [this, &u] { return on_.allowed ? on_.allowed(u.id, false) : on_.settings()["acceptFromMac"].yes(); };
  r.folder = [this] { return folder(); };
  if (on_.relayDir) r.relayDir = [this, &u](const std::string &to, const std::string &batch) { return on_.relayDir(u.id, to, batch); };
  r.peer = u.of.peer;
  if (on_.mac()) {
    r.point = on_.point;
    r.dragHold = [&u](const Json &m) { return u.macDrag->hold(m); };
    r.dragPath = [&u](const Json &m) { return u.macDrag->path(m); };
    r.dragArrived = [&u](const Json &m, bool ok) { u.macDrag->arrived(m, ok); };
    r.reveal = on_.revealReceived;
    r.open = [&u](uint64_t n) { return n && u.connection().conn == n; };
  }
  r.connected = [&u] { return u.of.session().has_value() || !u.of.peer().id.empty(); };
  r.changed = [this] { on_.change(); };
  r.recent = [this] {
    on_.change();
    if (on_.arrived) on_.arrived();
  };
  r.batch = [this, &u](const Receive::Ended &e) {
    on_.log("[files] " + std::to_string(e.files) + " of " + std::to_string(e.count) + " came" + (e.ok ? "" : ", not all"));
    if (on_.came) on_.came(u.id, e);
  };
  if (on_.coming) r.batchProgress = [this, &u](const Receive::Progress &x) { on_.coming(u.id, x); };
  r.show = [this](const std::vector<std::string> &l, bool pasted) {
    if (l.empty()) return;
    if (on_.show) on_.show(l);
    else if (pasted && !on_.mac()) on_.helper("selectItems", Json{{"dir", places::dir(l[0])}, {"names", names(l)}}, {});
    else on_.reveal(l[0]);
  };
  r.clipReceived = [this] { return on_.settings()["clipReceived"].yes(); };
  if (on_.toClipboard) r.toClipboard = on_.toClipboard;
  else if (!on_.mac()) r.toClipboard = [this](const std::vector<std::string> &l) { on_.helper("clipFiles", Json{{"paths", paths(l)}}, {}); };
  r.flickOpen = [this] { return on_.settings()["flickOpen"].yes(); };
  if (on_.front) r.front = on_.front;
  else if (!on_.mac()) r.front = [this](std::function<void(Receive::Front)> go) {
    on_.helper("frontFolder", Json(), [go](const Json &m) { go({m["path"].s(), m["path"].s().empty() && m["app"] ? Json{{"hwnd", m["hwnd"]}} : Json()}); });
  };
  if (on_.into) r.into = on_.into;
  else if (!on_.mac()) r.into = [this](const std::vector<std::string> &l, const Json &app) { on_.helper("pasteFiles", Json{{"paths", paths(l)}, {"hwnd", app["hwnd"]}}, {}); };
  if (!on_.mac() && !on_.show) r.flickShow = [this](const std::string &d, const std::vector<std::string> &l) { on_.helper("selectItems", Json{{"dir", d}, {"names", names(l)}}, {}); };
  if (on_.under) r.under = [this](std::function<void(std::string)> go) { on_.under([go](std::string d, bool) { go(std::move(d)); }); };
  if (!on_.mac()) r.claims = [&u](const Json &m) { return u.drag->mine(m); }; // a paste Explorer copies itself
  u.receive = std::make_unique<Receive>(shared_, incoming_, r, on_.system, on_.home);

  DragIn::Hooks d;
  d.send = r.send, d.accepts = r.accepts, d.folder = r.folder, d.log = on_.log, d.under = on_.under, d.helper = on_.drags, d.popup = on_.popup, d.show = on_.show;
  d.driven = [this, &u] { return on_.driven() && (!on_.driver || on_.driver().empty() || on_.driver() == u.id); };
  d.edge = [this] { return on_.settings()["edgeDrag"].yes(); };
  d.changed = [this] { on_.dragged(), on_.change(); };
  d.pasted = [this, &u](const DragIn::Pasted &p) {
    Receive::Ended e;
    e.batch = p.batch, e.kind = "paste", e.ok = p.ok, e.files = p.files, e.count = p.count;
    if (on_.came) on_.came(u.id, e);
  };
  if (on_.mac()) {
    mac::DragIn::Hooks h;
    h.base = drags_, h.home = on_.home;
    h.edge = [this] { return !on_.settings()["edgeDrag"].is(false); };
    h.accepts = r.accepts, h.driven = d.driven, h.send = r.send;
    h.helper = on_.drags, h.begin = on_.dragStart, h.started = on_.dragStarted, h.changed = d.changed;
    h.disk = [this](mac::DragIn::Job job) { disk_.run(std::move(job)); };
    h.replay = [&u](const Json &m) { u.receive->offer(m); };
    h.abort = [&u](const std::string &id) { u.receive->abortDrag(id); };
    h.remember = [&u](const auto &name, const auto &path, double size, const auto &why) {
      u.receive->rememberDrag({name, path, why, "", size, 0, why.empty()});
    };
    u.macDrag = std::make_unique<mac::DragIn>(loop_, std::move(h));
  } else u.drag = std::make_unique<DragIn>(loop_, disk_, drags_, d);

  Files::Hooks f;
  f.session = u.of.session;
  f.chunk = [&u](const std::string &id, int64_t seq, std::string &&d) { u.drag && u.drag->has(id) ? u.drag->chunk(id, seq, std::move(d)) : u.receive->chunk(id, seq, std::move(d)); };
  f.deliver = [this, id](const Json &m) { message(m, id); };
  f.send = u.of.send;
  f.awake = [this] { move(); };
  f.active = on_.active;
  f.fallback = [this](const std::string &from, const std::string &to, const std::string &why) { on_.log("[files] " + from + " → " + to + ": " + why); };
  f.randomHex = randomHex;
  if (!all_) u.own = std::make_unique<Files>(loop_, disk_, net, f, fx2_.get());
  Files &files = all_ ? all_->session(id, f, [&u] { const auto s = u.of.session(); return s && s->host ? s->token : ""; }).files() : *u.own;
  if (u.drag) files.receiver(either([&u](const std::string &id) { return u.drag && u.drag->has(id); }, u.drag->receiver(), u.receive->receiver()));
  else files.receiver(u.receive->receiver());
  files.pressure([&u](const std::string &id, std::function<void()> go) { return u.drag && u.drag->has(id) ? u.drag->pressure(id, std::move(go)) : u.receive->pressure(id, std::move(go)); });

  u.fast = FileSender::fast(files);
  FileSender::Hooks s;
  s.send = u.of.send, s.slow = u.of.ble, s.changed = on_.change;
  s.connected = [&u] { return !u.of.peer().id.empty(); };
  s.peer = [&u] { return u.who(); };
  s.fast = [&u] { return &u.fast; };
  s.behind = [&u] { return u.of.backlog() > 1024 * 1024; };
  if (on_.going) s.batch = [this, &u](const FileSender::Progress &x) { on_.going(u.id, x); };
  s.allowed = [this, &u] { return on_.allowed ? on_.allowed(u.id, true) : on_.settings()["dropToMac"].yes(); };
  s.awake = [this] { move(); };
  if (on_.mac()) {
    s.allowed = [this] { return !on_.settings()["edgeDrag"].is(false); };
    s.policy = on_.policy, s.dragEnded = on_.dragEnded;
    u.sending = std::make_unique<FileSend>(loop_, disk_, tx_, outbox_, id, s, sent_);
  } else u.sending = std::make_unique<FileDrop>(loop_, disk_, tx_, outbox_, id, s);
  return u;
}

Outbox::Hooks FileBox::waits() {
  Outbox::Hooks o;
  o.hours = [this] { return on_.settings()["outboxHours"].num(24); };
  o.peer = [this](const std::string &id) {
    const auto l = on_.devices && id.empty() ? on_.devices() : std::vector<std::string>{id};
    const Receive::Peer p = l.empty() ? Receive::Peer{} : on_.device(l.front()).peer();
    return Outbox::Peer{p.id, p.name};
  };
  o.devices = on_.devices;
  if (on_.away) o.away = [this](const std::string &id) { const auto p = on_.away(id); return Outbox::Peer{p.id, p.name}; };
  o.send = [this](const std::string &id, const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done) { unit(id).sending->hand(e, std::move(wanted), std::move(done)); };
  o.changed = [this] { on_.change(); };
  return o;
}
FileBox::Unit *FileBox::sender(const std::string &batch) {
  for (auto &u : units_) if (u->sending->has(batch)) return u.get();
  return nullptr;
}
TransferQueue::Hooks FileBox::buttons() {
  TransferQueue::Hooks q;
  const auto from = [this](const std::string &id) -> Receive * { // whose files those are
    for (auto &u : units_) if (u->receive->from() == id) return u->receive.get();
    return nullptr;
  };
  q.pause = [this](const std::string &b, const std::string &why) { if (Unit *u = sender(b)) u->sending->pause(b, why); };
  q.cancel = [this](const std::string &b) { if (Unit *u = sender(b)) u->sending->cancelBatch(b); };
  q.reorder = [this] { each([](Unit &u) { u.sending->reorder(); }); };
  q.abandon = [this](const std::string &peer, const std::string &root) { each([&](Unit &u) { if (peer == u.who().id) u.sending->abandon(root); }); };
  q.connected = [from](const std::string &id) { const Receive *r = from(id); return r && r->connected(); };
  q.ctl = [from](const std::string &id, const std::string &root, const std::string &op) { if (Receive *r = from(id)) r->ctl(root, op); };
  q.cancelIn = [from](const std::string &id, const std::string &root) { if (Receive *r = from(id)) r->cancelIn(root); };
  q.show = on_.reveal, q.open = on_.open;
  return q;
}

FileBox::~FileBox() {
  loop_.cancel(awake_);
  each([](Unit &u) { u.sending.reset(), u.own.reset(); });
  all_.reset();
  each([](Unit &u) { u.drag.reset(), u.macDrag.reset(), u.receive.reset(); });
}

void FileBox::move() {
  if (!awake_) on_.busy(true);
  loop_.cancel(awake_);
  awake_ = loop_.after(kAwakeMs, [this] { awake_ = 0, on_.busy(false); });
}

void FileBox::connected(const std::string &id) {
  Unit &u = unit(id);
  if (on_.mac()) macSend(u.id).opened();
  if (all_) return all_->find(u.id)->changed(true), u.sending->connected();
  const auto s = u.of.session();
  if (fx2_) fx2_->need(s && !s->host ? "guest" : "host", true);
  u.own->reset(), u.sending->connected();
}
void FileBox::closed(const std::string &id) {
  Unit *u = known(on_.devices ? id : "");
  if (!u) return;
  if (!all_ && fx2_) fx2_->need("host", false), fx2_->need("guest", false);
  u->planning.clear();
  u->receive->asked.clear();
  u->sending->closed();
  all_ ? all_->find(u->id)->changed(false) : u->own->reset();
  if (u->macDrag) u->macDrag->closed(); else u->drag->closed();
  u->receive->closed();
}

// A resumed session may keep its device id and replace the socket. A weak reference
// distinguishes the original socket even when its address has since been reused.
AskedSends::From FileBox::Unit::connection(const void *source) {
  const auto live = of.socket ? of.socket() : nullptr;
  if (!live || (source && source != live.get())) return {};
  if (socket.lock() != live) socket = live, ++serial;
  return {serial, of.peer().id};
}
void FileBox::grantAsked(const std::string &id) {
  if (!on_.mac()) return receive(id).askedSends();
  clearAsked();
  Unit &u = unit(id);
  u.receive->asked.grant(u.connection());
}
void FileBox::clearAsked() { each([](Unit &u) { u.receive->asked.clear(); }); }
// The crossing has already sent this id with kvm.take. Coming home or
// losing the socket invalidates the plan while Disk is walking the tree.
void FileBox::beginDrag(const std::string &to, const std::string &id, const std::vector<std::string> &paths) {
  auto &u = unit(to);
  u.planning.insert(id);
  u.sending->plan(paths, [this, &u, id](const FileSender::Plan &p) {
    if (!u.planning.erase(id)) return;
    if (!p.items.empty()) macSend(u.id).startDrag(p, id);
    else if (on_.dragEnded) on_.dragEnded(id);
  });
}
void FileBox::stopDrag(const std::string &id, bool forget) {
  each([&](Unit &u) {
    if (u.planning.erase(id) || !u.macDrag) return;
    auto &sender = macSend(u.id);
    if (sender.hasDrag(id)) forget ? sender.forgetDrag(id) : sender.cancelDrag(id, true);
  });
}
void FileBox::sendPolicy() {
  if (on_.mac() && on_.policy) on_.policy();
  if (on_.mac()) each([](Unit &u) { if (!u.of.peer().id.empty()) static_cast<FileSend &>(*u.sending).sendPolicy(); });
}
bool FileBox::peerDragOf(const std::string &id) {
  const auto u = known(on_.devices ? id : "");
  return !u || !on_.mac() || static_cast<FileSend &>(*u->sending).peerDrag();
}
bool FileBox::anyPeerDrag() {
  if (!on_.devices) return peerDragOf("");
  for (const auto &id : on_.devices()) if (peerDragOf(id)) return true;
  return false;
}
bool FileBox::message(const Json &m, const std::string &from, const void *source) {
  const std::string &t = m["t"].s();
  if (on_.mac() && t == "drag.policy") return sending(from).message(m), true;
  if (t.rfind("files.", 0) != 0 && t.rfind("file.", 0) != 0 && t != "drag.start" && t != "drag.cancel" && t != "drag.end") return false;
  Unit &u = unit(from);
  if (t == "files.done" || t == "files.ctl") return u.sending->message(m), true;
  if (t == "drag.start" && u.macDrag) return u.macDrag->start(m), true;
  if (t == "drag.cancel" && u.macDrag) {
    if (m["drag"].is(u.macDrag->id())) u.macDrag->cancel();
    return true;
  }
  if (t == "drag.start") return u.drag->start(m), true;
  if (t == "drag.cancel") return u.drag->cancelled(m), true;
  if (t == "drag.end") return u.sending->message(m), true;
  if (t.rfind("file.", 0) != 0) return false;
  if ((all_ ? all_->find(u.id)->files() : *u.own).incoming(m)) return true;
  if (!on_.mac() && t == "file.offer" && u.drag->mine(m)) return u.drag->offer(m), true;
  if (u.drag && u.drag->has(m["id"].s())) {
    if (t == "file.chunk") return u.drag->chunk(m), true;
    if (t == "file.end") return u.drag->end(m), true;
    if (t == "file.cancel") return u.drag->cancel(m), true;
  }
  if (t == "file.offer") u.receive->offer(m, on_.mac() && source ? u.connection(source) : AskedSends::From{});
  else if (t == "file.chunk") u.receive->chunk(m);
  else if (t == "file.end") u.receive->end(m);
  else if (t == "file.cancel") u.receive->cancel(m), u.sending->message(m);
  else u.sending->message(m);
  return true;
}

std::vector<FileBox::Unit *> FileBox::pointer() {
  if (Unit *u = on_.driver ? known(on_.driver()) : nullptr) return {u};
  std::vector<Unit *> l;
  each([&](Unit &u) { l.push_back(&u); });
  return l;
}
Json FileBox::moving() const {
  Json l = Json::List{};
  for (const auto &t : tx_.live()) l.push(t.key);
  return Json{{"live", l}, {"last", tx_.finished.empty() ? "" : tx_.finished.front().id}};
}
Json FileBox::progress(const std::string &batch) {
  for (auto &u : units_) if (Json p = u->receive->progress(batch); p.kind() != Json::Null) return p;
  return {};
}
bool FileBox::busy() {
  return std::any_of(units_.begin(), units_.end(), [](const auto &u) { return u->receive->busy(); });
}
void FileBox::release() {
  for (Unit *u : pointer()) {
    u->receive->release();
    if (u->drag) u->drag->release();
  }
}
bool FileBox::arming() const {
  return std::any_of(units_.begin(), units_.end(), [](const auto &u) { return u->macDrag && u->macDrag->arming(); });
}
std::string FileBox::dragged() {
  for (auto &u : units_) if (const std::string id = u->macDrag ? u->macDrag->id() : u->drag ? u->drag->id() : ""; !id.empty()) return id;
  return "";
}

std::vector<std::pair<Receive *, int>> FileBox::recent() {
  std::vector<std::pair<Receive *, int>> l;
  each([&](Unit &u) { for (int k = 0; k < int(u.receive->recent().size()); k++) l.push_back({u.receive.get(), k}); });
  std::stable_sort(l.begin(), l.end(), [](const auto &a, const auto &b) { return a.first->recent()[size_t(a.second)].at > b.first->recent()[size_t(b.second)].at; });
  return l;
}
void FileBox::reveal(int n) {
  if (!all_) return unit("").receive->reveal(n);
  if (const auto l = recent(); n >= 0 && n < int(l.size())) l[size_t(n)].first->reveal(l[size_t(n)].second);
}
std::vector<std::string> FileBox::out(const Json &at) { // received.js dragOut()
  for (const auto &[r, k] : recent()) {
    const Receive::Recent x = r->recent()[size_t(k)];
    if (at.kind() != Json::Number || double(x.at) != at.num() || !x.ok || x.path.empty()) continue;
    std::vector<std::string> l;
    for (const std::string &p : x.all.empty() ? std::vector<std::string>{x.path} : x.all) if (std::error_code e; l.size() < 1000 && std::filesystem::exists(std::filesystem::u8path(p), e)) l.push_back(p);
    return l;
  }
  return {};
}
std::vector<std::string> FileBox::arrived() {
  std::vector<std::string> l;
  const auto all = recent();
  for (size_t k = 0; k < all.size() && k < 40; k++) if (const Receive::Recent &r = all[k].first->recent()[size_t(all[k].second)]; r.ok && !r.path.empty()) l.push_back(r.path);
  return l;
}
std::vector<std::pair<std::string, int64_t>> FileBox::recentOf(const std::string &device) {
  std::vector<std::pair<std::string, int64_t>> l;
  each([&](Unit &u) { for (const auto &r : u.receive->recentOf(device)) l.emplace_back(r.path, r.at); });
  return l;
}
void FileBox::clearRecent() {
  each([this](Unit &u) {
    u.receive->clearRecent();
    if (!on_.mac()) static_cast<FileDrop &>(*u.sending).clear();
  });
  sent_->clear();
  on_.change();
}

std::string FileBox::folder() {
  const auto &dir = on_.settings()["receivedFolder"].s();
  if (on_.mac()) return dir.empty() ? downloads_ : dir;
  return received_.folder(dir, downloads_, clockNow());
}

// Several: what the selected device's sends, else any that does; the newest result of all of them.
Json FileBox::view() {
  if (on_.mac()) {
    std::vector<FileSend *> senders;
    std::vector<Receive *> receivers;
    const std::string id = on_.selected ? on_.selected() : "";
    FileSend *picked = nullptr;
    each([&](Unit &u) {
      senders.push_back(static_cast<FileSend *>(u.sending.get()));
      receivers.push_back(u.receive.get());
      if (u.id == id) picked = senders.back();
    });
    Json o = FileSenders::macView(outbox_, senders, picked);
    const Json in = Receivers::macView(receivers, downloads_);
    for (const auto &[k, v] : in.map()) o.set(k, v);
    o.set("transfers", queue_.view());
    return o;
  }
  Json::List recent;
  if (all_) for (const auto &[r, k] : this->recent()) recent.push_back(Receive::shown(r->recent()[size_t(k)]));
  else for (const auto &r : unit("").receive->recent()) recent.push_back(Receive::shown(r));
  std::vector<Unit *> l;
  each([&](Unit &u) { l.push_back(&u); });
  if (all_) if (const auto ids = on_.devices(); !ids.empty()) std::stable_partition(l.begin(), l.end(), [&](const Unit *u) { return u->id == ids.front(); });
  const auto at = [](const Json &x) { return x["at"].num(); };
  Json o{{"current", Json()}, {"batch", Json()}, {"queued", 0}, {"outbox", outbox_.view()}, {"outboxPeer", outbox_.last().name}, {"sent", Json::List{}}, {"last", Json()}}, in{{"receiving", 0}, {"last", Json()}}, drag{{"state", ""}, {"last", Json()}};
  bool busy = false, first = true;
  std::vector<Json> sent;
  for (Unit *u : l) {
    const Json s = u->sending->view(), r = u->receive->view(), d = u->drag->view();
    if (!busy && (s["current"] || s["batch"])) busy = true, o.set("current", s["current"]), o.set("batch", s["batch"]);
    o.set("queued", o["queued"].num() + s["queued"].num()), in.set("receiving", in["receiving"].num() + r["receiving"].num());
    for (const Json &x : s["sent"].list()) sent.push_back(x);
    if (first || at(s["last"]) > at(o["last"])) o.set("last", s["last"]);
    if (first || at(r["last"]) > at(in["last"])) in.set("last", r["last"]);
    if (drag["state"].s().empty() && (first || !d["state"].s().empty() || at(d["last"]) > at(drag["last"]))) drag = d;
    first = false;
  }
  if (l.size() > 1) std::stable_sort(sent.begin(), sent.end(), [&](const Json &a, const Json &b) { return at(a) > at(b); });
  o.set("sent", Json::List(sent.begin(), sent.end()));
  o.set("transfers", queue_.view()), o.set("recent", recent), o.set("received", folder()), o.set("incoming", in), o.set("drag", drag);
  return o;
}

} // namespace td
