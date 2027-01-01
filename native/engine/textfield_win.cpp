// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "textfield.h"
#include <windows.h>
#include <objbase.h> // `interface`: not in windows.h as it is built here
#include <oleauto.h>
#include <uiautomation.h>
#include <wrl/client.h>

namespace td {
namespace {

using Microsoft::WRL::ComPtr;

class WinField final : public TextField {
public:
  explicit WinField(Loop &l) : TextField(l) {}

private:
  // A console has a caret and no field that UI Automation calls editable; old programs have only the caret.
  static bool caret() {
    GUITHREADINFO g{};
    g.cbSize = sizeof g;
    return GetGUIThreadInfo(0, &g) && g.hwndCaret;
  }
  static bool console() {
    wchar_t name[64] = L"";
    GetClassNameW(GetForegroundWindow(), name, 64);
    return !wcscmp(name, L"ConsoleWindowClass") || !wcscmp(name, L"CASCADIA_HOSTING_WINDOW_CLASS");
  }
  Seen look() override {
    if (caret() || console()) return Yes;
    if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED))) return Unknown;
    const Seen s = focused();
    CoUninitialize();
    return s;
  }
  static Seen focused() {
    ComPtr<IUIAutomation> ui;
    ComPtr<IUIAutomationElement> e;
    if (FAILED(CoCreateInstance(CLSID_CUIAutomation, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&ui)))) return Unknown;
    if (FAILED(ui->GetFocusedElement(&e)) || !e) return Unknown;
    CONTROLTYPEID kind = 0;
    BOOL on = FALSE;
    e->get_CurrentControlType(&kind), e->get_CurrentIsEnabled(&on);
    if (!on) return No;
    // One that can be written in says so; a page that's only read is a Document too.
    ComPtr<IUIAutomationValuePattern> value;
    BOOL fixed = TRUE;
    if (SUCCEEDED(e->GetCurrentPatternAs(UIA_ValuePatternId, IID_PPV_ARGS(&value))) && value) {
      if (FAILED(value->get_CurrentIsReadOnly(&fixed))) fixed = TRUE;
      return !fixed && (kind == UIA_EditControlTypeId || kind == UIA_DocumentControlTypeId || kind == UIA_ComboBoxControlTypeId) ? Yes : No;
    }
    return kind == UIA_EditControlTypeId ? Yes : No;
  }
};

} // namespace

std::shared_ptr<TextField> TextField::make(Loop &loop) { return TextFieldMade::of(std::make_shared<WinField>(loop)); }

} // namespace td
