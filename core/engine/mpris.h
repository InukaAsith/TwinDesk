// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux's media players (MPRIS) over the session D-Bus through gdbus: shared/mpris.js, one to one. Which player: one that plays,
// else the one last seen playing, else the first paused one; a stopped one never.
// engine/test/webhost.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace td {

class Mpris {
public:
  using Args = std::vector<std::string>;
  using Said = std::function<void(const std::string *out)>; // null: it failed, or there's no such program
  using Run = std::function<void(const Args &command, int ms, Said)>; // never answers inside the call
  Mpris(Run run, std::function<int64_t()> now) : run_(std::move(run)), now_(std::move(now)) {}
  ~Mpris() { *alive_ = false; }
  Mpris(const Mpris &) = delete;

  struct Playing {
    bool asked = false; // false: no gdbus or no session bus here
    Json player; // {name, app, title, artist, album, playing, position, duration, artUrl, track}; null: none
  };
  void now(std::function<void(const Playing &)> done);
  void act(const std::string &cmd, std::function<void(bool)> done); // toggle, play, pause, next, previous
  void seek(double seconds, std::function<void(bool)> done);

  // From what gdbus prints.
  static std::string field(const std::string &text, const std::string &key);
  static std::vector<std::string> list(const std::string &text, const std::string &key);
  static std::optional<double> num(const std::string &text, const std::string &key);

private:
  void gdbus(Args a, Said done);
  void call(const std::string &dest, const std::string &method, const Args &more, Said done);
  Json read(const std::string &name, const std::string &out);

  const Run run_;
  const std::function<int64_t()> now_;
  std::map<std::string, int64_t> last_; // when each was last seen playing
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
