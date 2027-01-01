// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's photos and files dragged out: off the Photos and Phone Files pages, which play a video too (shared/phoneout.js), and from the
// tray of a phone's window (shared/phonetray.js). Each comes quietly into a temporary folder first. Between them: no timers.
// On the main thread; copies are deleted on a thread of their own.
#pragma once
#include "inorder.h"
#include "phonehub.h"

namespace td {

namespace phoneout {
std::string safeName(const std::string &name); // on every system, its ending kept
void sweep(const std::string &root, int64_t now); // folders of runs that ended without cleaning up
std::string url(const std::string &file); // file:///…
std::string thumb(const std::string &url); // a picture for a drag: "" if it isn't one, or too big to be read
std::string runDir(const std::string &root); // a folder for this run below it. "": it can't be
bool newDir(const std::string &dir);
void remove(const std::string &dir); // all of it
bool ending(const std::string &name, std::initializer_list<const char *> l);
std::string batchOf(const Json &m); // of the phone's answer to what was asked for here
bool refused(const Json &m);
constexpr int kTickMs = 500, kStalledMs = 60000;
constexpr int kLetGoMs = 500; // what writes a file lets go of it first

struct Hooks { // the phone and the files that come
  std::function<std::optional<PhoneHub::Peer>()> peer; // the hub's
  std::function<bool()> ble;                           // it's here over Bluetooth
  std::function<bool(const char *what)> on;            // settings.hub: media, files
  std::function<Json()> state;                         // PhoneHub::state
  std::function<void(const Json &)> send;
  std::function<std::string()> uuid;
  // Its files, taken quietly into a folder (Receivers::expect with backup, its `on`).
  std::function<void(const std::string &batch, const std::string &dir, std::function<void(bool ok, const std::vector<std::string> &placed)>)> expect;
  std::function<Json(const std::string &batch)> progress;
  std::function<void(const std::string &batch)> stopBatch;
  std::string root; // the temporary folder: "TwinDesk Pages", "TwinDesk Tray"
};
} // namespace phoneout

class PhoneOut final : public PhoneHub::Out {
public:
  struct Hooks : phoneout::Hooks {
    std::function<void(const Json &)> data; // for the window
    std::function<void(const std::vector<std::string> &files, const std::string &thumb)> drag; // the system's own. thumb: a data: URL, "" for the plain icon
    std::function<void(const std::string &file)> open;
    std::function<int(std::function<bool(const Json &)>)> tap; // PhoneHub::tap
  };
  PhoneOut(Clock &clock, Loop *loop, Hooks h); // loop null: tests
  ~PhoneOut() override; // the copies go too

  void act(const Json &r) override;
  void reset() override; // a session began or ended
  bool owns(const std::string &path) override;

private:
  struct Item {
    std::string key, what, id, path, name, state, file, batch, to;
    double size = 0, got = 0, total = 0;
    bool dir = false;
    int64_t at = 0, moved = 0;
  };
  using I = std::shared_ptr<Item>;
  struct Held { // a drag waiting for its files
    std::vector<std::string> keys;
    std::string thumb;
    bool down = true; // the button
  };
  struct Want { // the viewer's video
    std::string a, key;
    Json id;
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void say(Json m);
  std::string why(const std::string &what, const std::vector<I> &items) const;
  std::vector<I> take(const Json &r, size_t most);
  void drag(const Json &r);
  void play(const Json &r);
  void look();
  Json sum(const std::vector<I> &l) const;
  void trim();
  void fetch(const std::vector<I> &l);
  void next();
  void ask(const I &x);
  void tick();
  bool answer(const Json &m);
  void done(const I &x, bool ok, const std::string &file);
  void stop(const I &x, const char *state);
  void room();
  void remove(const std::string &dir);
  I find(const std::string &key) const;

  Clock &clock_;
  const Hooks h_;
  std::vector<I> items_, old_, queue_; // old_: copies of an earlier session; only their room counts
  std::optional<Held> held_;
  std::optional<Want> want_;
  std::string dir_;
  int n_ = 0, timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  InOrder disk_;
};

class PhoneTray {
public:
  struct Hooks : phoneout::Hooks {
    std::function<std::string()> device; // this window's phone
    std::function<void(const Json &)> show; // to the window: phoneview:tray
    std::function<void(const std::string &file, const std::string &thumb)> drag;
    std::function<void(const Json &)> act; // PhoneHub::act
    std::function<std::vector<std::pair<std::string, int64_t>>()> recent; // what this phone sent, newest first: Receive::recentOf's path and at
    // With adb: whether it can be reached, and `pull` through it. May be missing.
    std::function<bool()> adb;
    std::function<void(const std::string &from, const std::string &to, std::function<void(bool ok)>)> pull;
    std::function<int(std::function<bool(const Json &)>)> tap; // PhoneHub::tap, untap
    std::function<void(int)> untap;
    std::function<int()> number; // 1e9 to 2e9, by chance
    std::function<void()> gone; // closed, and its copies are gone: this can go
  };
  PhoneTray(Clock &clock, Loop *loop, Hooks h);
  ~PhoneTray();
  PhoneTray(const PhoneTray &) = delete;
  PhoneTray &operator=(const PhoneTray &) = delete;

  void handle(const Json &m); // {a: open | shut | fetch | stop | drag | up | on | ask, key?, what?}
  void close(bool now = false); // its window closed. The copies go a while later: an app may still be reading one
  bool owns(const std::string &path) const; // dropped back on its own window
  void changed() { look(); } // the hub's view
  void arrived() { shared(false); } // the receivers have a new one

private:
  struct Item {
    std::string key, sec, id, file, name, state, path, batch, thumb, to, pulled;
    double size = 0, got = 0, total = 0;
    bool video = false;
    int64_t moved = 0;
  };
  using I = std::shared_ptr<Item>;
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void open();
  void shut();
  bool mine() const;
  std::string why(const std::string &what) const;
  void look();
  void shared(bool first);
  I add(Item x);
  bool answer(const Json &m);
  std::vector<std::string> fill(const std::string &sec, std::vector<Item> l);
  void fetch(const I &x);
  void pull(const I &x, const std::string &batch);
  void tick();
  void done(const I &x, bool ok, const std::string &file = "");
  void stop(const I &x);
  void drag(const I &x);
  Json view(const Item &x) const;
  void one(const I &x);
  void push();
  bool has(const I &x) const;
  void remove(const std::string &dir);

  Clock &clock_;
  const Hooks h_;
  std::vector<I> items_;
  std::string photos_, files_; // how each of these two is
  std::string held_, before_, sharedKey_, dir_, left_, dragged_;
  int64_t draggedAt_ = 0;
  int n_ = 0, tap_ = 0, tick_ = 0, leave_ = 0;
  bool open_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  InOrder disk_;
};

} // namespace td
