// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "shelfwindow.h"
#include "window.h"
#include <algorithm>
#include <mutex>
#include <cmath>
#include <commctrl.h>
#include <dpapi.h>
#include <psapi.h>
#include <propkey.h>
#include <propvarutil.h>
#include <set>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <tlhelp32.h>
#include <wtsapi32.h>

namespace td {

// ---- displays ----

Json json(const Rect &r) { return {{"x", r.x}, {"y", r.y}, {"width", r.width}, {"height", r.height}}; }

static int round_(double d) { return int(std::lround(d)); }
static int up(double d) { return int(std::ceil(d - 1e-6)); }

const std::vector<Screen> &screens(bool again) {
  static std::vector<Screen> all;
  if (!again && !all.empty()) return all;
  std::vector<Screen> l;
  EnumDisplayMonitors(nullptr, nullptr, [](HMONITOR m, HDC, RECT *, LPARAM p) -> BOOL {
    MONITORINFOEXW i{};
    i.cbSize = sizeof i;
    if (!GetMonitorInfoW(m, &i)) return TRUE;
    UINT dx = 96, dy = 96;
    using Dpi = HRESULT(WINAPI *)(HMONITOR, int, UINT *, UINT *);
    static const Dpi dpi = reinterpret_cast<Dpi>(reinterpret_cast<void *>(GetProcAddress(LoadLibraryW(L"shcore.dll"), "GetDpiForMonitor")));
    if (dpi) dpi(m, 0, &dx, &dy);
    const auto rect = [](const RECT &r) { return Rect{int(r.left), int(r.top), int(r.right - r.left), int(r.bottom - r.top)}; };
    Screen s;
    s.monitor = m, s.px = rect(i.rcMonitor), s.workPx = rect(i.rcWork), s.scale = dx / 96.0, s.primary = i.dwFlags & MONITORINFOF_PRIMARY, s.device = i.szDevice;
    reinterpret_cast<std::vector<Screen> *>(p)->push_back(s);
    return TRUE;
  }, reinterpret_cast<LPARAM>(&l));
  if (l.empty()) { // no display just now
    if (all.empty()) l.push_back({nullptr, {0, 0, 1024, 768}, {0, 0, 1024, 768}, {}, {}, 1, true, L""});
    else return all;
  }
  std::stable_sort(l.begin(), l.end(), [](const Screen &a, const Screen &b) { return a.primary > b.primary; });
  std::vector<bool> put(l.size());
  for (size_t k = 0; k < l.size(); k++) l[k].at.width = up(l[k].px.width / l[k].scale), l[k].at.height = up(l[k].px.height / l[k].scale);
  l[0].at.x = l[0].at.y = 0, put[0] = true;
  // Each beside one that has its place already: against the same edge, as far along it as the other's points say.
  const auto beside = [](const Screen &a, Screen &b) {
    const int ar = a.px.x + a.px.width, ab = a.px.y + a.px.height, br = b.px.x + b.px.width, bb = b.px.y + b.px.height;
    const bool overY = b.px.y < ab && bb > a.px.y, overX = b.px.x < ar && br > a.px.x;
    if (overY && (b.px.x == ar || br == a.px.x)) {
      b.at.x = b.px.x == ar ? a.at.x + a.at.width : a.at.x - b.at.width;
      b.at.y = bb == ab && b.px.y != a.px.y ? a.at.y + a.at.height - b.at.height : a.at.y + round_((b.px.y - a.px.y) / a.scale);
    } else if (overX && (b.px.y == ab || bb == a.px.y)) {
      b.at.y = b.px.y == ab ? a.at.y + a.at.height : a.at.y - b.at.height;
      b.at.x = br == ar && b.px.x != a.px.x ? a.at.x + a.at.width - b.at.width : a.at.x + round_((b.px.x - a.px.x) / a.scale);
    } else return false;
    return true;
  };
  for (bool more = true; more;) {
    more = false;
    for (size_t k = 0; k < l.size(); k++)
      for (size_t n = 0; n < l.size() && !put[k]; n++)
        if (put[n] && beside(l[n], l[k])) put[k] = more = true;
  }
  for (size_t k = 0; k < l.size(); k++) {
    Screen &s = l[k];
    if (!put[k]) s.at.x = round_(s.px.x / s.scale), s.at.y = round_(s.px.y / s.scale); // by a corner
    s.work = {s.at.x + round_((s.workPx.x - s.px.x) / s.scale), s.at.y + round_((s.workPx.y - s.px.y) / s.scale), up(s.workPx.width / s.scale), up(s.workPx.height / s.scale)};
  }
  all = std::move(l);
  return all;
}

static double away(double x, double y, const Rect &r) {
  const double dx = std::max({r.x - x, 0.0, x - (r.x + r.width - 1)}), dy = std::max({r.y - y, 0.0, y - (r.y + r.height - 1)});
  return dx * dx + dy * dy;
}
const Screen &screenAt(POINT p) {
  const auto &l = screens();
  return *std::min_element(l.begin(), l.end(), [&](const Screen &a, const Screen &b) { return away(p.x, p.y, a.px) < away(p.x, p.y, b.px); });
}
const Screen &screenFor(const Rect &r) {
  const auto &l = screens();
  const auto part = [&](const Rect &d) { return std::max(0.0, double(std::min(r.x + r.width, d.x + d.width)) - std::max(r.x, d.x)) * std::max(0.0, double(std::min(r.y + r.height, d.y + d.height)) - std::max(r.y, d.y)); };
  const auto most = std::max_element(l.begin(), l.end(), [&](const Screen &a, const Screen &b) { return part(a.at) < part(b.at); });
  if (part(most->at) > 0) return *most;
  const double x = r.x + r.width / 2.0, y = r.y + r.height / 2.0;
  return *std::min_element(l.begin(), l.end(), [&](const Screen &a, const Screen &b) { return away(x, y, a.at) < away(x, y, b.at); });
}
POINT toPoints(POINT p) {
  const Screen &s = screenAt(p);
  return {s.at.x + LONG(std::floor((p.x - s.px.x) / s.scale)), s.at.y + LONG(std::floor((p.y - s.px.y) / s.scale))};
}
Rect toPoints(const RECT &r) {
  const HMONITOR m = MonitorFromRect(&r, MONITOR_DEFAULTTONEAREST);
  const auto &l = screens();
  const auto x = std::find_if(l.begin(), l.end(), [&](const Screen &s) { return s.monitor == m; });
  const Screen &s = x == l.end() ? l[0] : *x;
  return {s.at.x + round_((r.left - s.px.x) / s.scale), s.at.y + round_((r.top - s.px.y) / s.scale), round_((r.right - r.left) / s.scale), round_((r.bottom - r.top) / s.scale)};
}
RECT toPixels(const Rect &r) {
  const Screen &s = screenFor(r);
  const LONG x = s.px.x + round_((r.x - s.at.x) * s.scale), y = s.px.y + round_((r.y - s.at.y) * s.scale);
  return {x, y, x + round_(r.width * s.scale), y + round_(r.height * s.scale)};
}

// ---- the registry ----

static DWORD number(HKEY root, const wchar_t *key, const wchar_t *name, DWORD other) {
  DWORD v = 0, n = sizeof v;
  return RegGetValueW(root, key, name, RRF_RT_REG_DWORD, nullptr, &v, &n) ? other : v;
}
static std::string words(HKEY root, const std::wstring &key, const std::wstring &name) {
  wchar_t b[4096];
  DWORD n = sizeof b;
  return RegGetValueW(root, key.c_str(), name.c_str(), RRF_RT_REG_SZ, nullptr, b, &n) ? "" : narrow(b);
}
constexpr wchar_t kLook[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", kRun[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";

bool Shell::dark() const { return how == "system" ? !number(HKEY_CURRENT_USER, kLook, L"AppsUseLightTheme", 1) : how == "dark"; }

constexpr UINT kTray = WM_APP + 2;
constexpr UINT_PTR kSoon = 1, kDevices = 2;
constexpr ULONG_PTR kSecond = 0x54445348; // what another TwinDesk sends us

struct System::Data {
  Shell &shell;
  Toasts toasts;
  struct Tray {
    HICON icon = nullptr;
    std::wstring tip;
    Json menu;
    ~Tray() { if (icon) DestroyIcon(icon); }
  };
  std::map<int, std::unique_ptr<Tray>> trays;
  std::map<std::string, int> keys; // the accelerator, its number here
  int keyIds = 0;
  std::map<int, bool> awake; // each, and whether the display too
  HANDLE lock = nullptr;
  std::string shown;
  const UINT taskbarBack = RegisterWindowMessageW(L"TaskbarCreated");
  int open = 0; // menus

  explicit Data(Shell &s) : shell(s), toasts(s, [this](int id, const char *what, int n, const std::string &text) {
    Json m{{"e", "note"}, {"id", id}, {"what", what}};
    if (*what == 'a') m.set("index", n);
    else if (*what == 'r') m.set("text", text);
    else if (*what == 'f') m.set("why", text);
    shell.event(m);
  }) {}

  // Off the main thread: what can take a while or asks the person. fn's answer goes to the engine.
  struct Failed { std::string why; };
  void away_(const Json &id, std::function<Json()> fn) const {
    std::thread([shell = &shell, engine = shell.engine, id, fn = std::move(fn)] {
      Json v;
      std::string why;
      OleInitialize(nullptr); // the shell's own parts want a thread of this kind
      try { v = fn(); } catch (const Failed &f) { why = f.why; }
      OleUninitialize();
      shell->post([engine, id, v = std::move(v), why = std::move(why)] { why.empty() ? engine->result(id, v) : engine->failed(id, why); });
    }).detach();
  }

  Json displays() const {
    Json all = Json::List{};
    std::map<std::wstring, std::pair<std::string, bool>> names; // by \\.\DISPLAY1: its own name, built in
    UINT32 np = 0, nm = 0;
    if (!GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &np, &nm)) {
      std::vector<DISPLAYCONFIG_PATH_INFO> paths(np);
      std::vector<DISPLAYCONFIG_MODE_INFO> modes(nm);
      if (!QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &np, paths.data(), &nm, modes.data(), nullptr))
        for (UINT32 k = 0; k < np; k++) {
          DISPLAYCONFIG_SOURCE_DEVICE_NAME s{};
          s.header = {DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME, sizeof s, paths[k].sourceInfo.adapterId, paths[k].sourceInfo.id};
          DISPLAYCONFIG_TARGET_DEVICE_NAME t{};
          t.header = {DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, sizeof t, paths[k].targetInfo.adapterId, paths[k].targetInfo.id};
          if (DisplayConfigGetDeviceInfo(&s.header) || DisplayConfigGetDeviceInfo(&t.header)) continue;
          const auto how = t.outputTechnology;
          names[s.viewGdiDeviceName] = {narrow(t.monitorFriendlyDeviceName), how == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL || how == DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED};
        }
    }
    for (const Screen &s : screens(true)) {
      DISPLAY_DEVICEW d{};
      d.cb = sizeof d;
      EnumDisplayDevicesW(s.device.c_str(), 0, &d, EDD_GET_DEVICE_INTERFACE_NAME);
      const std::wstring who = *d.DeviceID ? d.DeviceID : s.device;
      uint32_t id = 2166136261u; // the same display, the same number
      for (const wchar_t c : who) id = (id ^ uint32_t(c)) * 16777619u;
      DEVMODEW mode{};
      mode.dmSize = sizeof mode;
      EnumDisplaySettingsW(s.device.c_str(), ENUM_CURRENT_SETTINGS, &mode);
      const auto &name = names[s.device];
      all.push(Json{{"id", int(id & 0x7fffffff)}, {"label", name.first}, {"bounds", json(s.at)}, {"workArea", json(s.work)}, {"scaleFactor", s.scale}, {"rotation", int(mode.dmDisplayOrientation) * 90},
                    {"size", Json{{"width", s.at.width}, {"height", s.at.height}}}, {"workAreaSize", Json{{"width", s.work.width}, {"height", s.work.height}}}, {"native", json(s.px)}, {"internal", name.second},
                    {"displayFrequency", int(mode.dmDisplayFrequency)}, {"primary", s.primary}, {"touchSupport", "unknown"}, {"monochrome", false}, {"colorDepth", 24}, {"depthPerComponent", 8}, {"colorSpace", "sRGB"}, {"detected", true}});
    }
    return all;
  }
  void displaysNow() {
    Json l = displays();
    std::string t = l.text();
    if (t != shown) shown = std::move(t), shell.event({{"e", "displays"}, {"list", l}});
  }

