// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One device: both computers' monitors and where they touch (shared/kvm-map.js, shared/kvm-geom.js). The other computer is on
// `side` of this one, its box beginning `along` points further along that side. Showing the numbers is the main thread's.
#pragma once
#include "layout.h"

namespace td {

class KvmMap {
public:
  Json mine = Json::List{}, theirs = Json::List{}; // the displays, checked (normalizeDisplays)
  double version = 0, peerVersion = 0;             // cursor portals: our helper's, and the other computer's
  struct Arrange {
    Side side;
    double along;
  };
  // along: as saved, null centred. The rest take what this gives; none: no side set.
  std::optional<Arrange> arrange(Side side, const Json &along) const;
  Json zones(const std::optional<Arrange> &a) const; // for the helper: where the edge crosses, "none", or null for all of it
  double land(const std::optional<Arrange> &a, double offset) const;   // coming home: on the part that touches
  double toPeer(const std::optional<Arrange> &a, double offset) const; // our helper's offset, over there
  bool crosses(const std::optional<Arrange> &a, double offset) const; // there, or nothing says it wouldn't
  double move(Side side, double along) const; // dragged there: what to save
  Json view(const std::optional<Arrange> &a) const;
  std::string numbers() const; // Identify: x,y,w,h,number of each; …
};

} // namespace td
