// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// Several devices at once: one session for each, whichever side dialled, who is linked to whom, and the one that's
// selected (the pages show it). {linux,windows}/mesh/{hub,session,autojoin}.js, shared/{intro,link-memory}.js and the
// registry of shared/mesh.js; its Pool is cliprules.h. engine/test/hub.js holds it against them.
#pragma once
#include "cliprules.h"
#include "links.h"
#include "meshserver.h"
#include "role.h"

namespace td {

class MeshHub {
public:
  class Session { // with one device
  public:
    Session(MeshHub &hub, std::string id) : id(std::move(id)), hub_(hub) {}
    const std::string id;
    bool guest() const { return link_ && link_->authed(); } // we dialled it; both for a moment: then this one is used
    bool hosting() const { return !guest() && ctx_ && ctx_->authed; }
    bool connected() const { return guest() || (ctx_ && ctx_->authed); }
    bool ble() const { return guest() ? link_->ble() : ctx_ && ctx_->ble; }
    bool mesh() const { return mesh_; } // it speaks the mesh
    std::string os() const, name() const, address() const;
    int rtt() const; // -1: not known yet
    int64_t lastRx() const { return hosting() ? ctx_->lastRx : link_ && link_->socket() ? link_->socket()->lastRx : 0; }
    size_t buffered() const;
    bool send(const Json &m);
    const LinkPtr &link() const { return link_; }
    const MeshSessionPtr &ctx() const { return ctx_; }
    const void *socket() const; // the one it's on now, as `message` names it; null: none
    const Json &welcome() const { return welcome_; } // the host's, while we are its guest

  private:
    friend class MeshHub;
    MeshHub &hub_;
    LinkPtr link_;
    MeshSessionPtr ctx_;
    std::string name_;
    RoleSwap in_, out_;
    Json welcome_;
    bool up_ = false, mesh_ = false, wasBle_ = false, replaced_ = false;
  };
  using SessionPtr = std::shared_ptr<Session>;

  struct Options {
    std::string id, name, os = "linux"; // or "win", "mac"
    std::function<std::vector<std::string>()> addresses; // this computer's, those of its own network first
    std::function<bool()> autoJoin; // settings.mesh.autoJoin
    std::function<std::string(int)> randomHex;
    int settle = 150; // changes of the links before pairs are introduced
  };
  struct Hooks {
    std::function<void()> change; // anything the pages show
    std::function<void(const std::string &id)> selected; // "": none
    std::function<void(Session &, bool again)> up; // again: on a new connection in the old one's place
    std::function<void(Session &, bool replaced)> down;
    std::function<void(Session &)> transport; // to Bluetooth, or back
    std::function<void(Session &, const Json &m, const void *socket)> message;
    std::function<void(const std::string &)> log;
  };

  MeshHub(Loop &loop, Quiet &quiet, MeshStore store, Links::Options links, Options o, Hooks on);
  ~MeshHub();
  MeshHub(const MeshHub &) = delete;
  MeshHub &operator=(const MeshHub &) = delete;

  void attach(MeshServer &server, MeshPairing &pairing, const std::string &fp); // the host's side: once, its hooks below
  void client(const MeshSessionPtr &c);
  void closed(const MeshSessionPtr &c);
  void parted(const MeshSessionPtr &c);
  void transport(const MeshSessionPtr &c);
  void message(const Json &m, const MeshSessionPtr &c, const MeshSockPtr &s);
  void hostState(bool on, const std::string &error) { on_ = on, error_ = error, changed(); }

  void joinAgain() { schedule(); } // Join every device automatically was switched
  Links &links() { return *links_; }
  void start() { links_->start(); }
  std::vector<SessionPtr> sessions() const { return sessions_; } // every device seen, in the order they came
  SessionPtr find(const std::string &id) const;
  SessionPtr connected(const std::string &id) const;
  std::vector<std::string> connectedIds() const;
  bool send(const std::string &id, const Json &m);

  const std::string &selectedId() const { return selected_; }
  SessionPtr selected() const { return selected_.empty() ? nullptr : find(selected_); }
  bool select(const std::string &id); // false: it isn't connected
  void setBusy(const std::string &id, std::optional<bool> on); // driving or driven: pinged all the time

  void respond(bool allow) { if (pairing_) pairing_->respond(allow); }
  void cancelPair(); // our own asking, or another device's
  void forget(const std::string &id); // both ways
  void disconnect(); // the selected one
  void connect(bool takeover);

  Json peers(bool indirect = false) const; // every paired device, and with indirect those only linked to one of ours
  Json snapshot() const; // for the pages
  std::vector<clip::PoolPeer> pool() const; // the registry's, for the parts with a Pool

  // Who is linked to whom.
  Json direct(const std::string &id) const; // [ids]; null: not known
  bool linked(const std::string &a, const std::string &b) const;

private:
  struct Entry { // a connected device in the registry
    std::string id, name, os;
    bool mesh = false;
  };
  struct Member { std::string id, name, os; };
  struct Asked { std::string host, guest; int64_t at = 0; };
  SessionPtr ensure(const std::string &id);
  void linkAdded(const LinkPtr &l);
  void setCtx(const SessionPtr &s, const MeshSessionPtr &c);
  void sync(const SessionPtr &s);
  void look(const SessionPtr &s);
  void turn(const SessionPtr &s, bool up, bool replaced);
  void deliver(const SessionPtr &s, const Json &m, const void *sock);
  void roster(const std::string &from, const Json &m);
  void rosterAll();
  void choose(const std::string &id);
  void changed() { if (hooks_.change) hooks_.change(); }
  void say(const std::string &s) const { if (hooks_.log) hooks_.log(s); }
  Json known() const;
  Json nothing() const;
  bool registered(const std::string &id) const;

  // Everyone linked to everyone: two of ours that aren't are introduced to each other.
  void schedule();
  void introduce();
  SessionPtr trusted(const std::string &id) const;
  void asked(const Json &m, const std::string &from);
  void replied(const Json &m, const std::string &from);
  void granted(const Json &m, const std::string &from);

  Loop &loop_;
  const Options o_;
  const Hooks hooks_;
  std::unique_ptr<Links> links_;
  MeshServer *server_ = nullptr;
  MeshPairing *pairing_ = nullptr;
  std::string fp_, error_, selected_;
  bool on_ = false;
  std::vector<SessionPtr> sessions_;
  std::vector<Entry> entries_;
  std::vector<std::pair<std::string, std::vector<std::string>>> roster_; // each device's own links
  std::vector<std::pair<std::string, std::vector<Member>>> members_; // … with their names, as it told them
  std::map<std::string, int64_t> introduced_, grants_;
  std::set<std::string> forgotten_; // the Mac: not shown through others until they're back
  std::map<std::string, Asked> pending_;
  int timer_ = 0, again_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