  Json theme() const {
    const DWORD c = number(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\DWM", L"AccentColor", 0);
    char accent[16] = "";
    if (c) snprintf(accent, sizeof accent, "%02x%02x%02xff", unsigned(c & 255), unsigned(c >> 8 & 255), unsigned(c >> 16 & 255));
    return {{"dark", !number(HKEY_CURRENT_USER, kLook, L"AppsUseLightTheme", 1)}, {"bar", !number(HKEY_CURRENT_USER, kLook, L"SystemUsesLightTheme", 1)}, {"accent", accent}}; // bar: the taskbar's
  }
  // Windows' own menus, dark or light: nothing public says it, every system app does it so.
  void menusThemed() const {
    static const HMODULE m = LoadLibraryExW(L"uxtheme.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
    using Mode = int(WINAPI *)(int);
    using Flush = void(WINAPI *)();
    if (const auto mode = reinterpret_cast<Mode>(reinterpret_cast<void *>(GetProcAddress(m, MAKEINTRESOURCEA(135))))) mode(shell.how == "system" ? 1 : shell.dark() ? 2 : 3);
    if (const auto flush = reinterpret_cast<Flush>(reinterpret_cast<void *>(GetProcAddress(m, MAKEINTRESOURCEA(136))))) flush();
  }

  // ---- the clipboard ----

  struct Clip { // another app may hold it for a moment
    bool ok = false;
    explicit Clip(HWND w) { for (int k = 0; k < 10 && !(ok = OpenClipboard(w)); k++) Sleep(5); }
    ~Clip() { if (ok) CloseClipboard(); }
  };
  static UINT format(const std::string &name) {
    static const UINT html = RegisterClipboardFormatW(L"HTML Format"), rtf = RegisterClipboardFormatW(L"Rich Text Format"), png = RegisterClipboardFormatW(L"PNG");
    if (name == "text/plain") return CF_UNICODETEXT;
    if (name == "CF_HDROP") return CF_HDROP;
    return name == "text/html" ? html : name == "text/rtf" ? rtf : name == "image/png" ? png : name.empty() ? 0 : RegisterClipboardFormatW(wide(name).c_str());
  }
  static std::string taken(UINT f) {
    const HANDLE h = GetClipboardData(f);
    const void *p = h ? GlobalLock(h) : nullptr;
    if (!p) return "";
    const std::string s(static_cast<const char *>(p), GlobalSize(h));
    GlobalUnlock(h);
    return s;
  }
  static void put(UINT f, const void *p, size_t n) {
    const HGLOBAL h = f ? GlobalAlloc(GMEM_MOVEABLE, std::max<size_t>(1, n)) : nullptr;
    void *to = h ? GlobalLock(h) : nullptr;
    if (to) memcpy(to, p, n), GlobalUnlock(h);
    if (h && (!to || !SetClipboardData(f, h))) GlobalFree(h);
  }
  static std::string htmlOf(const std::string &s) { // between the marks its head points at
    const auto at = [&](const char *k) { const size_t x = s.find(k); return x == std::string::npos ? size_t(0) : size_t(strtoul(s.c_str() + x + strlen(k), nullptr, 10)); };
    const size_t a = at("StartFragment:"), b = at("EndFragment:");
    return a && b >= a && b <= s.size() ? s.substr(a, b - a) : "";
  }
  static std::string htmlFor(const std::string &s) {
    const std::string open = "<html>\r\n<body>\r\n<!--StartFragment-->", close = "<!--EndFragment-->\r\n</body>\r\n</html>";
    const size_t head = 105;
    char h[160];
    snprintf(h, sizeof h, "Version:0.9\r\nStartHTML:%010zu\r\nEndHTML:%010zu\r\nStartFragment:%010zu\r\nEndFragment:%010zu\r\n", head, head + open.size() + s.size() + close.size(), head + open.size(), head + open.size() + s.size());
    return h + open + s + close;
  }
  static Picture copied() {
    if (const Picture p = picture(taken(format("image/png")))) return p;
    // Windows makes this one of every kind of bitmap there is. A file's head before it, and it's a .bmp.
    const std::string d = taken(CF_DIB);
    if (d.size() < sizeof(BITMAPINFOHEADER)) return {};
    BITMAPINFOHEADER i;
    memcpy(&i, d.data(), sizeof i);
    const size_t colours = i.biBitCount <= 8 ? (i.biClrUsed ? i.biClrUsed : size_t(1) << i.biBitCount) : i.biClrUsed;
    BITMAPFILEHEADER f{};
    f.bfType = 0x4d42, f.bfSize = DWORD(sizeof f + d.size());
    f.bfOffBits = DWORD(sizeof f + i.biSize + colours * 4 + (i.biCompression == BI_BITFIELDS && i.biSize == sizeof i ? 12 : 0));
    return picture(std::string(reinterpret_cast<const char *>(&f), sizeof f) + d);
  }
  Json clip(const Json &m) const {
    const std::string &what = m["what"].s();
    Json l = Json::List{};
    if (m["sel"]) return what == "formats" ? l : what == "image" ? Json() : Json(""); // Linux alone has a second one
    const Clip c(shell.hidden);
    if (!c.ok) return what == "formats" ? l : what == "image" ? Json() : Json("");
    if (what == "text") {
      const std::string b = taken(CF_UNICODETEXT);
      std::wstring w(reinterpret_cast<const wchar_t *>(b.data()), b.size() / sizeof(wchar_t));
      return narrow(w.substr(0, w.find(L'\0')));
    }
    if (what == "html") return htmlOf(taken(format("text/html")));
    if (what == "data") {
      const std::string b = taken(format(m["format"].s()));
      return to64(b.data(), b.size());
    }
    if (what == "image") {
      const std::string b = encoded(copied());
      return b.empty() ? Json() : Json(to64(b.data(), b.size()));
    }
    if (what == "formats") {
      std::set<std::string> had;
      for (UINT f = 0; (f = EnumClipboardFormats(f));) {
        std::string name;
        wchar_t w[256];
        if (f == CF_UNICODETEXT || f == CF_TEXT) name = "text/plain";
        else if (f == format("text/html")) name = "text/html";
        else if (f == format("text/rtf")) name = "text/rtf";
        else if (f == format("image/png") || f == CF_DIB || f == CF_DIBV5 || f == CF_BITMAP) name = "image/png";
        else if (f == CF_HDROP) name = "text/uri-list";
        else if (f >= 0xc000 && GetClipboardFormatNameW(f, w, 256)) name = narrow(w);
        if (!name.empty() && had.insert(name).second) l.push(name);
      }
      return l;
    }
    if (what == "clear") return EmptyClipboard(), Json();
    if (what != "write") return {};
    EmptyClipboard();
    if (m["text"].kind() == Json::String) {
      const std::wstring w = wide(m["text"].s());
      put(CF_UNICODETEXT, w.c_str(), (w.size() + 1) * sizeof(wchar_t));
    }
    if (m["html"]) { const std::string h = htmlFor(m["html"].s()); put(format("text/html"), h.c_str(), h.size() + 1); }
    if (const std::string b = un64(m["image"].s()); !b.empty()) {
      put(format("image/png"), b.data(), b.size());
      if (const Picture p = picture(b)) {
        BITMAPV5HEADER h{};
        h.bV5Size = sizeof h, h.bV5Width = p.w, h.bV5Height = p.h, h.bV5Planes = 1, h.bV5BitCount = 32, h.bV5Compression = BI_BITFIELDS, h.bV5SizeImage = DWORD(p.px.size());
        h.bV5RedMask = 0xff0000, h.bV5GreenMask = 0xff00, h.bV5BlueMask = 0xff, h.bV5AlphaMask = 0xff000000, h.bV5CSType = LCS_sRGB, h.bV5Intent = LCS_GM_IMAGES;
        std::string d(reinterpret_cast<const char *>(&h), sizeof h);
        for (int y = p.h; y-- > 0;) d.append(p.px, size_t(y) * size_t(p.w) * 4, size_t(p.w) * 4);
        put(CF_DIBV5, d.data(), d.size());
      }
    }
    for (const Json &d : m["data"].list()) { const std::string b = un64(d.at(1).s()); put(format(d.at(0).s()), b.data(), b.size()); }
    return {};
  }

  // A picture of each display, in their order; they stay here, as `image` with {shot: its number}, until `off`.
  struct Shots {
    std::mutex lock;
    std::vector<std::shared_ptr<const Picture>> all;
  };
  const std::shared_ptr<Shots> shots = std::make_shared<Shots>();
  static Json shoot(const std::vector<Screen> &l, Shots &keep) {
    std::vector<std::shared_ptr<const Picture>> all;
    Json sizes = Json::List{};
    const HDC from = GetDC(nullptr), to = CreateCompatibleDC(from);
    for (const Screen &s : l) {
      const auto p = std::make_shared<Picture>();
      const int w = s.px.width, h = s.px.height;
      BITMAPINFO b{};
      b.bmiHeader.biSize = sizeof b.bmiHeader, b.bmiHeader.biWidth = w, b.bmiHeader.biHeight = -h, b.bmiHeader.biPlanes = 1, b.bmiHeader.biBitCount = 32;
      void *bits = nullptr;
      if (const HBITMAP m = CreateDIBSection(from, &b, DIB_RGB_COLORS, &bits, nullptr, 0)) {
        const HGDIOBJ was = SelectObject(to, m);
        if (BitBlt(to, 0, 0, w, h, from, s.px.x, s.px.y, SRCCOPY | CAPTUREBLT)) {
          GdiFlush();
          p->w = w, p->h = h, p->px.assign(static_cast<const char *>(bits), size_t(w) * size_t(h) * 4);
          for (size_t k = 3; k < p->px.size(); k += 4) p->px[k] = '\xff';
        }
        SelectObject(to, was), DeleteObject(m);
      }
      sizes.push(Json{{"w", p->w}, {"h", p->h}}), all.push_back(p);
    }
    DeleteDC(to), ReleaseDC(nullptr, from);
    const std::lock_guard<std::mutex> g(keep.lock);
    keep.all = std::move(all);
    return sizes;
  }
  static Json imageOf(const Json &m, Shots &of) {
    std::shared_ptr<const Picture> p;
    {
      const std::lock_guard<std::mutex> g(of.lock);
      const size_t n = size_t(m["shot"].i() - 1);
      if (n < of.all.size()) p = of.all[n];
    }
    return p ? image(m, p.get()) : Json();
  }

  static Json image(const Json &m, const Picture *shot = nullptr) {
    Picture p;
    if (shot) p = *shot;
    else if (m["raw"]) {
      p = {m["w"].i(), m["h"].i(), un64(m["raw"].s())};
      if (p.w < 1 || p.h < 1 || p.px.size() < size_t(p.w) * size_t(p.h) * 4) return {};
      p.px.resize(size_t(p.w) * size_t(p.h) * 4);
    } else p = m["path"] ? pictureFile(m["path"].s()) : picture(un64(m["data"].s()));
    for (const Json &o : m["ops"].list()) {
      if (!p) return {};
      if (const Json &r = o["resize"]) p = scaled(p, r.at(0).i(), r.at(1).i());
      else if (const Json &c = o["crop"]) {
        const int x = c.at(0).i(), y = c.at(1).i(), w = std::min(p.w - x, c.at(2).i()), h = std::min(p.h - y, c.at(3).i());
        if (x < 0 || y < 0 || w < 1 || h < 1) return {};
        Picture part{w, h, {}};
        for (int k = 0; k < h; k++) part.px.append(p.px, size_t((y + k) * p.w + x) * 4, size_t(w) * 4);
        p = std::move(part);
      }
    }
    if (!p) return {};
    const std::string &out = m["out"].s();
    if (out == "size") return {{"w", p.w}, {"h", p.h}};
    const std::string b = out == "png" ? encoded(p) : out == "jpeg" ? encoded(p, true, m["quality"].i(80)) : p.px;
    return to64(b.data(), b.size());
  }

  // ---- menus and the tray ----

  struct Pictures {
    std::vector<HBITMAP> all;
    ~Pictures() { for (HBITMAP b : all) DeleteObject(b); }
  };
  static HMENU menu(const Json &items, Pictures &pictures) {
    const HMENU h = CreatePopupMenu();
    UINT n = 0;
    for (const Json &i : items.list()) {
      const std::string &type = i["type"].s();
      std::wstring label = wide(i["label"].s());
      if (i["key"]) label += L"\t" + wide(i["key"].s());
      MENUITEMINFOW x{};
      x.cbSize = sizeof x, x.fMask = MIIM_FTYPE | MIIM_ID | MIIM_STATE | MIIM_STRING;
      x.wID = UINT(i["id"].i()), x.fState = (i["enabled"] ? MFS_ENABLED : MFS_DISABLED) | (i["checked"] ? MFS_CHECKED : 0u), x.dwTypeData = label.data();
      if (type == "separator") x.fMask = MIIM_FTYPE, x.fType = MFT_SEPARATOR;
      if (type == "radio") x.fType = MFT_RADIOCHECK;
      if (type == "submenu") x.fMask |= MIIM_SUBMENU, x.hSubMenu = menu(i["items"], pictures);
      if (const Picture p = picture(un64(i["icon"].s()))) {
        const int size = GetSystemMetrics(SM_CXSMICON);
        pictures.all.push_back(x.hbmpItem = bitmap(p, size)), x.fMask |= MIIM_BITMAP;
      }
      InsertMenuItemW(h, n++, TRUE, &x);
    }
    return h;
  }
  // The item picked, or 0. Messages go on meanwhile.
  int pick(const Json &items, HWND owner, POINT at) {
    Pictures pictures;
    const HMENU h = menu(items, pictures);
    if (!owner) owner = shell.hidden, SetForegroundWindow(owner); // else it stays when the person clicks elsewhere
    open++;
    const int id = TrackPopupMenuEx(h, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, at.x, at.y, owner, nullptr);
    open--;
    if (owner == shell.hidden) PostMessageW(owner, WM_NULL, 0, 0);
    DestroyMenu(h);
    return id;
  }
  void icon(int id, DWORD how) const {
    const Tray &t = *trays.at(id);
    NOTIFYICONDATAW n{};
    n.cbSize = sizeof n, n.hWnd = shell.hidden, n.uID = UINT(id), n.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP, n.uCallbackMessage = kTray, n.hIcon = t.icon;
    wcsncpy(n.szTip, t.tip.c_str(), 127);
    if (!Shell_NotifyIconW(how, &n) && how == NIM_MODIFY) Shell_NotifyIconW(NIM_ADD, &n);
  }
  Json trayAt(int id) const {
    NOTIFYICONIDENTIFIER i{};
    i.cbSize = sizeof i, i.hWnd = shell.hidden, i.uID = UINT(id);
    RECT r{};
    return FAILED(Shell_NotifyIconGetRect(&i, &r)) ? Json() : json(toPoints(r));
  }
  void trayed(int id, UINT what) {
    const auto x = trays.find(id);
    if (x == trays.end()) return;
    if (what == WM_RBUTTONUP && !x->second->menu.list().empty()) {
      POINT p;
      GetCursorPos(&p);
      if (const int item = pick(Json(x->second->menu), nullptr, p)) shell.event({{"e", "tray"}, {"id", id}, {"item", item}});
      return;
    }
    const char *name = what == WM_LBUTTONUP ? "click" : what == WM_RBUTTONUP ? "right-click" : what == WM_MBUTTONUP ? "middle-click" : what == WM_LBUTTONDBLCLK ? "double-click" : nullptr;
    if (!name) return;
    POINT p;
    GetCursorPos(&p), p = toPoints(p);
    const Json at = trayAt(id);
    shell.event({{"e", "tray"}, {"id", id}, {"what", name}, {"bounds", at ? at : json({})}, {"at", Json{{"x", int(p.x)}, {"y", int(p.y)}}}});
  }

  // ---- dialogs ----

  static ComPtr<IShellItem> item(const std::string &path) {
    ComPtr<IShellItem> i;
    SHCreateItemFromParsingName(wide(path).c_str(), nullptr, IID_PPV_ARGS(&i));
    return i;
  }
  static std::string pathOf(IShellItem *i) {
    wchar_t *w = nullptr;
    if (FAILED(i->GetDisplayName(SIGDN_FILESYSPATH, &w))) return "";
    const std::string s = narrow(w);
    CoTaskMemFree(w);
    return s;
  }
  static Json dialog(const Json &m, HWND owner) {
    const bool save = m["kind"].is("save");
    bool folder = false, many = false;
    for (const Json &p : m["props"].list()) folder |= p.is("openDirectory"), many |= p.is("multiSelections");
    ComPtr<IFileDialog> d;
    Json l = Json::List{};
    if (FAILED(CoCreateInstance(save ? CLSID_FileSaveDialog : CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&d)))) return l;
    FILEOPENDIALOGOPTIONS o = 0;
    d->GetOptions(&o);
    o |= FOS_FORCEFILESYSTEM | FOS_NOCHANGEDIR;
    if (folder && !save) o |= FOS_PICKFOLDERS;
    if (many) o |= FOS_ALLOWMULTISELECT;
    d->SetOptions(o);
    if (m["title"]) d->SetTitle(wide(m["title"].s()).c_str());
    if (m["button"]) d->SetOkButtonLabel(wide(m["button"].s()).c_str());
    if (const std::string &at = m["at"].s(); !at.empty()) {
      const DWORD a = GetFileAttributesW(wide(at).c_str());
      const size_t cut = at.find_last_of("\\/");
      const bool dir = a != INVALID_FILE_ATTRIBUTES && a & FILE_ATTRIBUTE_DIRECTORY;
      if (const auto i = dir ? item(at) : cut == std::string::npos ? nullptr : item(at.substr(0, cut))) d->SetFolder(i.Get());
      if (!dir) d->SetFileName(wide(at.substr(cut == std::string::npos ? 0 : cut + 1)).c_str());
    }
    std::vector<std::pair<std::wstring, std::wstring>> texts;
    std::wstring first;
    for (const Json &f : m["filters"].list()) {
      std::wstring p;
      for (const Json &e : f["extensions"].list()) {
        p += (p.empty() ? L"" : L";") + (e.is("*") ? std::wstring(L"*.*") : L"*." + wide(e.s()));
        if (first.empty() && !e.is("*")) first = wide(e.s());
      }
      texts.emplace_back(wide(f["name"].s()), p);
    }
    std::vector<COMDLG_FILTERSPEC> filters;
    for (const auto &t : texts) filters.push_back({t.first.c_str(), t.second.c_str()});
    if (!filters.empty() && !(o & FOS_PICKFOLDERS)) d->SetFileTypes(UINT(filters.size()), filters.data());
    if (save && !first.empty()) d->SetDefaultExtension(first.c_str());
    if (FAILED(d->Show(owner))) return l;
    ComPtr<IFileOpenDialog> open;
    ComPtr<IShellItemArray> all;
    ComPtr<IShellItem> one;
    DWORD n = 0;
    if (!save && SUCCEEDED(d.As(&open)) && SUCCEEDED(open->GetResults(&all))) {
      all->GetCount(&n);
      for (DWORD k = 0; k < n; k++) if (one.Reset(); SUCCEEDED(all->GetItemAt(k, &one))) l.push(pathOf(one.Get()));
    } else if (SUCCEEDED(d->GetResult(&one))) l.push(pathOf(one.Get()));
    return l;
  }
  static Json message(const Json &m, HWND owner, const std::string &app) {
    std::vector<std::wstring> texts;
    std::vector<TASKDIALOG_BUTTON> buttons;
    for (const Json &b : m["buttons"].list()) texts.push_back(wide(b.s()));
    for (size_t k = 0; k < texts.size(); k++) buttons.push_back({int(100 + k), texts[k].c_str()});
    const std::wstring title = wide(m["title"] ? m["title"].s() : app), head = wide(m["message"].s()), text = wide(m["detail"].s()), check = wide(m["check"].s());
    const std::string &t = m["type"].s();
    TASKDIALOGCONFIG c{};
    c.cbSize = sizeof c, c.hwndParent = owner, c.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW | TDF_SIZE_TO_CONTENT;
    if (m["checked"]) c.dwFlags |= TDF_VERIFICATION_FLAG_CHECKED;
    c.pszWindowTitle = title.c_str(), c.cButtons = UINT(buttons.size()), c.pButtons = buttons.data(), c.nDefaultButton = 100 + m["def"].i();
    c.pszMainIcon = t == "error" ? TD_ERROR_ICON : t == "warning" ? TD_WARNING_ICON : t == "info" || t == "question" ? TD_INFORMATION_ICON : nullptr;
    // As Electron: a question alone is ordinary text.
    (text.empty() ? c.pszContent : c.pszMainInstruction) = head.c_str();
    if (!text.empty()) c.pszContent = text.c_str();
    if (!check.empty()) c.pszVerificationText = check.c_str();
    int button = 0;
    BOOL checked = FALSE;
    TaskDialogIndirect(&c, &button, nullptr, &checked);
    const int n = int(buttons.size()), cancel = m["cancel"].i(-1) >= 0 ? m["cancel"].i() : n == 1 ? 0 : n - 1;
    return Json{{"button", button >= 100 ? button - 100 : cancel}, {"checked", checked != FALSE}};
  }

  static Json start(const Json &m) {
    const std::wstring what = wide(m["path"] ? m["path"].s() : m["url"].s());
    if (m["path"] && GetFileAttributesW(what.c_str()) == INVALID_FILE_ATTRIBUTES) throw Failed{"Path does not exist"};
    SHELLEXECUTEINFOW x{};
    x.cbSize = sizeof x, x.fMask = SEE_MASK_FLAG_NO_UI | SEE_MASK_NOASYNC, x.lpFile = what.c_str(), x.nShow = SW_SHOWNORMAL;
    if (!ShellExecuteExW(&x)) throw Failed{"Windows couldn't open it (" + std::to_string(GetLastError()) + ")"};
    return true;
  }
  static Json trash(const std::string &path) {
    ComPtr<IFileOperation> o;
    const auto i = item(path);
    BOOL stopped = FALSE;
    if (!i || FAILED(CoCreateInstance(CLSID_FileOperation, nullptr, CLSCTX_ALL, IID_PPV_ARGS(&o))) ||
        FAILED(o->SetOperationFlags(FOF_NO_UI | FOF_ALLOWUNDO | 0x00080000 /* FOFX_RECYCLEONDELETE */ | 0x20000000 /* FOFX_ADDUNDORECORD */)) || FAILED(o->DeleteItem(i.Get(), nullptr)) || FAILED(o->PerformOperations()) || (o->GetAnyOperationsAborted(&stopped), stopped))
      throw Failed{"Failed to move item to trash"};
    return true;
  }
  static Json thumb(const std::string &path, int w, int h) {
    ComPtr<IShellItemImageFactory> f;
    HBITMAP b = nullptr;
    const auto i = item(path);
    if (!i || FAILED(i.As(&f)) || FAILED(f->GetImage({w, h}, SIIGBF_RESIZETOFIT, &b))) throw Failed{"no picture"};
    const std::string s = encoded(fromBitmap(b));
    DeleteObject(b);
    if (s.empty()) throw Failed{"no picture"};
    return to64(s.data(), s.size());
  }
  static Json fileIcon(const std::string &path) {
    SHFILEINFOW i{};
    if (!SHGetFileInfoW(wide(path).c_str(), 0, &i, sizeof i, SHGFI_ICON | SHGFI_LARGEICON)) throw Failed{"no picture"};
    const std::string s = encoded(fromIcon(i.hIcon));
    DestroyIcon(i.hIcon);
    return to64(s.data(), s.size());
  }
  static Json link(const Json &m) {
    ComPtr<IShellLinkW> l;
    ComPtr<IPersistFile> f;
    ComPtr<IPropertyStore> p;
    const std::wstring path = wide(m["path"].s());
    const bool there = GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES;
    if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&l))) || FAILED(l.As(&f)) || FAILED(l.As(&p))) return false;
    if (m["op"].is("read")) {
      if (FAILED(f->Load(path.c_str(), STGM_READ))) return {};
      wchar_t target[MAX_PATH] = L"", args[1024] = L"", cwd[MAX_PATH] = L"", about[1024] = L"", icon[MAX_PATH] = L"";
      int n = 0;
      l->GetPath(target, MAX_PATH, nullptr, 0), l->GetArguments(args, 1024), l->GetWorkingDirectory(cwd, MAX_PATH), l->GetDescription(about, 1024), l->GetIconLocation(icon, MAX_PATH, &n);
      PROPVARIANT v{};
      std::string id;
      if (SUCCEEDED(p->GetValue(PKEY_AppUserModel_ID, &v)) && v.vt == VT_LPWSTR) id = narrow(v.pwszVal);
      PropVariantClear(&v);
      return Json{{"target", narrow(target)}, {"args", narrow(args)}, {"cwd", narrow(cwd)}, {"description", narrow(about)}, {"icon", narrow(icon)}, {"iconIndex", n}, {"appUserModelId", id}};
    }
    if (!m["op"].is("create") && (!there || (m["op"].is("update") && FAILED(f->Load(path.c_str(), STGM_READWRITE))))) return false;
    const Json &o = m["o"];
    if (o["target"]) l->SetPath(wide(o["target"].s()).c_str());
    if (o["args"].kind() == Json::String) l->SetArguments(wide(o["args"].s()).c_str());
    if (o["cwd"]) l->SetWorkingDirectory(wide(o["cwd"].s()).c_str());
    if (o["description"]) l->SetDescription(wide(o["description"].s()).c_str());
    if (o["icon"]) l->SetIconLocation(wide(o["icon"].s()).c_str(), o["iconIndex"].i());
    if (o["appUserModelId"]) {
      PROPVARIANT v{};
      std::wstring id = wide(o["appUserModelId"].s());
      v.vt = VT_LPWSTR, v.pwszVal = id.data(); // ours: not cleared
      p->SetValue(PKEY_AppUserModel_ID, v), p->Commit();
    }
    return SUCCEEDED(f->Save(path.c_str(), TRUE));
  }

  // ---- one TwinDesk ----

  bool only(const Json &m) {
    if (lock) return true;
    const std::string &dir = m["name"].s();
    // The Electron version on the same settings: its window has their folder for a name.
    if (FindWindowExW(HWND_MESSAGE, nullptr, L"Chrome_MessageWindow", wide(dir).c_str())) return fprintf(stderr, "TwinDesk (the Electron version) runs already\n"), false;
    uint64_t h = 14695981039346656037ull;
    for (const char c : dir) h = (h ^ uint64_t(uint8_t(tolower(uint8_t(c))))) * 1099511628211ull;
    const std::wstring name = L"TwinDesk-" + std::to_wstring(h);
    const HANDLE l = CreateMutexW(nullptr, FALSE, (L"Local\\" + name).c_str());
    if (l && GetLastError() != ERROR_ALREADY_EXISTS) return SetWindowTextW(shell.hidden, name.c_str()), lock = l, true;
    if (l) CloseHandle(l);
    HWND other = nullptr;
    for (int k = 0; k < 50 && !(other = FindWindowW(L"TwinDeskShell", name.c_str())); k++) Sleep(20); // it's only starting
    if (!other) return false;
    DWORD pid = 0;
    GetWindowThreadProcessId(other, &pid);
    AllowSetForegroundWindow(pid); // it'll show its window
    const std::string t = m.text();
    COPYDATASTRUCT c{kSecond, DWORD(t.size()), const_cast<char *>(t.data())};
    DWORD_PTR r;
    SendMessageTimeoutW(other, WM_COPYDATA, 0, reinterpret_cast<LPARAM>(&c), SMTO_ABORTIFHUNG, 5000, &r);
    return false;
  }
  void unlock() {
    if (lock) CloseHandle(lock), lock = nullptr, SetWindowTextW(shell.hidden, L"");
  }

  // ---- keys that work everywhere ----

  static bool accelerator(const std::string &s, UINT &mods, UINT &key) {
    static const std::map<std::string, UINT> names{{"space", VK_SPACE}, {"tab", VK_TAB}, {"capslock", VK_CAPITAL}, {"numlock", VK_NUMLOCK}, {"scrolllock", VK_SCROLL}, {"backspace", VK_BACK}, {"delete", VK_DELETE}, {"insert", VK_INSERT},
      {"return", VK_RETURN}, {"enter", VK_RETURN}, {"up", VK_UP}, {"down", VK_DOWN}, {"left", VK_LEFT}, {"right", VK_RIGHT}, {"home", VK_HOME}, {"end", VK_END}, {"pageup", VK_PRIOR}, {"pagedown", VK_NEXT}, {"escape", VK_ESCAPE}, {"esc", VK_ESCAPE},
      {"volumeup", VK_VOLUME_UP}, {"volumedown", VK_VOLUME_DOWN}, {"volumemute", VK_VOLUME_MUTE}, {"medianexttrack", VK_MEDIA_NEXT_TRACK}, {"mediaprevioustrack", VK_MEDIA_PREV_TRACK}, {"mediastop", VK_MEDIA_STOP}, {"mediaplaypause", VK_MEDIA_PLAY_PAUSE},
      {"printscreen", VK_SNAPSHOT}, {"plus", VK_OEM_PLUS}, {"numdec", VK_DECIMAL}, {"numadd", VK_ADD}, {"numsub", VK_SUBTRACT}, {"nummult", VK_MULTIPLY}, {"numdiv", VK_DIVIDE}};
    mods = key = 0;
    for (size_t at = 0; at <= s.size();) {
      const size_t end = std::min(s.find('+', at), s.size());
      std::string k = s.substr(at, end - at);
      at = end + 1;
      for (char &c : k) c = char(tolower(uint8_t(c)));
      if (k == "ctrl" || k == "control" || k == "commandorcontrol" || k == "cmdorctrl") { mods |= MOD_CONTROL; continue; }
      if (k == "alt" || k == "option") { mods |= MOD_ALT; continue; }
      if (k == "altgr") { mods |= MOD_ALT | MOD_CONTROL; continue; }
      if (k == "shift") { mods |= MOD_SHIFT; continue; }
      if (k == "super" || k == "meta" || k == "command" || k == "cmd") { mods |= MOD_WIN; continue; }
      if (key || k.empty()) return false;
      const auto n = names.find(k);
      if (n != names.end()) key = n->second;
      else if (k.size() == 1 && isalnum(uint8_t(k[0]))) key = UINT(toupper(uint8_t(k[0])));
      else if (k.size() == 1) {
        const SHORT v = VkKeyScanW(wchar_t(k[0]));
        if (v == -1) return false;
        key = UINT(v & 255);
        if (v & 0x100) mods |= MOD_SHIFT;
      } else if (k[0] == 'f' && k.size() <= 3 && atoi(&k[1]) >= 1 && atoi(&k[1]) <= 24) key = UINT(VK_F1 + atoi(&k[1]) - 1);
      else if (k.size() == 4 && k.rfind("num", 0) == 0 && isdigit(uint8_t(k[3]))) key = UINT(VK_NUMPAD0 + (k[3] - '0'));
      else return false;
    }
    return key != 0;
  }

  void keepAwake() const {
    bool display = false;
    for (const auto &x : awake) display |= x.second;
    SetThreadExecutionState(ES_CONTINUOUS | (awake.empty() ? 0 : ES_SYSTEM_REQUIRED) | (display ? ES_DISPLAY_REQUIRED : 0));
  }

  static Json procs() {
    struct One { DWORD parent; std::string name; };
    std::map<DWORD, One> all;
    const HANDLE s = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    PROCESSENTRY32W e{};
    e.dwSize = sizeof e;
    for (BOOL ok = Process32FirstW(s, &e); ok; ok = Process32NextW(s, &e)) all[e.th32ProcessID] = {e.th32ParentProcessID, narrow(e.szExeFile)};
    CloseHandle(s);
    Json l = Json::List{};
    const DWORD us = GetCurrentProcessId();
    std::vector<DWORD> next{us};
    while (!next.empty()) {
      const DWORD pid = next.back();
      next.pop_back();
      const std::string &name = all[pid].name;
      const bool web = name == "msedgewebview2.exe";
      if (const HANDLE h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid)) {
        PROCESS_MEMORY_COUNTERS m{};
        FILETIME made, ended, kernel, user;
        GetProcessMemoryInfo(h, &m, sizeof m);
        GetProcessTimes(h, &made, &ended, &kernel, &user);
        const auto sec = [](const FILETIME &t) { return double(uint64_t(t.dwHighDateTime) << 32 | t.dwLowDateTime) / 1e7; };
        l.push(Json{{"pid", pid}, {"name", name}, {"type", pid == us ? "GPU" : web ? "Tab" : "Utility"}, {"cpu", sec(kernel) + sec(user)}, {"kb", double(m.WorkingSetSize) / 1024}});
        CloseHandle(h);
      }
      // The engine's children are helpers, not web views.
      if (pid == us || web) for (const auto &x : all) if (x.second.parent == pid && x.first != pid) next.push_back(x.first);
    }
    return l;
  }
};

