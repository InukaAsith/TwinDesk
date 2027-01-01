// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The monitors of a Wayland desktop, asked of it: through Xwayland their places and sizes are others when one is scaled.
// xdg-output (its two interfaces written out here) says where each is, wl_output its pixels.
#include "../screen.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <memory>
#include <wayland-client.h>

namespace td {
namespace {

extern const wl_interface kOutput;
const wl_interface *kTypes[] = {nullptr, nullptr, &kOutput, &wl_output_interface};
const wl_message kManagerAsks[] = {{"destroy", "", kTypes}, {"get_xdg_output", "no", kTypes + 2}};
const wl_interface kManager = {"zxdg_output_manager_v1", 3, 2, kManagerAsks, 0, nullptr};
const wl_message kOutputAsks[] = {{"destroy", "", kTypes}};
const wl_message kOutputSays[] = {{"logical_position", "ii", kTypes}, {"logical_size", "ii", kTypes}, {"done", "", kTypes}, {"name", "2s", kTypes}, {"description", "2s", kTypes}};
const wl_interface kOutput = {"zxdg_output_v1", 3, 1, kOutputAsks, 5, kOutputSays};

struct Out {
  wl_output *it = nullptr;
  wl_proxy *more = nullptr;
  int x = 0, y = 0, w = 0, h = 0, turn = 0, scale = 1, hz = 0; // the pixels
  int lx = 0, ly = 0, lw = 0, lh = 0;                           // on the desktop
  std::string model, name, description;
};
struct All {
  wl_proxy *manager = nullptr;
  std::vector<std::unique_ptr<Out>> outs;
};
struct Says { // zxdg_output_v1's
  void (*position)(void *, wl_proxy *, int32_t, int32_t);
  void (*size)(void *, wl_proxy *, int32_t, int32_t);
  void (*done)(void *, wl_proxy *);
  void (*name)(void *, wl_proxy *, const char *);
  void (*description)(void *, wl_proxy *, const char *);
};

Out &of(void *p) { return *static_cast<Out *>(p); }
const wl_output_listener kSaid = {
  [](void *p, wl_output *, int32_t x, int32_t y, int32_t, int32_t, int32_t, const char *make, const char *model, int32_t turn) {
    of(p).x = x, of(p).y = y, of(p).turn = turn, of(p).model = std::string(make ? make : "") + (make && *make && model && *model ? " " : "") + (model ? model : "");
  },
  [](void *p, wl_output *, uint32_t flags, int32_t w, int32_t h, int32_t mhz) { if (flags & WL_OUTPUT_MODE_CURRENT) of(p).w = w, of(p).h = h, of(p).hz = mhz; },
  [](void *, wl_output *) {},
  [](void *p, wl_output *, int32_t k) { of(p).scale = std::max(1, k); },
  [](void *p, wl_output *, const char *n) { of(p).name = n; },
  [](void *p, wl_output *, const char *n) { of(p).description = n; },
};
const Says kMore = {
  [](void *p, wl_proxy *, int32_t x, int32_t y) { of(p).lx = x, of(p).ly = y; },
  [](void *p, wl_proxy *, int32_t w, int32_t h) { of(p).lw = w, of(p).lh = h; },
  [](void *, wl_proxy *) {},
  [](void *p, wl_proxy *, const char *n) { if (of(p).name.empty()) of(p).name = n; },
  [](void *p, wl_proxy *, const char *n) { if (of(p).description.empty()) of(p).description = n; },
};
const wl_registry_listener kThere = {
  [](void *p, wl_registry *r, uint32_t id, const char *what, uint32_t version) {
    auto &a = *static_cast<All *>(p);
    if (!strcmp(what, wl_output_interface.name)) {
      a.outs.push_back(std::make_unique<Out>());
      Out &o = *a.outs.back();
      o.it = static_cast<wl_output *>(wl_registry_bind(r, id, &wl_output_interface, std::min({version, 4u, uint32_t(wl_output_interface.version)})));
      wl_output_add_listener(o.it, &kSaid, &o);
    } else if (!strcmp(what, kManager.name)) a.manager = static_cast<wl_proxy *>(wl_registry_bind(r, id, &kManager, std::min(version, 3u)));
  },
  [](void *, wl_registry *, uint32_t) {},
};

} // namespace

std::vector<Monitor> waylandMonitors() {
  std::vector<Monitor> list;
  wl_display *d = wl_display_connect(nullptr);
  if (!d) return list;
  All a;
  wl_registry *r = wl_display_get_registry(d);
  wl_registry_add_listener(r, &kThere, &a);
  wl_display_roundtrip(d);
  if (a.manager) for (auto &o : a.outs) {
    o->more = wl_proxy_marshal_constructor(a.manager, 1, &kOutput, nullptr, o->it);
    wl_proxy_add_listener(o->more, reinterpret_cast<void (**)(void)>(const_cast<Says *>(&kMore)), o.get());
  }
  wl_display_roundtrip(d);
  for (const auto &o : a.outs) {
    const int w = o->turn & 1 ? o->h : o->w, h = o->turn & 1 ? o->w : o->h; // turned by 90 or 270 degrees
    if (w <= 0 || h <= 0) continue;
    Monitor m;
    const bool more = o->lw > 0 && o->lh > 0;
    m.x = more ? o->lx : o->x, m.y = more ? o->ly : o->y, m.w = more ? o->lw : w / o->scale, m.h = more ? o->lh : h / o->scale;
    m.scale = double(w) / m.w;
    m.hz = int(std::lround(o->hz / 1000.0));
    m.label = !o->description.empty() ? o->description : !o->model.empty() ? o->model : o->name;
    m.id = !o->name.empty() ? o->name : m.label.empty() ? "monitor" : m.label;
    for (const auto &x : list) if (x.id == m.id) { m.id += "@" + std::to_string(m.x) + "," + std::to_string(m.y); break; }
    for (const char *in : {"eDP", "LVDS", "DSI"}) m.internal |= o->name.compare(0, strlen(in), in) == 0;
    list.push_back(m);
  }
  // Wayland has no main one: the one the desktop starts at, as Chromium has it.
  const auto main = std::find_if(list.begin(), list.end(), [](const Monitor &m) { return m.x == 0 && m.y == 0; });
  if (main != list.end()) std::rotate(list.begin(), main, main + 1);
  for (auto &o : a.outs) {
    if (o->more) wl_proxy_marshal(o->more, 0), wl_proxy_destroy(o->more);
    wl_output_destroy(o->it);
  }
  if (a.manager) wl_proxy_marshal(a.manager, 0), wl_proxy_destroy(a.manager);
  wl_registry_destroy(r);
  wl_display_disconnect(d);
  return list;
}

} // namespace td
