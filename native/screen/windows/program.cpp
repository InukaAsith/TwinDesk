// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdscreen on Windows: its monitors, and its main loop.
#include "win.h"
#include "../screen.h"
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <mmsystem.h>

namespace td {

void prepareProgram() {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  timeBeginPeriod(1);
}

std::vector<Monitor> monitors() {
  std::vector<Monitor> out;
  EnumDisplayMonitors(nullptr, nullptr, [](HMONITOR h, HDC, LPRECT, LPARAM to) -> BOOL {
    auto &out = *reinterpret_cast<std::vector<Monitor> *>(to);
    MONITORINFOEXW i{};
    i.cbSize = sizeof i;
    if (!GetMonitorInfoW(h, &i)) return TRUE;
    const auto text = [](const wchar_t *w) {
      char b[512] = {};
      WideCharToMultiByte(CP_UTF8, 0, w, -1, b, sizeof b - 1, nullptr, nullptr);
      return std::string(b);
    };
    Monitor m;
    m.id = text(i.szDevice);
    DISPLAY_DEVICEW d{};
    d.cb = sizeof d;
    if (EnumDisplayDevicesW(i.szDevice, 0, &d, 0)) m.label = text(d.DeviceString);
    m.x = i.rcMonitor.left, m.y = i.rcMonitor.top, m.w = i.rcMonitor.right - i.rcMonitor.left, m.h = i.rcMonitor.bottom - i.rcMonitor.top;
    DEVMODEW mode{};
    mode.dmSize = sizeof mode;
    if (EnumDisplaySettingsW(i.szDevice, ENUM_CURRENT_SETTINGS, &mode)) m.hz = mode.dmDisplayFrequency;
    out.insert(i.dwFlags & MONITORINFOF_PRIMARY ? out.begin() : out.end(), m); // the main one first
    return TRUE;
  }, LPARAM(&out));
  return out;
}

void runProgram(std::function<void(const std::string &)> line, std::function<void()> tick, const std::function<bool()> &end) {
  struct In { // the reader may outlive this: a read of stdin can't be called off
    std::mutex lock;
    std::condition_variable more;
    std::string got;
    bool over = false;
  };
  const auto in = std::make_shared<In>();
  std::thread([in] {
    char b[4096];
    for (DWORD n = 0;;) {
      const bool ok = ReadFile(GetStdHandle(STD_INPUT_HANDLE), b, sizeof b, &n, nullptr) && n;
      std::lock_guard<std::mutex> l(in->lock);
      if (ok) in->got.append(b, n);
      if (!ok || in->got.size() > 65536) in->over = true;
      in->more.notify_one();
      if (in->over) return;
    }
  }).detach();
  auto next = std::chrono::steady_clock::now();
  while (!end()) {
    if (std::chrono::steady_clock::now() >= next) tick(), next = std::chrono::steady_clock::now() + std::chrono::milliseconds(100);
    std::string l;
    {
      std::unique_lock<std::mutex> g(in->lock);
      in->more.wait_until(g, next, [&] { return in->over || in->got.find('\n') != std::string::npos; });
      const size_t e = in->got.find('\n');
      if (e == std::string::npos) {
        if (in->over) return;
        continue;
      }
      l = in->got.substr(0, e), in->got.erase(0, e + 1);
    }
    line(l);
  }
}

} // namespace td
