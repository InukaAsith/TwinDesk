// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdloop on Windows (measure.h), with a moving page of text.
#include "win.h"
#include "../measure.h"
#include <chrono>
#include <thread>
#include <mmsystem.h>

// "pen" after "window": a pen of Windows' own making over it, and what it says of that: 0 when it's all there.
// What Windows says of it, as the window's thread gets it.
LRESULT CALLBACK penSeen(int code, WPARAM gone, LPARAM l) {
  const MSG &m = *reinterpret_cast<const MSG *>(l);
  if (code == HC_ACTION && gone == PM_REMOVE && ((m.message >= 0x0245 && m.message <= 0x0257) || m.message == WM_LBUTTONDOWN || m.message == WM_LBUTTONUP || m.message == WM_RBUTTONDOWN)) {
    POINTER_PEN_INFO i{};
    const bool pen = m.message >= 0x0245 && GetPointerPenInfo(GET_POINTERID_WPARAM(m.wParam), &i);
    printf("pen: says %04x%s flags %x pen %x mask %x p %u change %d at %ld\n", m.message, pen ? "" : " (none)", unsigned(i.pointerInfo.pointerFlags), unsigned(i.penFlags), unsigned(i.penMask), i.pressure, int(i.pointerInfo.ButtonChangeType), i.pointerInfo.ptPixelLocation.x);
  }
  return CallNextHookEx(nullptr, code, gone, l);
}
struct PenTry {
  std::mutex m;
  std::vector<td::Hand> heard;
  std::thread at;
  void start(td::View &v) {
    v.onHand([this](const td::Hand &h) {
      std::lock_guard<std::mutex> l(m);
      if (h.what == td::Hand::Move || h.what == td::Hand::Down || h.what == td::Hand::Up) heard.push_back(h);
    });
    v.input(true);
    at = std::thread([] {
      Sleep(3000);
      const HWND w = FindWindowW(nullptr, L"TdStream");
      const auto pen = CreateSyntheticPointerDevice(PT_PEN, 1, POINTER_FEEDBACK_NONE);
      if (!w || !pen) return void(printf("pen: no %s (%lu)\n", w ? "pen" : "window", GetLastError()));
      const HHOOK hook = SetWindowsHookExW(WH_GETMESSAGE, penSeen, nullptr, GetWindowThreadProcessId(w, nullptr));
      SetWindowPos(w, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
      RECT r{};
      GetWindowRect(w, &r);
      Sleep(1000); // a pen that's just been made: Windows may still give its first touch as a mouse's
      int x = (r.left + r.right) / 2, failed = 0;
      const int y = (r.top + r.bottom) / 2;
      const auto put = [&](POINTER_FLAGS f, UINT32 p, PEN_FLAGS flags = 0, POINTER_FLAGS near_ = POINTER_FLAG_INRANGE) {
        POINTER_TYPE_INFO i{};
        i.type = PT_PEN;
        POINTER_PEN_INFO &n = i.penInfo;
        n.pointerInfo.pointerType = PT_PEN, n.pointerInfo.pointerFlags = f | near_, n.pointerInfo.ptPixelLocation = {x++, y};
        n.penMask = PEN_MASK_PRESSURE | PEN_MASK_TILT_X | PEN_MASK_TILT_Y, n.pressure = p, n.tiltX = 20, n.tiltY = -10, n.penFlags = flags;
        if (!InjectSyntheticPointerInput(pen, &i, 1)) failed++;
        Sleep(20);
      };
      for (const PEN_FLAGS f : {PEN_FLAGS(0), PEN_FLAGS(PEN_FLAG_INVERTED | PEN_FLAG_ERASER), PEN_FLAGS(PEN_FLAG_BARREL)}) {
        put(POINTER_FLAG_UPDATE, 0, f & ~PEN_FLAG_ERASER), put(POINTER_FLAG_DOWN | POINTER_FLAG_INCONTACT, 512, f);
        for (int k = 0; k < 5; k++) put(POINTER_FLAG_UPDATE | POINTER_FLAG_INCONTACT, 512, f);
        put(POINTER_FLAG_UP, 0, f & ~PEN_FLAG_ERASER);
        put(POINTER_FLAG_UPDATE, 0, 0, 0); // away: a pen is turned over in the air
        Sleep(200);
      }
      if (failed) printf("pen: %d not taken (%lu)\n", failed, GetLastError());
      DestroySyntheticPointerDevice(pen);
      UnhookWindowsHookEx(hook);
    });
  }
  int said() {
    if (!at.joinable()) return 0;
    at.join();
    std::lock_guard<std::mutex> l(m);
    int tip = 0, eraser = 0, side = 0, moves = 0, ups = 0, mouse = 0;
    for (const auto &h : heard) {
      if (h.what != td::Hand::Move || h.ink.c) printf("pen: %s %.3f %.3f b%d%s p %.3f tilt %d %d%s%s%s\n", h.what == td::Hand::Move ? "move" : h.what == td::Hand::Down ? "down" : "up", h.x, h.y, h.button, h.pen ? "" : " (a mouse's)", h.ink.p, h.ink.tx, h.ink.ty, h.ink.c ? " touches" : "", h.ink.er ? " eraser" : "", h.ink.bar ? " side" : "");
      if (!h.pen) mouse += h.what != td::Hand::Move;
      else if (h.what == td::Hand::Up) ups++;
      else if (h.what == td::Hand::Move) moves += h.ink.c && h.ink.p == 0.5 && h.ink.tx == 20 && h.ink.ty == -10;
      else h.button == 1 ? side++ : h.ink.er ? eraser++ : tip++;
    }
    const bool ok = tip == 1 && eraser == 1 && side == 1 && moves >= 8 && ups == 3 && !mouse;
    printf("pen: %s: %d tip, %d eraser, %d side, %d moves, %d up, %d of a mouse\n", ok ? "ok" : "FAIL", tip, eraser, side, moves, ups, mouse);
    return !ok;
  }
};

int main(int argc, char **argv) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  timeBeginPeriod(1);
  const td::Args a(argc, argv);
  const int sw = GetSystemMetrics(SM_CXSCREEN), sh = GetSystemMetrics(SM_CYSCREEN);
  WNDCLASSW c{};
  c.lpfnWndProc = DefWindowProcW;
  c.hInstance = GetModuleHandleW(nullptr);
  c.lpszClassName = L"TwinDeskPage";
  RegisterClassW(&c);
  HWND w = CreateWindowExW(WS_EX_NOACTIVATE, c.lpszClassName, L"", WS_POPUP | WS_VISIBLE, 0, 0, sw, sh, nullptr, nullptr, c.hInstance, nullptr);
  HDC to = GetDC(w), mem = CreateCompatibleDC(to);
  SelectObject(mem, CreateCompatibleBitmap(to, sw, sh));
  SelectObject(mem, CreateFontW(-14, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, FIXED_PITCH, L"Consolas"));
  HBRUSH paper = CreateSolidBrush(RGB(0xf4, 0xf1, 0xea));
  SetBkMode(mem, TRANSPARENT);
  auto turn = std::chrono::steady_clock::now();
  PenTry pen;
  if (argc > 5 && !strcmp(argv[5], "pen")) td::onView = [&](td::View &v) { pen.start(v); };
  const int bad = td::measure(a, {}, [&](int n) {
    const RECT all{0, 0, sw, sh};
    FillRect(mem, &all, paper);
    for (int y = 0; y * 17 < sh; y++) {
      char s[200];
      const int k = y + n, len = snprintf(s, sizeof s, "%06d  const auto row%d = stream.next(%d) * %d; // TdStream, line %d of the moving page, %d", k, k % 97, k * 31 % 1009, k * 7 % 613, k, k * 17 % 4099);
      SetTextColor(mem, COLORREF(unsigned(k) * 2654435761u >> 9 & 0x7f7f7f));
      TextOutA(mem, 12 + k % 5 * 18, y * 17, s, len);
    }
    BitBlt(to, 0, 0, sw, sh, mem, 0, 0, SRCCOPY);
    GdiFlush();
    MSG m;
    while (PeekMessageW(&m, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&m);
    std::this_thread::sleep_until(turn += std::chrono::microseconds(1000000 / a.fps));
  });
  return pen.said() ? 2 : bad;
}
