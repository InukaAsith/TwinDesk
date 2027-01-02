// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// {linux,windows}/mesh/clip.js and mac/mesh/clipboard.js, with shared/clipimage.js, clipqueue.js and clipput.js:
// one clipboard for every connected device. Text goes through the pool, pictures straight to each device that takes them.
// What a system does its own way is asked by `sys`, as the three files differ.
#pragma once
#include "cliprules.h"
#include <deque>
#include <tuple>

namespace td {

// The computer's own clipboard. Every answer comes on the engine's thread, at once or later; another program may be
// the one that has to give it.
struct Board {
  struct Picture {
    std::string png; // made smaller if it was over clip::kMaxPicture; empty: couldn't be
    double w = 0, h = 0;
    std::string look; // the same picture read back, written anew by another program, has the same
    std::string thumb; // a data: URL, 40 high
  };
  using Look = std::shared_ptr<const Picture>;
  struct Info {
    bool concealed = false, remote = false; // remote: a Mac's Universal Clipboard
  };
  virtual ~Board() = default;
  virtual void text(std::function<void(std::optional<std::string>)> fn) = 0; // nothing: couldn't be read. Empty: no text on it
  virtual void formats(std::function<void(std::vector<std::string>)> fn) = 0;
  virtual void info(std::function<void(Info)> fn) = 0;
  virtual void picture(std::function<void(Look)> fn) = 0; // null: none
  virtual void putText(const std::string &s, std::function<void(bool)> fn) = 0;
  virtual void putPicture(Look p, std::function<void(bool)> fn) = 0;
  virtual void putFiles(const std::string &, std::function<void(bool)> fn) { fn(false); } // files, as a text/uri-list: Linux's
  using Bytes = std::shared_ptr<const std::string>; // megabytes: handed on, not copied
  virtual void decode(Bytes png, std::function<void(Look)> fn) = 0; // null: not a picture. Its size was checked before
  // The Mac's: tells of copies while on (Clip::copied); a text from another Apple device takes seconds and may not come.
  virtual void watch(bool) {}
  virtual void files(std::function<void(bool)> fn) { fn(false); } // files were copied: their names on it aren't the copy
  virtual void remoteText(std::function<void(std::optional<std::string>)> fn) { fn({}); }
};

// What the clipboard with several devices and the one with a single device (clipone.h) both do.
class ClipBase {
public:
  enum Sys { Linux, Windows, Mac };
  struct Copy { // the Mac's word on a copy
    bool concealed = false, remote = false, initial = false;
  };

protected:
  using Text = std::optional<std::string>;
  ClipBase(Clock &c, Board &b, Sys sys, std::function<void(const std::string &)> log) : clock_(c), board_(b), sys_(sys), log_(std::move(log)) {}
  ~ClipBase() = default;
  ClipBase(const ClipBase &) = delete;
  ClipBase &operator=(const ClipBase &) = delete;

  template <class F> auto safe(F f) { // nothing of ours runs once we're gone
    return [this, w = std::weak_ptr<int>(alive_), f = std::move(f)](auto &&...a) mutable {
      if (!w.lock()) return;
      if (busy_) later_.push_back([f, l = std::make_tuple(std::decay_t<decltype(a)>(a)...)]() mutable { std::apply(f, l); });
      else f(std::forward<decltype(a)>(a)...);
    };
  }
  // A picture is opened on another thread. Until it is, nothing of the clipboard goes on, as in the JavaScript, whose one
  // thread opens it: what comes meanwhile waits its turn. The rest of the engine doesn't wait.
  void open(Board::Bytes png, std::function<void(const Board::Look &)> fn);
  void log(const std::string &s) const { if (log_) log_("[clip] " + s); }
  void put(const std::string &text, std::function<void(std::string)> landed); // Linux: says what's on it afterwards

  Clock &clock_;
  Board &board_;
  const Sys sys_;
  std::shared_ptr<int> alive_ = std::make_shared<int>(0);
  Text seen_; // by the instant mode's look
  uint64_t putting_ = 0;
  bool busy_ = false; // open()
  std::deque<std::function<void()>> later_;

private:
  void putCheck(uint64_t turn, const std::string &text, const Text &before, size_t n, std::function<void(std::string)> landed);
  std::function<void(const std::string &)> log_;
  uint64_t puts_ = 0;
  bool putWarned_ = false;
};

class Clip : private ClipBase {
public:
  using ClipBase::Sys, ClipBase::Copy, ClipBase::Linux, ClipBase::Windows, ClipBase::Mac;
  struct Peer {
    std::string id, name;
    bool mesh = true;
  };
  struct Hooks {
    std::function<const Json &()> settings; // settings.clipboard
    std::function<std::vector<Peer>()> peers; // the connected ones
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::string()> selected;
    std::function<bool(const std::string &id, bool out)> consent; // our pair with it; none: the settings' for all
    std::function<int64_t(const std::string &id)> backlog;
    std::function<bool(const std::string &id)> ble;
    std::function<const void *(const std::string &id)> socket; // the one it's connected through now
    std::function<std::string(const std::string &id)> pair; // which pairing it has now; "": none
    std::function<bool(const std::string &id, const std::string &pair)> paired; // still
    std::function<bool(const std::string &text)> quiet; // a code copied by itself: stays here
    std::function<void(std::function<void(std::string)>)> front; // Windows: the .exe in front
    std::function<void()> change;
    std::function<void(const Json &what)> popup; // {key, vars}
    std::function<void(const std::string &)> log;
    // Keep history (history.h); both may be missing. After each copy the newest of Recent is said again, whether it's new or not.
    std::function<void(const clip::Item &)> remembered;
    std::function<void()> cleared;
    std::function<void(const clip::Item &)> removed; // one of Recent, by the person
  };
  Clip(Clock &c, Board &b, Sys sys, std::string self, Hooks h);
  ~Clip();

