// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick (shared/flick.js, docs/flick.md): files over the edge of a screen, seen on both screens at once. This part only listens
// and says what's to be seen; a FlickView draws it. engine/test/flick.js holds it against today's.
#pragma once
#include "json.h"
#include "loop.h"
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace td {

namespace flick {
Json clean(const Json &m); // what another device said, made safe to draw: null when it can't be
struct Box {
  int x = 0, y = 0, w = 0, h = 0;
};
Json event(const Json &e, const Box &b); // what the page is told, in its pixels
Box part(const Json &e, const Box &b);   // the small window's part of the display, round the place on its border
Json spot(const Json &e, const Box &whole, const Box &b); // that place in it
Json place(const Json &e, const Box &b);
Json pictures(const Json &files); // the small ones as addresses
} // namespace flick

class FlickView {
public:
  virtual ~FlickView() = default;
  // m: {do: hold|go, side, at, count, files, drag, flick, leaving, edge}, {do: at, at}, {do: pics, files}, {do: go}, {do: off}, {do: drop}.
  // scene: a plugin's {id, html, data, light}, or null
  virtual void show(const Json &m, const Json &scene) = 0;
  virtual bool holding() const = 0;
  virtual void close() = 0;
};

class Flick {
public:
  using Paths = std::vector<std::string>;
  struct Where { // on the other device
    std::string to, side;
    double at = 0.5;
  };
  struct Hooks {
    std::function<const Json &()> settings; // settings.files
    std::function<void(const std::string &to, const Json &m)> send; // to "": the one there is
    std::function<bool(const std::string &to)> ble;
    std::function<bool(const std::string &from)> takes; // its files are let in
    std::function<std::string()> why; // nothing can be drawn here: a sentence; "": it can
    std::function<std::unique_ptr<FlickView>()> view;
    // The files' small pictures, base64 JPEGs, "" for none; may be missing.
    std::function<void(const std::string &path, std::function<void(const std::string &)>)> thumb;
    std::function<void(std::function<void(const std::string &side, double at)>)> nearest; // the side the pointer is nearest to
    std::function<void(std::function<void(const std::string &)>)> photo; // to see it with: this computer's desktop picture
    std::function<std::string()> id; // missing: a random one
    std::function<int64_t()> now;    // missing: the loop's
  };
  Flick(Loop &loop, Hooks h) : loop_(loop), on_(std::move(h)) {}
  ~Flick();
  Flick(const Flick &) = delete;
  Flick &operator=(const Flick &) = delete;

  void message(const Json &m, const std::string &from, bool may = false) { told(m, from, may); }
  void closed(const std::string &from); // nothing of it stays on the screen
  void cross(const Json &e); // {side, at, to, toSide, toAt, paths}: a held file drag went over
  // The helper's strip, where the mouse isn't shared. send: the files go there.
  void strip(const Json &m, const std::function<std::optional<Where>(const std::string &side, double at)> &find, const std::function<void(const Paths &, const std::string &to)> &send);
  void scene(const std::string &id, const Json &s, bool drag = false); // a plugin's, in place of ours; null: none
  std::string preview(bool arriving, bool drag = false); // "" or why not
  std::string cant(bool drag = false) const;
  bool on() const { return draws(false); }

private:
  struct Held;
  bool draws(bool drag) const;
  void told(const Json &raw, const std::string &from, bool may);
  void begin(const char *what, const std::string &side, double at, const Where &to, const Paths &paths, bool drag, bool flick);
  void show(const Json &m);
  void say(const std::string &to, Json m) { m.set("t", "flick"), on_.send(to, m); }
  int64_t now() const { return on_.now ? on_.now() : loop_.now(); }
  Loop &loop_;
  const Hooks on_;
  Json scene_, dragScene_;
  int64_t thrown_ = 0, last_ = -1000000;
  std::unique_ptr<FlickView> view_;
  std::shared_ptr<Held> mine_, shown_;
  std::optional<std::pair<std::string, std::string>> theirs_; // id, from
  bool carried_ = false;
  int previewing_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
