// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "mpris.h"
namespace td {
class MediaPos {
public:
  using Done = std::function<void(Json)>;
  struct Hooks {
    std::string os;
    Mpris::Run run;
    std::function<void(Done)> deckMedia;
    std::function<void(std::function<void(const Mpris::Playing &)>)> browser;
  };
  explicit MediaPos(Hooks h) : h_(std::move(h)) {}
  ~MediaPos() { *alive_ = false; }
  MediaPos(const MediaPos &) = delete;
  void position(const std::string &app, Done done);
  static bool isVideo(const std::string &);
  static std::string atTime(const std::string &, const Json &);

private:
  Hooks h_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};
}