  // From the links.
  void message(const std::string &from, const Json &m, const void *socket = nullptr); // clip, clip.*
  void welcome(const std::string &id);
  void closed(const std::string &id); // it's no longer among the peers
  void forgotten(const std::string &id); // the Mac's: its queued copies go

  void apply(); // the settings changed
  void copied(const Copy &c); // the system says something was copied
  void watching(bool on) { watched_ = on; } // it will say so each time (not the Mac)
  void sendIfChanged(const std::string &why);
  void request(); // asks the selected device for its text
  void copyHistory(size_t n);
  void clearHistory();
  void removeHistory(size_t n, double at);
  void pinHistory(size_t n, bool on);
  std::vector<clip::Item> recent() const { return recent_.all(); }
  void recent(std::function<std::vector<clip::Item>(std::vector<clip::Item>)> change); // with the kept ones back
  Json view() const;

private:
  struct Device { // what's known of each
    bool refuses = false, pictures = false;
    std::unique_ptr<clip::PictureOut> out;
    clip::PictureIn in;
    explicit Device(Clock &c) : in(c) {}
  };
  struct Away { // copies for the devices that aren't here
    std::map<std::string, std::string> known; // device, its pairing
    std::map<std::string, clip::Queue> queues;
    std::optional<std::string> seen;
    uint64_t epoch = 0, paste = 0;
    int timer = 0;
  };
  const Json &cfg() const { return h_.settings(); }
  std::vector<std::string> ids() const;
  bool here(const std::string &id) const;
  std::string nameOf(const std::string &id) const; // "": not known
  std::string name(const std::string &id) const;
  Device &device(const std::string &id);
  const void *socket(const std::string &id) const { return h_.socket ? h_.socket(id) : nullptr; }
  bool sendsTo(const std::string &id) const;
  bool takes(const std::string &id) const;
  bool anySend() const;
  bool accepts(const std::string &id) const;
  bool anyAccepts() const;
  void sendPolicy(const std::string &id);
  void changed() { if (h_.change) h_.change(); }
  void skip(const std::string &why);
  void remember(clip::Item i, std::optional<double> at = {});
  void read(std::function<void(std::string)> fn); // not called if it can't be read
  void skipped(std::function<void(bool)> fn);

  void instant(); // the instant mode's look, on or off
  void look();
  void stopLook();
  void got(const std::string &from, const Json &m);
  void took(const std::string &text, const std::string &from);
  void consider(const std::string &why, const std::string &text, bool concealed);
  void publish(const std::string &why, const std::string &text);

  // The Mac's order of reads and writes: a clip that comes in goes before a copy being read.
  void macSend(const std::string &why);
  void macRead(const std::string &why, uint64_t sequence);
  void macText(const std::string &why, uint64_t sequence, const std::string &text);
  bool macValid(const std::string &why, uint64_t sequence);
  bool macDefer(const std::string &why);
  void macConcealed(const std::string &why, std::function<void(bool)> fn);
  void macRemote(std::function<void(bool)> fn);
  void macEnd();
  void macQueued(const std::string &text, std::function<bool()> allowed);

  bool pictures() const { return cfg()["enabled"] && cfg()["images"]; }
  bool takesPicture(const std::string &id);
  std::vector<std::string> targets();
  std::string whyNot(const std::string &id);
  std::string whyNone();
  void dropPictures(); // a newer copy: what's on its way either way is out of date
  void offer(bool concealed, std::function<void(std::string)> done); // "", "sent", or why not
  void sendPicture(const Board::Look &p, std::function<void(std::string)> done);
  void offered(const std::string &r);
  void gotPicture(const std::string &from, std::optional<clip::Received> r);
  void openedPicture(const std::string &from, const std::string &what, const std::shared_ptr<const clip::Received> &r, const Board::Look &p);
  static clip::Item item(Board::Bytes png, const Board::Picture &p, double w, double h, bool shot);

  bool queues() const;
  std::vector<std::pair<std::string, std::string>> awayNow() const;
  void awayLook();
  void awayAdd(const std::string &text, const std::vector<std::pair<std::string, std::string>> &to);
  void awayPolicy(const std::string &id, const Json &m);
  void awayGot(const std::string &from, const Json &m);

  const std::string self_;
  Hooks h_;
  clip::Pool pool_;
  clip::Latest latest_;
  clip::Recent recent_;
  std::map<std::string, Device> devices_;
  Away away_;
  Text sent_, received_; // the last text each way
  std::string skip_; // why the last one stayed

  int poll_ = 0;
  std::string formats_;
  bool watched_ = false, copied_ = false;
  int ticks_ = 0;

  std::string pictureSent_, pictureReceived_; // their looks
  std::string kept_; // why the last picture stayed here

  bool concealed_ = false, remote_ = false;
  uint64_t readSequence_ = 0, receiveSequence_ = 0, applied_ = 0;
  int reads_ = 0, receiving_ = 0;
  std::string pending_;
};

} // namespace td
