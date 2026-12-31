// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/rzpick.js. A reply belongs only to the page that asked.
#include "rzpick.h"
namespace td {
void RzPick::finish(Json how) {
  auto done = std::exchange(resolve_, {});
  if (!done) return;
  ask_ = {};
  h_.close();
  h_.post([done, how] { done(how); });
}
void RzPick::answer(int id, const Json &how) {
  if (id != id_ || !resolve_) return;
  for (auto &way : ask_["ways"].list())
    if (way.is(how.s())) return finish(how);
  finish();
}
void RzPick::pick(const Json &o, const Json &ways, const std::string &peer, const std::string &language, Done done) {
  finish();
  if (ways.list().empty() || ways.list().size() > 3) return done({});
  auto area = h_.area();
  int width = 80 + 210 * int(ways.list().size());
  auto center = [&](const char *axis, const char *span, int size) { return std::floor(area[axis].num() + (area[span].num() - size) / 2 + 0.5); };
  resolve_ = std::move(done);
  ask_ = Json{{"ways", ways},
              {"peer", peer},
              {"name", o["name"] ? o["name"].s() : o["title"].s()},
              {"appName", o["appName"].s()},
              {"icon", o["icon"].s()}};
  id_ = id_ == INT32_MAX ? 1 : id_ + 1;
  h_.open(id_, Json{{"x", center("x", "width", width)},
                    {"y", center("y", "height", 300)},
                    {"width", width},
                    {"height", 300},
                    {"language", language.empty() ? "en" : language}});
}
}
