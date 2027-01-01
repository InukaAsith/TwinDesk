// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "textfield.h"
#import <ApplicationServices/ApplicationServices.h>

namespace td {
namespace {

class MacField final : public TextField {
public:
  explicit MacField(Loop &l) : TextField(l) {}

private:
  Seen look() override {
    if (!AXIsProcessTrusted()) return Unknown;
    const AXUIElementRef all = AXUIElementCreateSystemWide();
    AXUIElementSetMessagingTimeout(all, 1); // seconds
    CFTypeRef at = nullptr, role = nullptr;
    Seen seen = Unknown;
    if (AXUIElementCopyAttributeValue(all, kAXFocusedUIElementAttribute, &at) == kAXErrorSuccess && at && CFGetTypeID(at) == AXUIElementGetTypeID()) {
      const AXUIElementRef e = static_cast<AXUIElementRef>(at);
      seen = No;
      if (AXUIElementCopyAttributeValue(e, kAXRoleAttribute, &role) == kAXErrorSuccess && role && CFGetTypeID(role) == CFStringGetTypeID()) {
        const CFStringRef r = static_cast<CFStringRef>(role);
        Boolean write = false;
        if (CFEqual(r, kAXTextFieldRole) || CFEqual(r, kAXTextAreaRole) || CFEqual(r, kAXComboBoxRole)) seen = Yes;
        else if (AXUIElementIsAttributeSettable(e, kAXSelectedTextRangeAttribute, &write) == kAXErrorSuccess && write) seen = Yes; // a web page's editor
      }
    }
    if (role) CFRelease(role);
    if (at) CFRelease(at);
    CFRelease(all);
    return seen;
  }
};

} // namespace

std::shared_ptr<TextField> TextField::make(Loop &loop) { return TextFieldMade::of(std::make_shared<MacField>(loop)); }

} // namespace td
