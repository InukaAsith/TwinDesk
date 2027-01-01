// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "textfield.h"
#include <cstdlib>
#include <string>
#include <xcb/xcb.h>
#include <xcb/xfixes.h>

namespace td {
namespace {

class X11Field final : public TextField {
public:
  explicit X11Field(Loop &l) : TextField(l) {}

private:
  Seen look() override {
    const char *wayland = getenv("WAYLAND_DISPLAY"), *type = getenv("XDG_SESSION_TYPE");
    if ((wayland && *wayland) || (type && std::string(type) == "wayland")) return Unknown;
    xcb_connection_t *c = xcb_connect(nullptr, nullptr);
    Seen seen = Unknown;
    if (!xcb_connection_has_error(c)) {
      free(xcb_xfixes_query_version_reply(c, xcb_xfixes_query_version(c, 4, 0), nullptr)); // without it the next one is refused
      if (auto *r = xcb_xfixes_get_cursor_image_and_name_reply(c, xcb_xfixes_get_cursor_image_and_name(c), nullptr)) {
        const std::string name(xcb_xfixes_get_cursor_image_and_name_name(r), size_t(xcb_xfixes_get_cursor_image_and_name_name_length(r)));
        if (!name.empty()) seen = name == "xterm" || name == "text" || name == "ibeam" || name == "vertical-text" ? Yes : No;
        free(r);
      }
    }
    xcb_disconnect(c);
    return seen;
  }
};

} // namespace

std::shared_ptr<TextField> TextField::make(Loop &loop) { return TextFieldMade::of(std::make_shared<X11Field>(loop)); }

} // namespace td
