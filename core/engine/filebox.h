// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Files sent and taken, with everything they need: fast files both ways of going (files.h, fx2.h), who takes them (receive.h),
// what's half here (partials.h), who sends them (drop.h), what waits to go and the Files page's list (outbox.h). With several
// devices each has a sender and a receiver of its own, on its own session (shared/files-mesh.js, filedrop-mesh.js); with one, "" is it.
#pragma once
#include "dragin.h"
#include "appmacdrag.h"
#include "drop.h"
#include "filesmesh.h"
#include "receive.h"

namespace td {

class FileBox {
public:
  struct Device { // "" in peer: it isn't connected
    std::function<std::optional<FilesSession>()> session;
    std::function<bool(const Json &)> send;
    std::function<Receive::Peer()> peer;
    std::function<std::shared_ptr<const void>()> socket; // authenticated and open
    std::function<bool()> ble;
    std::function<int64_t()> backlog; // bytes waiting on the session's socket
  };
  struct Hooks {
    std::function<Device(const std::string &id)> device; // asked for once: it holds for every session of it
    std::function<std::vector<std::string>()> devices; // several: the connected ones, the selected one first; missing: one at a time
    std::function<const Json &()> settings; // settings.files
    std::function<void()> change;
    std::function<void()> arrived; // one more in Recent; may be missing
    std::function<void(bool)> busy; // bytes move: the computer stays awake, and the session is asked after more often
    std::function<void()> active; // … the fast way: a link made for them stays up
    std::function<void(const std::string &)> reveal, open; // in the file manager; as a double click does
    std::function<void(const char *cmd, Json args, std::function<void(const Json &)>)> helper; // null: it couldn't
    std::function<void(const std::string &id, const Receive::Ended &)> came; // a batch is over
    std::function<std::string(const std::string &id, const std::string &to, const std::string &batch)> relayDir; // a phone's for another device: its folder, "" takes it here
    std::function<void(const std::string &id, const Receive::Progress &)> coming; // … moves
    std::function<void(const std::string &id, const FileSender::Progress &)> going; // … and when it's over
    Receive::Os system = Receive::kOs;
    bool mac() const { return system == Receive::Os::Mac; }
    std::string home;
    std::function<bool()> revealReceived;
    std::function<std::string()> selected;
    std::function<void(const Json &, std::function<void(std::string)>)> point;
    std::function<void()> policy;
    std::function<void(const std::string &)> dragEnded;
    bool flickOff = false; // General › Modules › Flick is off, for this run
    std::function<void(const std::string &)> log;
    // Files dragged over the screen's edge, and Linux's file manager. On Windows the helper does what's left out.
    std::function<bool()> driven; // another computer drives this one
    std::function<bool(const std::string &id, bool out)> allowed; // several: that pair's Files; missing: the settings'
    std::function<std::string()> driver; // several: which
    std::function<Receive::Peer(const std::string &id)> away; // several: a paired one that isn't connected
    std::function<void(const char *cmd, const Json &)> drags; // Windows: the crossing's helper, whose strips and buttons a drag has to do with
    std::function<void(const Json &, std::function<void(bool)>)> dragStart;
    std::function<void()> dragStarted;
    std::function<void()> dragged; // DragIn::id is another
    std::function<void(const std::string &name)> popup; // a drag is here, to be dropped
    std::function<void(std::function<void(std::string folder, bool desktop)>)> under; // the folder under the pointer
    std::function<void(std::function<void(Receive::Front)>)> front;
    std::function<void(const std::vector<std::string> &)> show, toClipboard;
    std::function<void(const std::vector<std::string> &, const Json &app)> into; // if it's still in front
  };
  // data: our folder. downloads: the system's.
  FileBox(Loop &loop, const std::string &data, std::string downloads, const std::string &key, const std::string &cert, Hooks hooks);
  ~FileBox();
  FileBox(const FileBox &) = delete;
  FileBox &operator=(const FileBox &) = delete;

  // For the server.
  Net net;
  bool request(const HttpServer::AskedPtr &a) { return all_ ? all_->request(a) : unit("").own->request(a); }
  int fx2Port() const { return fx2_ ? fx2_->port() : 0; }
  bool fx2Wait(int ms, std::function<void()> done) { return fx2_ && fx2_->whenReady(ms, [done](bool) { done(); }); }

  bool warm() { return fx2_ && (fx2_->warm(), fx2_->client()); } // started for a hello: is it here?
  // `id`: which device, "" for the one, or with several the selected one.
  void connected(const std::string &id = {});
  void closed(const std::string &id = {});
  bool message(const Json &m, const std::string &id = {}, const void *source = nullptr); // true: it was about files
  void grantAsked(const std::string &id);
  void clearAsked();
  void sendPolicy();
  void beginDrag(const std::string &to, const std::string &id, const std::vector<std::string> &paths);
  void stopDrag(const std::string &id, bool forget);
  bool peerDragOf(const std::string &id);
  bool anyPeerDrag();

