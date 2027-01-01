// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where every device sits: shared/layout.js (the grid, one map for the whole mesh) and shared/layout-world.js (the monitors
// where they really are, and where the pointer crosses). Pure functions, the same answers as those two: every device works
// its map out by itself, so one that says something else would send the pointer elsewhere. engine/test/layout.js holds it to that.
#pragma once
#include "js.h"
#include <functional>
#include <optional>
#include <string>
#include <vector>

namespace td {

// An object of JavaScript's by id: names that are whole numbers first, by size, the others as they came.
template <class T> class ById {
public:
  using Item = std::pair<std::string, T>;
  const T *find(const std::string &id) const {
    for (const Item &x : list_) if (x.first == id) return &x.second;
    return nullptr;
  }
  T *find(const std::string &id) { return const_cast<T *>(static_cast<const ById *>(this)->find(id)); }
  bool has(const std::string &id) const { return find(id); }
  const T &at(const std::string &id) const { return *find(id); } // it has to be there
  T &operator[](const std::string &id) {
    if (T *had = find(id)) return *had;
    const int64_t n = number(id);
    auto to = list_.end();
    if (n >= 0) for (to = list_.begin(); to != list_.end() && number(to->first) >= 0 && number(to->first) < n;) ++to;
    return list_.insert(to, Item(id, T()))->second;
  }
  void erase(const std::string &id) {
    for (auto x = list_.begin(); x != list_.end(); ++x) if (x->first == id) return void(list_.erase(x));
  }
  std::vector<std::string> keys() const {
    std::vector<std::string> o;
    for (const Item &x : list_) o.push_back(x.first);
    return o;
  }
  size_t size() const { return list_.size(); }
  bool empty() const { return list_.empty(); }
  auto begin() const { return list_.begin(); }
  auto end() const { return list_.end(); }

private:
  static int64_t number(const std::string &k) {
    if (k.empty() || k.size() > 10 || (k[0] == '0' && k.size() > 1) || k.find_first_not_of("0123456789") != std::string::npos) return -1;
    const int64_t n = std::stoll(k);
    return n < 4294967295 ? n : -1;
  }
  std::vector<Item> list_;
};

inline const Json kNone(std::initializer_list<std::pair<std::string, Json>>{}); // {}
using Ids = std::vector<std::string>;
using IdIs = std::function<bool(const std::string &)>; // a question about a device

enum Side { Left, Right, Top, Bottom, NoSide };
extern const char *const kSides[4]; // left, right, top, bottom
Side sideOf(const Json &v);         // NoSide: not one
inline Side opposite(Side s) { return s == Left ? Right : s == Right ? Left : s == Top ? Bottom : s == Bottom ? Top : NoSide; }
Ids sorted(Ids ids); // .sort()

struct Display {
  std::string id;
  double x = 0, y = 0, w = 0, h = 0;
};
using Displays = ById<std::vector<Display>>;
Displays displaysOf(const Json &v); // { device: [{ id, x, y, w, h }] }, already checked

// ---- layout-world.js ----
namespace world {

struct Place { // where a device's monitors begin in the plane, and which point of its own that was
  double x = 0, y = 0;
  std::optional<std::pair<double, double>> origin; // ox, oy
};
using World = ById<Place>;
struct Box {
  double x = 0, y = 0, w = 0, h = 0;
};
struct Monitor : Box {
  std::string dev, id;
};
struct Stretch {
  double from = 0, to = 0, at = 0;
  std::string dev, display;
  double gap = 0;
  bool whole = false;
  double tf = 0, tt = 0; // whole: the other side's
};
struct Blocked {
  Side side = NoSide;
  double from = 0, to = 0, at = 0;
  std::string dev;
};
struct Stretches {
  std::vector<Stretch> side[4];
  std::vector<Blocked> blocked;
};
struct Rules { // skip: computers that are away are passed; whole: who takes the whole edge (#376)
  bool skip = true;
  Ids whole;
};
struct Crossed {
  std::string to;
  double offset = 0;
};
struct Map { // what every question below is about
  const Displays &displays;
  Ids ids;
  IdIs phone = [](const std::string &) { return false; };
  IdIs present = [](const std::string &) { return true; };
  Rules rules;
};

World normalize(const Json &v);
World normalize(const World &w);
Json json(const World &w);
World anchor(const World &w, const Displays &d);
World pin(const World &w, const Displays &d);
std::vector<Monitor> placed(const World &w, const Displays &d, const Ids &ids, const IdIs &phone);
struct Cell {
  double x = 0, y = 0;
};
World fromCells(const ById<Cell> &cells, const Displays &d, const IdIs &phone);
World complete(const World &w, const ById<Cell> &cells, const Displays &d, const Ids &ids, const IdIs &phone);
Stretches stretches(const World &w, const Map &m, const std::string &self);
std::string zonesText(const World &w, const Map &m, const std::string &self, const Stretches &st);
std::optional<Crossed> cross(const World &w, const Map &m, const std::string &from, Side side, double offset);
double land(const World &w, const Map &m, const std::string &id, Side side, double offset, const std::string &dev);
Place drop(const World &w, const Map &m, const std::string &id, double x, double y, double snap = 60);
World settle(const World &w, const Displays &d, const Ids &ids, const IdIs &phone, const std::string &keep = "");
World keep(const World &stored, const World &w, const std::string &id, const Displays &d, const Ids &ids, const IdIs &phone);
std::vector<Ids> groupsOf(const World &w, const Displays &d, const Ids &ids, const IdIs &phone);
Place leaf(const World &w, const Displays &d, const std::string &id, Place want, const IdIs &phone);

} // namespace world

// ---- layout.js ----
namespace layout {

using Cell = world::Cell;
using Cells = ById<Cell>;
struct Layout {
  double rev = 0;
  std::string by;
  Cells cells;
  world::World world; // empty: no one arranged the monitors
  bool skip = true;
  Ids whole;
};
struct Edit {
  bool ok = false;
  Layout layout;
  std::string error; // setCells
};
struct Edges {
  std::string side[4]; // empty: nothing there
};
struct Grid {
  double minX = 0, maxX = 0, minY = 0, maxY = 0;
};

Layout normalize(const Json &v);
Layout normalize(const Layout &l);
Json json(const Layout &l);
std::string canonical(const Layout &l);
bool newer(const Layout &a, const Layout &b);
Edges neighbors(const Layout &l, const std::string &id);
Side sideTo(const Layout &l, const std::string &from, const std::string &to);
std::vector<Ids> pieces(const Cells &c);
Cells pack(const Cells &c, const std::string &keep = "");
bool joined(const Layout &l);
std::vector<Cell> targets(const Layout &l, const std::string &id);
Layout view(const Layout &l, const Ids &ids);
Edit place(const Layout &l, const std::string &id, double x, double y, const std::string &by);
Edit arrange(const Layout &l, const world::World &w, const std::string &by);
Layout remove(const Layout &l, const std::string &id, const std::string &by);
Layout fromEdges(const std::string &self, const Json &edges);
Grid grid(const Layout &l);
Layout keepUnknown(const Layout &edited, const Layout &stored, const Ids &known);
ById<std::string> reach(const Layout &l, const std::string &self, const IdIs &canDrive, const IdIs &endsChain);
Edit setSkip(const Layout &l, bool on, const std::string &by);
Edit setWhole(const Layout &l, const std::string &id, bool on, const std::string &by);
Edit setCells(const Layout &l, const Json &cells, const std::string &by);

} // namespace layout
} // namespace td
