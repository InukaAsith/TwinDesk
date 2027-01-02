// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The clipboard's rules, without a clipboard or a socket: shared/{clipsync,clipqueue,cliprecent}.js, the Pool of
// shared/mesh.js and the pictures in pieces of shared/clipimage.js. The why of each number is told there.
#pragma once
#include "json.h"
#include "loop.h"
#include <map>
#include <memory>
#include <optional>
#include <set>

namespace td {
namespace clip {

constexpr size_t kMaxText = 256 * 1024, kMaxPicture = 10 * 1024 * 1024, kPart = 256 * 1024;
constexpr double kSkew = 10 * 60 * 1000;

inline bool allowed(const Json &text) { return text.kind() == Json::String && text.s().size() <= kMaxText; } // clipAllowed
bool anyPicture(const std::vector<std::string> &formats);
std::string joined(const std::vector<std::string> &l, const char *by);
bool isPng(std::string_view b);
struct Size {
  double w = 0, h = 0;
};
std::optional<Size> pngSize(std::string_view b); // read before anything decodes it
bool fits(std::string_view png); // no more pixels than a clipboard's picture may have

// "The latest copy wins": what was copied last, on any device, is what every device pastes.
struct Stamp {
  double ts = 0;
  std::string o;
};
class Latest {
public:
  Latest(Clock &c, std::string self) : clock_(c), self_(std::move(self)) {}
  Stamp copied(); // here, now
  bool accept(const Json &m); // from another device: true if it's the newest, which it then is
  const std::optional<Stamp> &now() const { return cur_; }

private:
  double tick();
  Clock &clock_;
  const std::string self_;
  double last_ = 0;
  std::optional<Stamp> cur_;
  bool arrival_ = false; // the newest came without a time: when it got here
};

// Fan-out, dedupe and relay of what every device gets.
struct PoolPeer {
  std::string id;
  bool mesh = false; // false: an old app, which gets no stamps
  std::function<bool(const Json &)> send;
};
class Pool {
public:
  Pool(std::string self, int64_t start, std::function<std::vector<PoolPeer>()> peers) : self_(std::move(self)), start_(double(start)), seq_(double(start)), peers_(std::move(peers)) {}
  std::vector<std::string> publish(const Json &m); // who took it
  std::optional<Json> receive(const std::string &from, const Json &m); // with its stamps; nothing: not new, or our own

private:
  static constexpr size_t kSeen = 200, kOrigins = 500;
  static constexpr double kHops = 9;
  struct Seen {
    std::set<double> all;
    std::vector<double> order;
    uint64_t used = 0;
  };
  bool fresh(const std::string &origin, double seq);
  const std::string self_;
  const double start_;
  double seq_;
  std::function<std::vector<PoolPeer>()> peers_;
  std::map<std::string, double> legacy_;
  std::map<std::string, Seen> seen_;
  uint64_t use_ = 0;
};

// Copies made while the other device is away.
class Queue {
public:
  struct Item {
    std::string text;
    double at = 0;
  };
  explicit Queue(Clock &c) : clock_(&c) {}
  size_t size() const { return items_.size(); }
  bool add(const std::string &text, double maxKB); // false: not kept
  std::vector<Item> take() { return std::exchange(items_, {}); }
  void put(std::vector<Item> l) { items_ = std::move(l); }
  static Json message(const std::vector<Item> &l);
  static std::vector<Item> of(const Json &m, int64_t now); // a clip.queue that came in, checked

private:
  static constexpr size_t kMax = 50, kBytes = 1024 * 1024;
  Clock *clock_;
  std::vector<Item> items_; // oldest first
};

// Clipboard › Recent, newest first.
struct Item {
  std::string dir; // out, in
  double at = 0;
  std::string text;
  size_t size = 0;
  std::string from;
  bool pinned = false;
  bool picture = false, shot = false;
  std::shared_ptr<const std::string> png; // to copy it again: the newest few keep it
  double w = 0, h = 0;
  std::string thumb;
};
class Recent {
public:
  void add(Item i, const Json &cfg);
  void trim(double max); // the pinned ones stay
  void clear() { trim(0); }
  bool pin(size_t n, bool on);
  std::optional<Item> take(size_t n, double at); // out of the list; at: when it was copied, as the page had it
  const std::vector<Item> &all() const { return items_; }
  void put(std::vector<Item> l) { items_ = std::move(l); }
  static Json view(const Item &i);

private:
  static constexpr int kPins = 50, kPictures = 5;
  std::vector<Item> items_;
};

// A picture on its way out, a piece at a time as the socket drains.
class PictureOut {
public:
  struct Head {
    double w = 0, h = 0;
    std::optional<Stamp> stamp;
  };
  PictureOut(Clock &c, std::function<bool(const Json &)> send, std::function<int64_t()> backlog, std::function<bool()> open)
      : clock_(c), send_(std::move(send)), backlog_(std::move(backlog)), open_(std::move(open)) {}
  ~PictureOut();
  PictureOut(const PictureOut &) = delete;
  PictureOut &operator=(const PictureOut &) = delete;
  void send(std::shared_ptr<const std::string> png, const Head &h, std::function<void(bool)> done);
  void cancel() { current_ = 0; } // a newer copy: what's still going stops

private:
  struct Going {
    std::shared_ptr<const std::string> png;
    std::string id;
    uint64_t n;
    size_t at = 0;
    std::function<void(bool)> done;
  };
  void step(const std::shared_ptr<Going> &g);
  void over(const std::shared_ptr<Going> &g, bool ok);
  Clock &clock_;
  std::function<bool(const Json &)> send_;
  std::function<int64_t()> backlog_;
  std::function<bool()> open_;
  uint64_t current_ = 0, next_ = 0;
  std::map<uint64_t, int> timers_;
};

// One coming in.
struct Received {
  std::string id, png;
  double w = 0, h = 0;
  bool shot = false;
  std::optional<Stamp> stamp;
};
class PictureIn {
public:
  explicit PictureIn(Clock &c) : clock_(c) {}
  std::optional<Received> header(const Json &m); // the picture, if it came whole
  std::optional<Received> part(const Json &m); // the picture, with its last piece
  void drop() { cur_.reset(); }
  struct Half { // how far one is
    size_t got = 0, parts = 0;
  };
  bool busy() const { return bool(cur_); }
  Half lost() const { return lost_; } // how far the last one was that part() dropped

private:
  struct Cur {
    Received r;
    size_t bytes = 0;
    Half n;
    int64_t at = 0;
  };
  Clock &clock_;
  std::optional<Cur> cur_;
  Half lost_;
};

} // namespace clip
} // namespace td
