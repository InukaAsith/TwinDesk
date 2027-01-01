// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The native shell on Windows: Win32 windows with WebView2 in them. What the engine asks (node/electron.js) comes to
// Shell::on; everything here runs on the main thread, except what says so. The engine counts in points (a display at 150 %
// has 1.5 pixels to one), as Electron does; Windows in pixels.
#pragma once
#include "../engine.h"
#include <map>
#include <memory>
#include <windows.h>
#include <wrl/client.h>

namespace td {

using Microsoft::WRL::ComPtr;

struct Rect { int x = 0, y = 0, width = 0, height = 0; };
Json json(const Rect &r);

struct Screen {
  HMONITOR monitor = nullptr;
  Rect px, workPx, at, work; // at, work: in points
  double scale = 1;
  bool primary = false;
  std::wstring device;
};
// All of them, where Electron puts them: the main one at 0,0, the others against each other as they are in pixels.
const std::vector<Screen> &screens(bool again = false);
const Screen &screenAt(POINT px);
const Screen &screenFor(const Rect &points); // the one with most of it, else the nearest
POINT toPoints(POINT px);
Rect toPoints(const RECT &px);
RECT toPixels(const Rect &points);

std::string un64(const std::string &s);
std::string to64(const void *p, size_t n);

// Pictures (picture.cpp), over Windows' imaging. Straight alpha, B G R A.
struct Picture {
  int w = 0, h = 0;
  std::string px;
  explicit operator bool() const { return w > 0 && h > 0; }
};
Picture picture(const std::string &encoded);
Picture pictureFile(const std::string &path);
Picture scaled(const Picture &p, int w, int h);
Picture fromIcon(HICON i);
Picture fromBitmap(HBITMAP b); // its alpha multiplied in, as the shell's thumbnails are
std::string encoded(const Picture &p, bool jpeg = false, int quality = 80);
HICON icon(const Picture &p, int size);  // the caller destroys it
HBITMAP bitmap(const Picture &p, int size); // for a menu; the caller deletes it

class Window;
class ShelfWindow;

class Shell {
public:
  Engine *engine = nullptr;
  std::string name = "TwinDesk", dataDir, id; // id: Windows' name for the app (AppUserModelID)
  std::string how = "system"; // light, dark, system
  HWND hidden = nullptr; // hears what Windows tells top-level windows

  void on(const Json &m);
  void event(Json m) { engine->event(std::move(m)); }
  void post(std::function<void()> fn) const; // from any thread
  Window *window(const Json &which) const;
  HWND hwnd(const Json &which) const;
  bool dark() const;
  int code = 0;

  bool unseen = false; // every window is left out of screen shares
  std::map<int, std::unique_ptr<Window>> windows;
  std::map<int, std::shared_ptr<ShelfWindow>> shelves; // File Shelf
  Json again; // start this once the engine has ended

private:
  void answer(const Json &m, Json v);
};

// system.cpp: the clipboard, menus, tray, notifications, dialogs, displays …
class System {
public:
  explicit System(Shell &s);
  ~System();
  bool on(const std::string &op, const Json &m, Json &out, bool &answered); // false: not one of its own
  bool said(UINT msg, WPARAM w, LPARAM l, LRESULT &r); // to Shell::hidden

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

// toast.cpp: Windows' notifications. `said` on the main thread: show, click, action (n), reply (text), close, failed (why).
class Toasts {
public:
  using Said = std::function<void(int id, const char *what, int n, const std::string &text)>;
  Toasts(Shell &s, Said said);
  ~Toasts();
  void show(const Json &m);
  void close(int id);

private:
  struct Data;
  std::shared_ptr<Data> d_;
};

} // namespace td
