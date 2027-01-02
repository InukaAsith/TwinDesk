// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// {linux,windows}/clip.js and mac/clipboard.js, with ClipImages of shared/clipimage.js: the clipboard with one device.
// What a system does its own way is asked by `sys`, as the three files differ.
#pragma once
#include "clip.h"

namespace td {

class ClipOne : private ClipBase {
public:
  using ClipBase::Sys, ClipBase::Copy, ClipBase::Linux, ClipBase::Windows, ClipBase::Mac;
  struct Hooks {
    std::function<const Json &()> settings; // settings.clipboard
    std::function<const Json &()> files; // settings.files: the Mac says there how files are copied
    std::function<bool()> connected;
    std::function<bool(const Json &)> send;
    std::function<int64_t()> backlog;
    std::function<bool()> ble;
    std::function<std::string()> name; // the other device's; a Mac has it only while it's connected
    std::function<bool(const std::string &text)> quiet; // a code copied by itself: stays here
    std::function<void(std::function<void(std::string)>)> front; // Windows: the .exe in front
    // The Mac's, for what waits while the device is away. session: a connection of a device, never used again.
    std::function<std::string(uint64_t session)> pair; // which pairing it has; "": none, or it was let go
    std::function<bool(uint64_t session, const void *socket)> live; // it's the one connected, through that socket
    std::function<void()> change;
    std::function<void(const Json &what)> popup; // {key, vars}
    std::function<void(const std::string &line)> log;
    // Keep history (history.h); both may be missing. After each copy the newest of Recent is said again, whether it's new or not.
    std::function<void(const clip::Item &)> remembered;
    std::function<void()> cleared;
    std::function<void(const clip::Item &)> removed; // one of Recent, by the person
  };

  ClipOne(Clock &c, Board &b, Sys sys, Hooks h);
  ~ClipOne();

  // From the link.
  void message(const Json &m, uint64_t session = 0, const void *socket = nullptr); // clip, clip.*
  void welcome(uint64_t session = 0);
  void closed();
  void checkPair(); // the Mac's: a pairing changed or went

  void apply(); // the settings changed; on a Mac at the start too
  void copied(const Copy &c); // the system says something was copied
  void watching(bool on) { watched_ = on; } // Windows: it will say so each time
  void sendIfChanged(const std::string &why) { send(why, [](bool) {}); }
  void request(); // asks the other device for its text
  void copyHistory(size_t n);
  void clearHistory();
  void removeHistory(size_t n, double at);
  void pinHistory(size_t n, bool on);
  std::vector<clip::Item> recent() const { return recent_.all(); }
  void recent(std::function<std::vector<clip::Item>(std::vector<clip::Item>)> change); // with the kept ones back
  Json view() const;

private:
  using Done = std::function<void(bool)>; // true: that text needs no other look
  const Json &cfg() const { return h_.settings(); }
  bool connected() const { return h_.connected(); }
  std::string name() const;
  void changed() { if (h_.change) h_.change(); }
  void skip(const std::string &why);
  void remember(clip::Item i, std::optional<double> at = {});
  void remember(const char *dir, const std::string &text, std::optional<double> at = {});
  bool quiet(const std::string &t) const { return h_.quiet && h_.quiet(t); }
  void sendPolicy();

  void startPoll();
  void stopPoll();
  void look();
  void send(const std::string &why, Done done);
  void linuxSend(Done done);
  void windowsSend(Done done);
  bool sendText(const std::string &t, bool concealed); // by its size; true: it went, or won't
  void skippedApp(std::function<void(bool)> fn);
  void got(const Json &m);

  void macWatch(bool force = false);
  void macSend(const std::string &why);
  void macRead(const std::string &why, uint64_t sequence);
  void macPicture(const std::string &why);
  void macConcealed(const std::string &why, std::function<void(bool)> fn);
  bool macDefer(const std::string &why);
  bool macValid(const std::string &why, uint64_t sequence);
  void macGot(const std::string &t);
  void macEnd();

  bool pictures() const { return cfg()["enabled"] && cfg()["images"]; }
  bool takesPictures() const { return pictures() && cfg()["receive"]; }
  bool canSendPicture() const { return pictures() && cfg()["send"] && peerPictures_ && connected() && !(h_.ble && h_.ble()); }
  void dropPictures() { out_.cancel(), in_.drop(); }
  void offer(bool concealed, std::function<void(std::string)> done); // "", "sent", or why not
  void offered(const std::string &r);
  void gotPicture(std::optional<clip::Received> r);
  void putPicture(const Board::Look &p, std::function<void(bool)> done); // and knows it again

  bool queues() const;
  void queueNow();
  void awayLook();
  void flush(uint64_t session, const void *socket);
  void gotQueue(const Json &m, uint64_t session, const void *socket);

  const Hooks h_;
  clip::Recent recent_;
  clip::Queue queue_;
  clip::PictureOut out_;
  clip::PictureIn in_;
  bool refuses_ = false, peerPictures_ = false; // the other side's clip.policy
  std::string skip_; // why the last one stayed
  Text sent_, received_; // the last text each way
  std::string pictureSent_, pictureReceived_; // their looks

  struct Poll {
    int timer = 0;
    bool reading = true;
  };
  std::shared_ptr<Poll> poll_; // a read of an older one no longer counts
  std::string formats_;
  bool watched_ = false, copied_ = false;
  int ticks_ = 0, away_ = 0;
  Text awaySeen_;
  uint64_t generation_ = 0, reads_ = 0;
  int64_t sentAt_ = 0, receivedAt_ = 0;

  bool concealed_ = false, remote_ = false;
  std::optional<bool> macWatching_;
  uint64_t receives_ = 0, applied_ = 0, epoch_ = 0;
  int reading_ = 0, receiving_ = 0;
  std::string pending_; // held back while a clip comes in: its why
  struct Owner { // whom what waits is for
    uint64_t session;
    std::string pair;
  };
  std::optional<Owner> owner_;
};

} // namespace td
