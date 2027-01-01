// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's screen into TdStream, and out of it into a window. One implementation per system
// (mac/, later windows/ and linux/), each on the system's own capture, encoder and decoder.
#pragma once
#include "hands.h"
#include "gate.h"
#include "tdstream.h"
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace td {

class Json;

// µs on the clock the stamps use.
uint64_t clockUs();

class Grab; // Linux' (linux/grab.h)

struct ShareOptions {
  uint32_t display = 0; // the system's id; 0: the main one
  int width = 0, height = 0; // 0: as the display is
  int fps = 60;
  bool h265 = true; // where it's in hardware; else H.264
  bool cursor = true;
  // Windows: the monitor there. X11: the part of the screen (0 wide: all of it). Wayland: the portal's stream (fd -1: PipeWire's own).
  int x = 0, y = 0, w = 0, h = 0;
  int pipewireFd = -1;
  uint32_t pipewireNode = 0;
  std::string portal, picked; // … or where to ask for it, and which (linux/portal.h)
  // An app's window instead: by the system's number for it, or pictures from elsewhere (KDE's: linux/kde.h). As large as the
  // window is, up to width × height, and it follows it.
  uint64_t window = 0;
  std::shared_ptr<Grab> grab;
  bool follow = false;
  std::string capture; // Windows, a monitor: wgc, dda, else as it goes best
  bool colors = false; // every pixel its own colour (4:4:4) where the viewer says it can show that: coloured text is sharp then
};

struct ShareStats {
  uint64_t captured = 0, encoded = 0, left = 0; // left: the line or the encoder was busy, a newer one came
  double encodeMs = 0;                           // the last one
  bool hardware = false;
  uint8_t codec = 0;
  int width = 0, height = 0; // a window's, which has its own
  const char *how = ""; // Windows: what it's captured with
  uint64_t failed = 0, newestAt = 0, sentAt = 0; // the Mac: given to the encoder and nothing came; when the newest was captured, and the newest that went
};

class Share {
public:
  virtual ~Share() = default;
  virtual ShareStats stats() const = 0;
  // Starts on its own; error() is empty while it's well.
  virtual std::string error() const = 0;
  // Another size from the next picture on (a phone that zooms in).
  virtual void size(int, int) {}
  // The viewer shows 4:4:4 too. Linux; elsewhere it stays 4:2:0.
  virtual void colors() {}
  // An app window's invisible border (GTK's shadow), cut off from the next picture on.
  virtual void inset(int /*left*/, int /*right*/, int /*top*/, int /*bottom*/) {}
  static std::unique_ptr<Share> start(To to, const ShareOptions &);
  static bool h265(); // is there an encoder in hardware for it?
};

// A decoded picture in memory: Y, and U and V of half its size. cStep: bytes from one U to the next (2: they lie beside V).
struct Pixels {
  const uint8_t *y = nullptr, *u = nullptr, *v = nullptr;
  int yStride = 0, cStride = 0, cStep = 1, w = 0, h = 0;
  bool bt709 = false; // else BT.601; limited range
};

struct Rect4 {
  int x = 0, y = 0, w = 0, h = 0;
  bool operator==(const Rect4 &o) const { return x == o.x && y == o.y && w == o.w && h == o.h; }
};

class View {
public:
  virtual ~View() = default;
  // A frame from TdStream's callback. False: not decodable (a key frame is needed).
  virtual bool frame(const uint8_t *data, size_t len, uint32_t captureUs) = 0;
  // After each picture is decoded: its capture stamp and size. On the decoder's thread.
  std::function<void(uint32_t captureUs, int w, int h)> decoded;
  struct How { const char *decoder = ""; bool hardware = false; double ms = 0; }; // how it decodes, and how long a picture takes
  virtual How how() { return {}; }
  // Each picture itself, there for the length of the call. Set before the first frame; without a window only.
  std::function<void(const Pixels &)> pixels;
  // No picture any more: an empty window, and the next frame has to be a key frame.
  virtual void clear() {}
  // What happens to the window, on any thread; what it is now is said at once. "shown" (it's there), "failed" (it can't
  // be), "minimized", "restored", "closed" (its button; it stays until this is gone).
  virtual void onWindow(std::function<void(const char *)>) {}
  virtual void title(const std::string &) {}
  virtual void front() {} // shows it too
  virtual void full(bool) {} // fills the monitor
  virtual void top(bool) {} // stays over the others
  // The mouse and keys over it (hands.h), said on the window's thread, while input(true). F11 fills the monitor and stays here.
  virtual void onHand(std::function<void(const Hand &)>) {}
  virtual void input(bool) {}
  // window false: only decodes. hidden: not there until front().
  // An app's window from the other computer: there with place(), as large as it's told, every key goes there, our pointer stays. A menu
  // of one has no frame, never has the keys and lies over everything.
  enum Kind { Screen, App, Menu };
  struct Place { // in the system's pixels
    int x = 0, y = 0, w = 0, h = 0; // the picture's part of the window
    int left = 0, top = 0, right = 0, bottom = 0; // the frame around it
    bool min = false, last = false; // last: the hand let go of its edge
    uint64_t window = 0; // the system's number
  };
  // These four for the last two kinds. x, y: the frame's corner, or a menu's; first: it opens there, else only its size changes (a menu moves too).
  virtual void place(int /*x*/, int /*y*/, int /*w*/, int /*h*/, bool /*first*/) {}
  virtual void most(int /*w*/, int /*h*/) {} // no larger than this inside
  virtual void icon(int /*w*/, int /*h*/, const std::string & /*bgra*/, const std::string & /*app*/) {} // app: what groups it on a taskbar
  virtual void onPlace(std::function<void(const Place &)>) {}
  // Apps cut out of the shown screen (a Mac's on Windows and Linux): a window for each, there as long as its number is in the list. It's
  // made hidden and says "made" where it came up; dress() then shows it. Its mouse and keys are onHand's,
  // placed in the whole picture, while input(true). "closed": by its button; it's gone.
  struct Cut {
    int64_t wid = 0;
    double x = 0, y = 0, w = 0, h = 0; // of the picture, 0 to 1
    std::string title;
  };
  struct Room { // a point in the middle of it, in the system's pixels or (Wayland) points
    double x = 0, y = 0;
    bool pixels = true;
  };
  virtual void cuts(const std::vector<Cut> &) {}
  virtual void dress(int64_t /*wid*/, double /*w*/, double /*h*/, double /*aspect*/) {} // its inside, counted so, and no larger
  struct Look { // app: what groups it on a taskbar; Windows: what starts it from there, its name and its .ico
    int w = 0, h = 0;
    std::string bgra, app, start, name, ico;
  };
  virtual void look(int64_t /*wid*/, const Look &) {}
  virtual void onCut(std::function<void(int64_t wid, const char *what, const Room &)>) {} // "made", "focus", "closed"
  virtual void hide() {} // until front()
  // A shown screen's window: what lies over the picture (overlay.h). Its buttons, F9 ("numbers") and files dropped on it are said, on the
  // window's thread; Full screen and Keep on top are its own.
  virtual void over(const Json & /*look*/) {}
  virtual void generate(bool /*on*/) {} // frame generation (framegen.h), where the graphics card can
  virtual void onPress(std::function<void(const std::string &id)>) {}
  virtual void onDrop(std::function<void(const std::vector<std::string> &paths, double x, double y)>) {} // in the picture, 0 to 1; -1: beside it
  struct At { Rect4 now, normal; bool full = false; }; // in the system's pixels; normal: not maximized nor full
  virtual void onAt(std::function<void(const At &)>) {} // where it is, at first and when that changes
  virtual void cell(int /*x*/, int /*y*/, int /*n*/, int /*of*/) {} // it fills its part of the monitor that has x, y
  static std::unique_ptr<View> make(bool window, const std::string &title, bool hidden = false, Kind kind = Screen, const Rect4 &at = {});
};

// This computer's monitors, the main one first. id: ShareOptions::display on a Mac, else the part of the screen it is.
struct Monitor {
  std::string id, label;
  double x = 0, y = 0, w = 0, h = 0, scale = 1, hz = 0; // as Electron's screen module counts them
  bool internal = false;
};
std::vector<Monitor> monitors();

// The program's main thread: fn for each line of stdin and `tick` ten times a second, until stdin ends or `end` says so.
void prepareProgram(); // before any of the others
void runProgram(std::function<void(const std::string &)> line, std::function<void()> tick, const std::function<bool()> &end);

} // namespace td