System::System(Shell &s) : d_(std::make_unique<Data>(s)) {
  WTSRegisterSessionNotification(s.hidden, NOTIFY_FOR_THIS_SESSION);
  ChangeWindowMessageFilterEx(s.hidden, WM_COPYDATA, MSGFLT_ALLOW, nullptr); // from one that isn't elevated
  d_->menusThemed();
}
System::~System() {
  for (const auto &x : d_->trays) d_->icon(x.first, NIM_DELETE);
  d_->unlock();
  WTSUnRegisterSessionNotification(d_->shell.hidden);
}

bool System::said(UINT msg, WPARAM w, LPARAM l, LRESULT &r) {
  Data &d = *d_;
  Shell &shell = d.shell;
  r = 0;
  if (!shell.engine) return false;
  if (msg == d.taskbarBack) { // Explorer started again
    for (const auto &x : d.trays) d.icon(x.first, NIM_ADD);
    return true;
  }
  switch (msg) {
  case kTray: return d.trayed(int(w), UINT(l)), true;
  case WM_HOTKEY:
    for (const auto &k : d.keys) if (k.second == int(w)) return shell.event({{"e", "key"}, {"a", k.first}}), true;
    return true;
  case WM_COPYDATA: {
    const auto *c = reinterpret_cast<const COPYDATASTRUCT *>(l);
    Json m;
    if (c->dwData != kSecond || c->cbData > 1 << 20 || !Json::parse(std::string(static_cast<const char *>(c->lpData), c->cbData), m)) return true;
    shell.event({{"e", "second"}, {"argv", m["argv"]}, {"cwd", m["cwd"]}, {"data", m["data"]}});
    return r = 1, true;
  }
  case WM_DWMCOLORIZATIONCOLORCHANGED: { // the accent alone
    Json m = d.theme();
    m.set("e", "theme");
    return shell.event(m), false;
  }
  case WM_SETTINGCHANGE:
    if (l && !wcscmp(reinterpret_cast<const wchar_t *>(l), L"ImmersiveColorSet")) {
      Json m = d.theme();
      m.set("e", "theme");
      shell.event(m);
      d.menusThemed();
      for (const auto &x : shell.windows) x.second->themed();
    }
    [[fallthrough]];
  case WM_DISPLAYCHANGE: case WM_DPICHANGED:
    SetTimer(shell.hidden, kSoon, 150, nullptr); // a change comes as several
    return false;
  case WM_DEVICECHANGE: // some device came or went: several times for one
    if (w == 7 /* DBT_DEVNODES_CHANGED */) SetTimer(shell.hidden, kDevices, 300, nullptr);
    return false;
  case WM_TIMER:
    if (w == kDevices) return KillTimer(shell.hidden, kDevices), shell.event({{"e", "devices"}}), true;
    if (w != kSoon) return false;
    KillTimer(shell.hidden, kSoon);
    return d.displaysNow(), true;
  case WM_POWERBROADCAST:
    if (w == PBT_APMSUSPEND || w == PBT_APMRESUMEAUTOMATIC) shell.event({{"e", "power"}, {"what", w == PBT_APMSUSPEND ? "suspend" : "resume"}});
    else if (w == PBT_APMPOWERSTATUSCHANGE) {
      SYSTEM_POWER_STATUS s{};
      GetSystemPowerStatus(&s);
      shell.event({{"e", "power"}, {"what", s.ACLineStatus ? "on-ac" : "on-battery"}});
    }
    return r = TRUE, true;
  case WM_WTSSESSION_CHANGE:
    if (w == WTS_SESSION_LOCK || w == WTS_SESSION_UNLOCK) shell.event({{"e", "power"}, {"what", w == WTS_SESSION_LOCK ? "lock-screen" : "unlock-screen"}});
    return true;
  case WM_ENDSESSION: // Windows ends us after this: the engine saves first
    if (w) {
      shell.event({{"e", "power"}, {"what", "shutdown"}});
      shell.event({{"e", "quit"}});
      if (const HANDLE h = OpenProcess(SYNCHRONIZE, FALSE, shell.engine->pid())) {
        for (const ULONGLONG until = GetTickCount64() + 4000; GetTickCount64() < until;) {
          if (MsgWaitForMultipleObjects(1, &h, FALSE, 100, QS_ALLINPUT) == WAIT_OBJECT_0) break;
          MSG m;
          while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&m);
        }
        CloseHandle(h);
      }
    }
    return true;
  default: return false;
  }
}

