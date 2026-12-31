// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "json.h"
#include <functional>
namespace td {
class RzSolo {
public:
  using Id = std::string;
  struct Hooks {
    std::function<int64_t()> now;
    std::function<std::vector<Id>()> connected;
    std::function<Json(const Id &)> info;
    std::function<Json()> get;
    std::function<void(Json)> set;
    std::function<void(const Id &, const Json &)> send;
    std::function<void()> welcome, closed;
  };
  explicit RzSolo(Hooks h) : h_(std::move(h)) {}
  Id id() const;
  std::string blocked() const;
  void recheck();
  void choose(const Id &);
  void message(const Json &, const Id &);
  void welcome(const Id &);
  Json view() const;
  Json peer() const;
  void send(const Json &) const;

private:
  Hooks h_;
  Id was_;
  bool isOn(const Id &) const;
  bool phone(const Id &) const;
  Json picked() const;
  void tell(const Id &, bool, Json at = {}, bool again = false);
};
}
