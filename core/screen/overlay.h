// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What lies over the picture in the window of a shown screen, as windows/monitor.html has it (with mac: true, mac/pcview.html): the toolbar at one of its
// sides, in when the pointer reaches that edge; while there's no picture, what it waits for and Close; the numbers (F9); how
// files dropped on it are going. Drawn here in memory, the same everywhere; the window puts the sheets over the picture.
// All of it is the window's thread's. Whose words: told by set(), already in the person's language.
#pragma once
#include "../engine/json.h"
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace td {

struct Ink { // text: how much of each pixel it covers
  int w = 0, h = 0;
  std::vector<uint8_t> a;
};
class Fonts {
public:
  virtual ~Fonts() = default;
  // px: the font's size. most: wider goes on in the next line, in the middle; one line, cut with … when `one`; 0: as it is.
  virtual Ink text(const std::string &utf8, double px, double line, bool mono, int most, bool one) = 0;
  static std::unique_ptr<Fonts> make();
};

struct Sheet { // BGRA, premultiplied
  int x = 0, y = 0, w = 0, h = 0;
  std::vector<uint32_t> px;
  uint64_t version = 0; // another picture: another number
};

class Overlay {
public:
  // {wait: {text, close} | null, numbers: "" , drop: {text, kind: ''|ok|bad} | null, mac, bar: {side, buttons: [{id, text, on, off} | null (a line)]}}
  void set(const Json &look);
  void pinned(bool on) { if (pinned_ != on) pinned_ = on, changed(); }
  void dragging(bool on) { if (dragging_ != on) dragging_ = on, changed(); }
  void size(int w, int h, double scale);

  // The pointer, in the window's pixels. True: it's ours, nothing of it goes to the other computer.
  bool move(double x, double y, bool held, int64_t now);
  bool button(int which, bool down, double x, double y);
  bool over(double x, double y) const { return at(x, y) >= 0 || inBar(x, y); }
  void left(int64_t now); // the pointer is out of the window
  std::function<void(const std::string &id)> pressed; // a button: its id, or close

  bool due(int64_t now); // something's to be drawn
  const std::vector<Sheet> &draw(int64_t now);

private:
  struct Button { std::string id, text; bool on = false, off = false, line = false; };
  struct Box { double x = 0, y = 0, w = 0, h = 0; bool has(double px, double py) const { return px >= x && py >= y && px < x + w && py < y + h; } };
  void changed() { dirty_ = true; }
  int at(double x, double y) const; // a button under it: its number, 1000 Close, -1 none
  bool inBar(double x, double y) const;
  double shownBar(int64_t now) const; // 0 away, 1 in
  void toBar(bool in, int64_t now);
  Box barNow(int64_t now) const;
  void build();
  Fonts &fonts() { return fonts_ ? *fonts_ : *(fonts_ = Fonts::make()); }

  Json look_;
  std::string side_ = "top";
  std::vector<Button> buttons_;
  std::vector<Box> places_; // the buttons, in the bar's sheet
  Box bar_, close_;         // where it is when it's in
  std::unique_ptr<Fonts> fonts_;
  int w_ = 0, h_ = 0, hot_ = -1, down_ = -1;
  double scale_ = 1, px_ = -1, py_ = -1;
  bool pinned_ = false, dragging_ = false, dirty_ = true, barIn_ = false;
  int64_t moved_ = -1000, hide_ = 0; // when the bar began to move; when it goes
  double from_ = 0;
  bool mac_ = false;
  uint64_t last_ = 0;
  Sheet barSheet_;
  std::vector<Sheet> fixed_, out_;
};

} // namespace td