bool System::on(const std::string &op, const Json &m, Json &out, bool &answered) {
  Data &d = *d_;
  Shell &shell = d.shell;
  if (op == "hello") {
    shell.name = m["name"].s();
    out = d.theme();
    out.set("pid", int(GetCurrentProcessId()));
    out.set("displays", d.displays());
    d.shown = out["displays"].text();
    Json l = Json::List{};
    wchar_t b[1024];
    ULONG n = 0, size = 1024;
    if (GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &n, b, &size)) for (const wchar_t *p = b; *p; p += wcslen(p) + 1) l.push(narrow(p));
    out.set("locale", l.list().empty() ? Json("en-US") : l.at(0)), out.set("languages", l);
    HIGHCONTRASTW h{};
    h.cbSize = sizeof h;
    BOOL moves = TRUE;
    SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof h, &h, 0), SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &moves, 0);
    out.set("contrast", (h.dwFlags & HCF_HIGHCONTRASTON) != 0), out.set("still", !moves), out.set("opaque", !number(HKEY_CURRENT_USER, kLook, L"EnableTransparency", 1));
  } else if (op == "cursor") {
    POINT p{};
    GetCursorPos(&p), p = toPoints(p);
    out = Json{{"x", int(p.x)}, {"y", int(p.y)}};
  } else if (op == "clip") out = d.clip(m);
  else if (op == "shots") {
    if (!m["off"].yes()) answered = true, d.away_(m["i"], [l = screens(true), keep = d.shots] { return Data::shoot(l, *keep); });
    else { const std::lock_guard<std::mutex> g(d.shots->lock); d.shots->all.clear(); }
  } else if (op == "image" && m["shot"]) answered = true, d.away_(m["i"], [m, of = d.shots] { return Data::imageOf(m, *of); });
  else if (op == "image") out = Data::image(m);
  else if (op == "thumb") answered = true, d.away_(m["i"], [p = m["path"].s(), w = m["w"].i(), h = m["h"].i()] { return Data::thumb(p, w, h); });
  else if (op == "icon") answered = true, d.away_(m["i"], [p = m["path"].s()] { return Data::fileIcon(p); });
  else if (op == "idle") {
    LASTINPUTINFO i{sizeof i, 0};
    out = GetLastInputInfo(&i) ? double(GetTickCount() - i.dwTime) / 1000 : 0.0;
  } else if (op == "procs") out = Data::procs();
  else if (op == "seal" || op == "unseal") { // DPAPI: safestorage.js has the rest
    std::string b = un64(m["b"].s());
    DATA_BLOB from{DWORD(b.size()), reinterpret_cast<BYTE *>(b.data())}, to{};
    if (op == "seal" ? CryptProtectData(&from, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &to) : CryptUnprotectData(&from, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &to))
      out = to64(to.pbData, to.cbData), LocalFree(to.pbData);
  } else if (op == "battery") {
    SYSTEM_POWER_STATUS s{};
    out = GetSystemPowerStatus(&s) && s.ACLineStatus == 0;
  } else if (op == "awake") {
    if (m["off"]) d.awake.erase(m["id"].i());
    else d.awake[m["id"].i()] = m["type"].is("prevent-display-sleep");
    d.keepAwake();
  } else if (op == "lock") out = d.only(m);
  else if (op == "unlock") d.unlock();
  else if (op == "data") shell.dataDir = m["dir"].s();
  else if (op == "folder") {
    static const std::map<std::string, KNOWNFOLDERID> ids{{"desktop", FOLDERID_Desktop}, {"documents", FOLDERID_Documents}, {"downloads", FOLDERID_Downloads}, {"music", FOLDERID_Music}, {"pictures", FOLDERID_Pictures}, {"videos", FOLDERID_Videos}};
    const auto x = ids.find(m["name"].s());
    wchar_t *p = nullptr;
    if (x != ids.end() && SUCCEEDED(SHGetKnownFolderPath(x->second, 0, nullptr, &p))) out = narrow(p);
    CoTaskMemFree(p);
  } else if (op == "protect") {
    shell.unseen = m["on"].yes();
    for (const auto &x : shell.windows) x.second->covered();
    for (const auto &x : shell.shelves) x.second->cover(shell.unseen);
  } else if (op == "theme") {
    shell.how = m["v"].s();
    d.menusThemed();
    for (const auto &x : shell.windows) x.second->themed();
  } else if (op == "beep") MessageBeep(MB_OK);
  else if (op == "note") d.toasts.show(m);
  else if (op == "note.close") d.toasts.close(m["id"].i());
  else if (op == "dialog") answered = true, d.away_(m["i"], [m, w = shell.hwnd(m["win"])] { return Data::dialog(m, w); });
  else if (op == "message") answered = true, d.away_(m["i"], [m, w = shell.hwnd(m["win"]), name = shell.name] { return Data::message(m, w, name); });
  else if (op == "open") {
    AllowSetForegroundWindow(ASFW_ANY); // what opens comes to the front
    answered = true, d.away_(m["i"], [m] { return Data::start(m); });
  } else if (op == "reveal") d.away_({}, [p = m["path"].s()] {
    PIDLIST_ABSOLUTE i = nullptr;
    if (SUCCEEDED(SHParseDisplayName(wide(p).c_str(), nullptr, &i, 0, nullptr))) SHOpenFolderAndSelectItems(i, 0, nullptr, 0), CoTaskMemFree(i);
    return Json();
  });
  else if (op == "trash") answered = true, d.away_(m["i"], [p = m["path"].s()] { return Data::trash(p); });
  else if (op == "link") out = Data::link(m);
  else if (op == "menu") {
    answered = true;
    if (d.open) EndMenu();
    const HWND w = shell.hwnd(m["win"]);
    POINT p;
    GetCursorPos(&p);
    if (w && m["x"].kind() == Json::Number) {
      const double f = GetDpiForWindow(w) / 96.0;
      p = {round_(m["x"].num() * f), round_(m["y"].num() * f)};
      ClientToScreen(w, &p);
    }
    const Json id = m["i"]; // it lasts until the menu has closed; m may not
    shell.post([this, w, p, id, items = m["items"]] { const int n = d_->pick(items, IsWindow(w) ? w : nullptr, p); d_->shell.engine->result(id, n); });
  } else if (op == "menu.close") {
    if (d.open) EndMenu();
  } else if (op == "key") {
    UINT mods, key;
    if (!Data::accelerator(m["a"].s(), mods, key)) return out = false, true;
    const int id = ++d.keyIds;
    const bool ok = RegisterHotKey(shell.hidden, id, mods | MOD_NOREPEAT, key);
    if (ok) d.keys[m["a"].s()] = id;
    out = ok;
  } else if (op == "key.off") {
    const auto x = d.keys.find(m["a"].s());
    if (x != d.keys.end()) UnregisterHotKey(shell.hidden, x->second), d.keys.erase(x);
  } else if (op == "access") {
    const std::wstring key = L"Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\" + std::wstring(m["k"].is("camera") ? L"webcam" : L"microphone");
    out = !m["k"].is("screen") && (words(HKEY_CURRENT_USER, key, L"Value") == "Deny" || words(HKEY_CURRENT_USER, key + L"\\NonPackaged", L"Value") == "Deny") ? "denied" : "granted";
  } else if (op == "access.ask") out = true;
  else if (op == "app.id") shell.id = m["id"].s(), SetCurrentProcessExplicitAppUserModelID(wide(shell.id).c_str());
  else if (op == "app.login" || op == "app.logins") {
    std::wstring line = L"\"" + wide(m["path"].s()) + L"\"";
    for (const Json &a : m["args"].list()) quote(line, wide(a.s()));
    const std::wstring name = wide(m["name"] ? m["name"].s() : shell.id.empty() ? shell.name : shell.id);
    const auto bare = [](std::string s) { return s.erase(size_t(std::remove(s.begin(), s.end(), '"') - s.begin())), s; };
    if (op == "app.logins") {
      const std::string has = words(HKEY_CURRENT_USER, kRun, name);
      out = Json{{"openAtLogin", !has.empty() && bare(has) == bare(narrow(line))}};
    } else if (m["on"]) {
      RegSetKeyValueW(HKEY_CURRENT_USER, kRun, name.c_str(), REG_SZ, line.c_str(), DWORD((line.size() + 1) * sizeof(wchar_t)));
      RegDeleteKeyValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run", name.c_str()); // off in Task Manager before
    } else RegDeleteKeyValueW(HKEY_CURRENT_USER, kRun, name.c_str());
  } else if (op.rfind("tray.", 0) == 0) {
    const int id = m["id"].i();
    if (op == "tray.new") {
      auto t = std::make_unique<Data::Tray>();
      t->icon = icon(picture(un64(m["icon"].s())), GetSystemMetrics(SM_CXSMICON)), t->tip = wide(shell.name);
      d.trays[id] = std::move(t);
      d.icon(id, NIM_ADD); // no taskbar yet: it comes with taskbarBack
      return out = true, true;
    }
    const auto x = d.trays.find(id);
    if (x == d.trays.end()) return true;
    Data::Tray &t = *x->second;
    if (op == "tray.gone") d.icon(id, NIM_DELETE), d.trays.erase(x);
    else if (op == "tray.bounds") out = d.trayAt(id);
    else if (op == "tray.menu") t.menu = m["items"];
    else if (op == "tray.tip") t.tip = wide(m["text"].s()), d.icon(id, NIM_MODIFY);
    else if (op == "tray.icon") {
      const HICON was = t.icon, now = icon(picture(un64(m["icon"].s())), GetSystemMetrics(SM_CXSMICON));
      if (!now) return true;
      t.icon = now, d.icon(id, NIM_MODIFY);
      if (was) DestroyIcon(was);
    }
  } else if (op != "app.policy" && op != "app.badge" && op != "app.hide" && op != "app.show") return false; // a Mac's
  return true;
}

} // namespace td
