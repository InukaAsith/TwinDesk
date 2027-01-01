// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdscreen's main thread and the monitors, on Linux.
#include "../screen.h"
#include <SDL.h>
#include <cstdlib>
#include <cstring>
#include <poll.h>
#include <unistd.h>

namespace td {

std::vector<Monitor> waylandMonitors(); // outputs.cpp

void prepareProgram() {}

std::vector<Monitor> monitors() {
  std::vector<Monitor> out;
  const char *kind = getenv("XDG_SESSION_TYPE");
  if (kind && !strcmp(kind, "wayland") && !(out = waylandMonitors()).empty()) return out;
  SDL_SetHint(SDL_HINT_NO_SIGNAL_HANDLERS, "1");
  if (SDL_InitSubSystem(SDL_INIT_VIDEO) < 0) return out;
  for (int k = 0; k < SDL_GetNumVideoDisplays(); k++) { // the main one first
    SDL_Rect r;
    SDL_DisplayMode m{};
    if (SDL_GetDisplayBounds(k, &r) < 0) continue;
    SDL_GetCurrentDisplayMode(k, &m);
    Monitor x;
    const char *name = SDL_GetDisplayName(k);
    x.label = name ? name : "";
    // SDL has no lasting number for one: its name, and where it is if two have the same.
    x.id = x.label.empty() ? "monitor" : x.label;
    for (const auto &o : out) if (o.id == x.id) { x.id += "@" + std::to_string(r.x) + "," + std::to_string(r.y); break; }
    x.x = r.x, x.y = r.y, x.w = r.w, x.h = r.h, x.hz = m.refresh_rate;
    out.push_back(x);
  }
  SDL_QuitSubSystem(SDL_INIT_VIDEO);
  return out;
}

void runProgram(std::function<void(const std::string &)> line, std::function<void()> tick, const std::function<bool()> &end) {
  std::string got;
  uint64_t next = 0;
  while (!end()) {
    pollfd p = {0, POLLIN, 0};
    const uint64_t now = clockUs();
    if (now >= next) tick(), next = now + 100000;
    if (poll(&p, 1, int((next - std::min(next, clockUs())) / 1000) + 1) <= 0) continue;
    char b[4096];
    const ssize_t n = read(0, b, sizeof b);
    if (n <= 0) return;
    got.append(b, size_t(n));
    for (size_t e; (e = got.find('\n')) != std::string::npos && !end(); got.erase(0, e + 1)) line(got.substr(0, e));
    if (got.size() > 65536) return;
  }
}

} // namespace td
