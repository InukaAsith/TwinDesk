// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// twindesk-cursor.exe <the helper's process id>: waits beside the helper for as long as it runs, and gives the person their
// pointer back if it ended with the pointer hidden (HideCursor.cs). The helper's own --cursor-guard does the same and is
// what runs where this isn't there; as a .NET program it took 2.7 MB to wait, this one half of one.
#include <windows.h>

static const UINT kIds[] = {32512, 32513, 32514, 32515, 32516, 32642, 32643, 32644, 32645, 32646, 32648, 32649, 32650, 32651, 32671, 32672};
static BYTE bits[1024 * 2048 / 8];

// CursorImages.Read. False: it couldn't be looked at.
static bool look(HCURSOR c, bool &blank) {
  blank = false;
  ICONINFO i;
  if (!c || !GetIconInfo(c, &i)) return false;
  BITMAP b;
  const bool colour = i.hbmColor != nullptr;
  bool ok = GetObjectW(colour ? i.hbmColor : i.hbmMask, sizeof b, &b) != 0;
  const int height = ok ? colour ? b.bmHeight : b.bmHeight / 2 : 0;
  ok = ok && b.bmWidth > 0 && b.bmWidth <= 1024 && height > 0 && height <= 1024;
  // The helper's hidden cursors are of one colour, all see-through, with their point at 0, 0.
  if (ok && !colour && !i.xHotspot && !i.yHotspot && b.bmWidthBytes > 0 && b.bmWidthBytes <= 1024) {
    const LONG n = b.bmWidthBytes * b.bmHeight;
    if (n <= LONG(sizeof bits) && GetBitmapBits(i.hbmMask, n, bits) == n) {
      blank = true;
      for (int y = 0; y < height && blank; y++)
        for (int x = 0; x < b.bmWidth && blank; x++) {
          const int bit = 128 >> (x % 8), at = y * b.bmWidthBytes + x / 8;
          if (!(bits[at] & bit) || bits[at + height * b.bmWidthBytes] & bit) blank = false;
        }
    }
  }
  if (i.hbmMask) DeleteObject(i.hbmMask);
  if (i.hbmColor) DeleteObject(i.hbmColor);
  return ok;
}

// HideCursor.Recover as the signed-in user. False: to be tried again.
static bool recover() {
  bool done = true;
  for (const UINT id : kIds) {
    const HCURSOR c = LoadCursorW(nullptr, MAKEINTRESOURCEW(id));
    if (!c) continue;
    bool blank;
    if (!look(c, blank)) done = false;
    else if (blank) return SystemParametersInfoW(SPI_SETCURSORS, 0, nullptr, SPIF_SENDCHANGE);
  }
  return done;
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR line, int) {
  // Per-monitor v2, as the helper; Windows before 10's 1703 hasn't got it.
  if (const auto set = reinterpret_cast<BOOL(WINAPI *)(HANDLE)>(GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetProcessDpiAwarenessContext")); !set || !set(HANDLE(-4))) SetProcessDPIAware();
  DWORD pid = 0;
  for (; *line >= L'0' && *line <= L'9'; line++) pid = pid * 10 + (*line - L'0');
  if (!pid) return 1;
  wchar_t name[80], ready[80];
  wsprintfW(name, L"Local\\TwinDesk.CursorRecovery.%u", pid);
  wsprintfW(ready, L"%s.Ready", name);
  const HANDLE hidden = OpenEventW(SYNCHRONIZE, FALSE, name), here = OpenEventW(EVENT_MODIFY_STATE, FALSE, ready);
  if (!hidden || !here) return 1;
  const HANDLE helper = OpenProcess(SYNCHRONIZE, FALSE, pid);
  SetEvent(here);
  if (helper) WaitForSingleObject(helper, INFINITE);
  if (WaitForSingleObject(hidden, 0) != WAIT_OBJECT_0) return 0;
  for (int k = 0; !recover() && k < 120; k++) Sleep(500);
  return 0;
}
