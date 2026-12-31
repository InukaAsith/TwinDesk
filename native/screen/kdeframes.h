// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A KDE window's pictures on Wayland, with its menus' (linux/kde/{frames,layers}.js): kde-capture's pictures are of the window
// and its menus together; each goes out as a stream of its own, cut out of them. test/kdeframes.js holds it against
// today's. Everything on one thread, given time by its clock; linux/kde.cpp runs it on one of its own.
#pragma once
#include "../engine/json.h"
#include "../engine/loop.h"
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace td::kde {

// I420, its planes one after the other without a gap.
struct Picture {
  Picture(int w, int h) : width(w), height(h), size(size_t(w) * h + 2 * size_t((w + 1) / 2) * ((h + 1) / 2)), data(new uint8_t[size]) {}
  const int width, height;
  const size_t size;
  const std::unique_ptr<uint8_t[]> data;
  bool bt709 = true; // its colours: GStreamer takes BT.601 for small ones
};
using PicturePtr = std::shared_ptr<const Picture>;
using Send = std::function<void(const PicturePtr &)>;
using Fail = std::function<void(const std::string &why)>;

// Pictures out of a pipe, whose pieces end anywhere: read straight into place.
class Frames {
public:
  explicit Frames(Send got) : got_(std::move(got)) {}
  uint8_t *room(size_t &n) { return n = left(), (picture_ ? picture_->data.get() : head_) + used_; }
  bool took(size_t n); // of room(); false: this isn't a picture
  int width = 0, height = 0; // the last one's; 0: none yet

private:
  size_t left() const { return (picture_ ? picture_->size : sizeof head_) - used_; }
  const Send got_;
  uint8_t head_[8];
  size_t used_ = 0;
  std::shared_ptr<Picture> picture_;
};

struct Area {
  double x = 0, y = 0, width = 0, height = 0;
};
struct Info { // KWin's, of a window
  struct Menu : Area {
    std::string uuid;
    bool excluded = false;
  };
  explicit Info(const Json &m);
  double width, height, scale;
  std::optional<Area> capture; // the window and its menus together
  std::vector<Menu> menus;
  Area whole() const { return capture ? *capture : Area{0, 0, width, height}; }
  bool matches(int w, int h) const;
};
using Log = std::function<void(const std::string &)>;

// One stream's pictures: the window's or a menu's.
class Layer {
public:
  Layer(Clock &clock, Log log) : clock_(clock), log_(std::move(log)) {}
  ~Layer() { clear(); }
  void to(Send send); // from now on; one that waits at once
  void refresh();     // the connection is up: a window that stands still says nothing by itself
  void sent() { clock_.cancel(std::exchange(outbound_, 0)); } // pictures of it leave
  PicturePtr previous() const { return previous_; }

private:
  friend class Layers;
  void publish(PicturePtr p);
  void flush();
  void elapsed(const char *stage);
  void clear();
  Clock &clock_;
  const Log log_;
  Send send_;
  PicturePtr previous_;
  bool pending_ = false, connected_ = false;
  std::optional<int64_t> started_; // a menu's
  int initial_ = 0, outbound_ = 0, replay_ = 0;
};
using LayerPtr = std::shared_ptr<Layer>;

class Layers {
public:
  Layers(Clock &clock, Log log) : clock_(clock), log_(std::move(log)), main(std::make_shared<Layer>(clock, log_)) {}
  LayerPtr popup(const std::string &uuid, Fail fail);
  void stop(const std::string &uuid, const LayerPtr &l);
  void stopAll();
  bool geometry(const Info &info);
  bool push(const PicturePtr &frame, bool reopened);
  void forget() { waiting_ = nullptr; }

private:
  void recover(const PicturePtr &frame);
  Clock &clock_;
  const Log log_;

public:
  const LayerPtr main;

private:
  std::map<std::string, LayerPtr> menus_;
  std::map<std::string, PicturePtr> cached_;
  std::optional<Info> info_, lastMenu_;
  PicturePtr waiting_;
};

class Capture {
public:
  // Starts kde-capture and gives what it says to these frames; what it returns ends it.
  using Open = std::function<std::function<void()>(const std::shared_ptr<Frames> &)>;
  Capture(Clock &clock, Open open, Log log);
  ~Capture() { stop(); }
  Capture(const Capture &) = delete;
  LayerPtr window() const { return layers_.main; }
  LayerPtr popup(const std::string &uuid, Fail fail) { return layers_.popup(uuid, std::move(fail)); }
  void stop(const std::string &uuid, const LayerPtr &menu) { layers_.stop(uuid, menu); }
  void geometry(const Info &next);
  void stop();

private:
  void start();
  void distribute(const PicturePtr &p);
  void watch(int ms);
  void clearWatch() { clock_.cancel(std::exchange(timer_, 0)); }
  Clock &clock_;
  const Open open_;
  const Log log_;
  Layers layers_;
  std::shared_ptr<Frames> frames_;
  std::optional<Info> info_;
  int timer_ = 0, turn_ = 0;
  bool reopened_ = false, stopped_ = false;
  std::function<void()> close_;
};

} // namespace td::kde
