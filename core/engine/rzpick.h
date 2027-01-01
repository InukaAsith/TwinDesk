// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "json.h"
#include <functional>
namespace td {
class RzPick {
public:
  using Done = std::function<void(Json)>;
  struct Hooks {
    std::function<Json()> area;
    std::function<void(int, const Json &)> open;
    std::function<void()> close;
    std::function<void(std::function<void()>)> post;
  };
  explicit RzPick(Hooks h) : h_(std::move(h)) {}
  void pick(const Json &offer, const Json &ways, const std::string &peer, const std::string &language, Done);
  Json ask(int id) const { return id == id_ ? ask_ : Json(); }
  void answer(int id, const Json &how);
  void finish(Json how = {});

private:
  Hooks h_;
  int id_ = 0;
  Json ask_;
  Done resolve_;
};
}
