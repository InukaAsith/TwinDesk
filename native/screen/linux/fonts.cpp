// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../overlay.h"
#include <cstring>
#include <pango/pangocairo.h>

namespace td {
namespace {
struct Pango final : Fonts {
  Ink text(const std::string &t, double px, double line, bool mono, int most, bool one) override {
    Ink out;
    cairo_surface_t *s = cairo_image_surface_create(CAIRO_FORMAT_A8, 1, 1);
    cairo_t *c = cairo_create(s);
    PangoLayout *l = pango_cairo_create_layout(c);
    PangoFontDescription *f = pango_font_description_from_string(mono ? "Consolas, monospace" : "system-ui, Ubuntu, Cantarell, sans-serif");
    pango_font_description_set_absolute_size(f, px * PANGO_SCALE);
    pango_layout_set_font_description(l, f);
    pango_layout_set_text(l, t.c_str(), int(t.size()));
    int w = 0, h = 0;
    pango_layout_get_pixel_size(l, &w, &h);
    if (!mono) pango_layout_set_alignment(l, PANGO_ALIGN_CENTER);
    if (most > 0 && w > most) {
      pango_layout_set_width(l, most * PANGO_SCALE);
      if (one) pango_layout_set_ellipsize(l, PANGO_ELLIPSIZE_END), pango_layout_set_single_paragraph_mode(l, TRUE);
      else pango_layout_set_wrap(l, PANGO_WRAP_WORD_CHAR);
    } else if (!one) pango_layout_set_width(l, w * PANGO_SCALE); // its lines in the middle of it
    const int lines = pango_layout_get_line_count(l);
    pango_layout_get_pixel_size(l, &w, &h);
    // A line is as high as the page has it, its text in the middle.
    const int each = std::max(1, int(px * line + 0.5)), own = h / std::max(1, lines);
    pango_layout_set_spacing(l, (each - own) * PANGO_SCALE);
    PangoRectangle ink, r;
    pango_layout_get_pixel_extents(l, &ink, &r);
    out.w = std::max(1, r.width), out.h = each * lines;
    cairo_destroy(c), cairo_surface_destroy(s);
    s = cairo_image_surface_create(CAIRO_FORMAT_A8, out.w, out.h), c = cairo_create(s);
    cairo_move_to(c, -r.x, (each - own) / 2.0);
    pango_cairo_show_layout(c, l);
    cairo_surface_flush(s);
    out.a.resize(size_t(out.w) * out.h);
    for (int y = 0; y < out.h; y++) memcpy(&out.a[size_t(y) * out.w], cairo_image_surface_get_data(s) + ptrdiff_t(y) * cairo_image_surface_get_stride(s), size_t(out.w));
    pango_font_description_free(f), g_object_unref(l), cairo_destroy(c), cairo_surface_destroy(s);
    return out;
  }
};
} // namespace
std::unique_ptr<Fonts> Fonts::make() { return std::make_unique<Pango>(); }
} // namespace td
