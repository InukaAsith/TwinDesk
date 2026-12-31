// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "filebox.h"
#include "crypto.h"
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
    : loop_(loop), downloads_(std::move(downloads)), on_(std::move(hooks)), disk_(loop), fx2_(Fx2::off() ? nullptr : std::make_unique<Fx2>(loop)),
      partials_(loop, places::join(data, "partials.json"), Partials::Hooks{clockNow, [](const std::string &d) { return places::room(d); }}),
      tx_(loop, Transfers::Hooks{[this] { on_.change(); }, {}}), outbox_(loop, disk_, places::join(data, "outbox.json"), waits()), queue_(tx_, outbox_, &partials_, buttons()), shared_(loop, disk_, partials_, tx_) {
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

  fast_ = FileSender::fast(*files_);
  FileSender::Hooks s;
  s.send = on_.send, s.slow = on_.ble, s.changed = on_.change;
  s.connected = [this] { return !on_.peer().id.empty(); };
  s.peer = [this] { return who(); };
  s.fast = [this] { return &fast_; };
  s.behind = [this] { return on_.backlog() > 1024 * 1024; };
  s.allowed = [this] { return on_.settings()["dropToMac"].yes(); };
  s.awake = [this] { move(); };
  sending_ = std::make_unique<FileDrop>(loop, disk_, tx_, outbox_, "", s);
}

Outbox::Hooks FileBox::waits() {
  Outbox::Hooks o;
  o.hours = [this] { return on_.settings()["outboxHours"].num(24); };
  o.peer = [this](const std::string &) { return who(); };
  o.send = [this](const std::string &, const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done) { sending_->hand(e, std::move(wanted), std::move(done)); };
  o.changed = [this] { on_.change(); };
  return o;
}
TransferQueue::Hooks FileBox::buttons() {
  TransferQueue::Hooks q;
  q.pause = [this](const std::string &b, const std::string &why) { sending_->pause(b, why); };
  q.cancel = [this](const std::string &b) { sending_->cancelBatch(b); };
  q.reorder = [this] { sending_->reorder(); };
  q.abandon = [this](const std::string &peer, const std::string &root) { if (peer == who().id) sending_->abandon(root); };
  q.connected = [this](const std::string &from) { return receive_->from() == from && receive_->connected(); };
  q.ctl = [this](const std::string &from, const std::string &root, const std::string &op) { if (receive_->from() == from) receive_->ctl(root, op); };
  q.cancelIn = [this](const std::string &from, const std::string &root) { if (receive_->from() == from) receive_->cancelIn(root); };
  q.show = on_.reveal, q.open = on_.open;
  return q;
}
Outbox::Peer FileBox::who() const {
  const Receive::Peer p = on_.peer();
  return {p.id, p.name};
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
  o.set("transfers", queue_.view()), o.set("recent", recent), o.set("received", folder()), o.set("incoming", receive_->view());
  return o;
}

} // namespace td
