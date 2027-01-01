// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// screen/kdeframes.cpp behind kdeframes.js's words.
#include "../kdeframes.h"
#include "../../engine/js.h"
#include "../../engine/test/world.h"
#include <cstring>
using namespace td;
using namespace td::kde;

namespace {
uint32_t hash(const Picture &p) {
  uint32_t h = 2166136261u;
  for (size_t k = 0; k < p.size; k++) h = (h ^ p.data[k]) * 16777619u;
  return h;
}
struct State : World {
  std::shared_ptr<Frames> frames;
  int opened = 0;
  std::map<int, std::pair<std::string, LayerPtr>> menus;
  std::unique_ptr<Capture> capture;
  Send to(int n) { return [this, n](const PicturePtr &p) { say({"picture", n, p->width, p->height, double(hash(*p))}); }; }
};
} // namespace

int main() {
  std::unique_ptr<State> w;
  return questions([&](const std::string &op, const Json &q) -> Json {
    const Json &a = q.at(1), &b = q.at(2);
    if (op == "new") {
      w.reset(), w = std::make_unique<State>();
      State *x = w.get();
      x->capture = std::make_unique<Capture>(x->clock, [x](const std::shared_ptr<Frames> &f) {
        const int n = ++x->opened;
        x->frames = f;
        x->say({"open", n});
        return [x, n] { x->say({"close", n}); };
      }, nullptr);
      x->capture->window()->to(x->to(0));
    } else if (op == "bytes") { // [width, height, seed, most a piece]: a picture, in pieces
      const int width = a.i(), height = b.i(), piece = q.at(4).i();
      uint32_t s = uint32_t(q.at(3).num());
      const size_t len = size_t(width) * height + 2 * size_t((width + 1) / 2) * ((height + 1) / 2);
      std::vector<uint8_t> v(8 + (q.at(5).yes() ? 0 : len));
      for (int k = 0; k < 4; k++) v[k] = uint8_t(uint32_t(width) >> 8 * k), v[4 + k] = uint8_t(uint32_t(height) >> 8 * k);
      for (size_t k = 8; k < v.size(); k++) s = s * 1103515245u + 12345u, v[k] = uint8_t(s >> 16);
      const auto f = w->frames;
      for (size_t at = 0; at < v.size();) {
        size_t n;
        uint8_t *to = f->room(n);
        n = std::min({n, v.size() - at, size_t(piece)});
        memcpy(to, v.data() + at, n), at += n;
        if (!f->took(n)) { w->say({"bad"}); break; }
      }
    } else if (op == "geometry") w->capture->geometry(Info(a));
    else if (op == "popup") {
      State *x = w.get();
      const int n = a.i();
      const LayerPtr l = x->capture->popup(b.s(), [x, n](const std::string &why) { x->say({"failed", n, why}); });
      x->menus[n] = {b.s(), l};
      if (q.at(3).yes()) l->to(x->to(n));
    } else if (op == "pull") w->menus[a.i()].second->to(w->to(a.i()));
    else if (op == "refresh") (a.i() ? w->menus[a.i()].second : w->capture->window())->refresh();
    else if (op == "sent") w->menus[a.i()].second->sent();
    else if (op == "stop") { const auto &m = w->menus[a.i()]; w->capture->stop(m.first, m.second); }
    else if (op == "over") w->capture->stop();
    else if (op == "tick") w->clock.forward(a.i());
    return std::exchange(w->log, Json(Json::List{}));
  });
}