  std::string folder(); // where they go now
  void redirect(const std::string &dir, int64_t until) { received_.redirect(dir, until); } // there for a while: Explorer's Import from phone
  Json view(); // over the state's files
  Json engines() { // Advanced › Engines in use: how the next file goes, and the ranges' engine
    return Json{{"files", unit("").own ? unit("").own->describe() : all_->way([this] { return unit("").id; }).describe()}, {"engine", fx2_ ? fx2_->state() : "off"}};
  }
  void act(const std::string &op, const Json &id) { queue_.act(op, id.s()); } // a button of the list
  void reveal(int recent);
  std::vector<std::string> out(const Json &at); // the files of the one in Recent that came then: dragged out of the window
  void clearRecent();
  std::vector<std::pair<std::string, int64_t>> recentOf(const std::string &device); // what came well from it, and when
  std::vector<std::string> arrived(); // Files › Recent, newest first: the first 40 that came well
  FileDrop &drop(const std::string &id) { return dynamic_cast<FileDrop &>(sending(id)); }
  FileSend &macSend(const std::string &id) { return dynamic_cast<FileSend &>(sending(id)); }
  FileSender &sending(const std::string &id = {}) { return *unit(id).sending; }
  Receive &receive(const std::string &id = {}) { return *unit(id).receive; }
  void pause(const std::string &batch) { each([&](Unit &u) { u.sending->pause(batch); }); }
  void cancel() { each([](Unit &u) { u.sending->cancel(); }); }
  bool startPaste(const Json &offer, const std::string &id = {}) { return !on_.mac() && unit(id).drag->startPaste(offer["batch"].s(), offer, offer["dir"].s()); } // Explorer copies it
  // Files we asked for, into a folder of their own and without a word (a backup's): whichever device sends them.
  void expect(const std::string &batch, const Receive::Expect &e) { each([&](Unit &u) { u.receive->expect(batch, e); }); }
  Json progress(const std::string &batch);
  Json moving() const; // {live: the keys of what moves, last: the newest that ended}
  void stopBatch(const std::string &batch) { each([&](Unit &u) { u.receive->stopBatch(batch); }); }
  bool busy(); // files of the person's own are coming
  Disk &disk() { return disk_; }
  Outbox &outbox() { return outbox_; }

  // What the crossing's helper and the pointer say.
  void helperSaid(const std::string &name, const Json &m) { each([&](Unit &u) { u.macDrag ? u.macDrag->event(name, m) : u.drag->helperSaid(name, m); }); }
  void helperGone() { each([](Unit &u) { u.macDrag ? u.macDrag->gone() : u.drag->helperGone(); }); }
  void expectHome(const std::string &id = {}) { auto &u = unit(id); u.macDrag ? u.macDrag->expectHome() : u.drag->expectHome(); }
  void home() { each([](Unit &u) { if (u.macDrag) u.macDrag->cancel(), u.receive->cancelDrag(); else u.drag->home(); }); }
  void release(); // the button came up here
  void armDrag() { for (auto *u : pointer()) u->receive->armDrag(); }
  void placed() { for (auto *u : pointer()) if (u->macDrag) u->macDrag->driven(); }
  bool arming() const;
  std::string dragged(); // DragIn::id of the one that's here

private:
  struct Unit {
    std::set<std::string> planning;
    std::string id;
    Device of;
    std::unique_ptr<Receive> receive;
    std::unique_ptr<DragIn> drag;
    std::unique_ptr<mac::DragIn> macDrag;
    std::unique_ptr<Files> own; // several: FilesMesh has them
    FileSender::Fast fast;
    std::unique_ptr<FileSender> sending;
    std::weak_ptr<const void> socket;
    uint64_t serial = 0;
    AskedSends::From connection(const void *source = nullptr);
    Outbox::Peer who() const { const Receive::Peer p = of.peer(); return {p.id, p.name}; }
  };
  Unit &unit(const std::string &id);
  Unit *known(const std::string &id); // null: none was made for it
  Unit *sender(const std::string &batch);
  template <class F> void each(F fn) { for (auto &u : units_) fn(*u); }
  std::vector<Unit *> pointer(); // whose drag it can be: the device's that drives us, else any
  std::vector<std::pair<Receive *, int>> recent(); // of all of them, newest first
  void move();
  Outbox::Hooks waits();
  TransferQueue::Hooks buttons();

  Loop &loop_;
  const std::string downloads_;
  const Hooks on_;
  places::Received received_;
  Disk disk_;
  std::unique_ptr<Fx2> fx2_;
  Partials partials_;
  Transfers tx_;
  Outbox outbox_;
  TransferQueue queue_;
  Receive::Shared shared_;
  const std::string incoming_, drags_;
  std::unique_ptr<FilesMesh> all_; // several
  FileSend::Recent sent_ = std::make_shared<std::deque<Json>>();
  std::vector<std::unique_ptr<Unit>> units_; // in the order they came; kept, for when it's back
  int awake_ = 0;
};

} // namespace td
