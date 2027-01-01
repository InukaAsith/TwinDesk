// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appshelf.h"
#include "js.h"
#include "places.h"
#include <cmath>

namespace td {
namespace {
#ifdef _WIN32
constexpr const char *kOs = "win32";
#elif defined(__APPLE__)
constexpr const char *kOs = "darwin";
#else
constexpr const char *kOs = "linux";
#endif
double away(const Json &b, double x, double y) { // from a box, squared
  const double dx = std::max({b["x"].num() - x, 0.0, x - (b["x"].num() + b["width"].num())}), dy = std::max({b["y"].num() - y, 0.0, y - (b["y"].num() + b["height"].num())});
  return dx * dx + dy * dy;
}
const Json *nearest(const Json &displays, const char *box, double x, double y) {
  const Json *best = nullptr;
  double least = 0;
  for (const Json &d : displays.list()) if (const double a = away(d[box], x, y); !best || a < least) best = &d, least = a;
  return best;
}
} // namespace

AppShelf::AppShelf(AppPart part, Disk &disk, Hooks h)
    : p_(std::move(part)), h_(std::move(h)), shelves_(p_.loop, disk, [this] {
        FileShelves::Hooks o;
        o.recent = h_.recent, o.send = h_.send, o.portal = h_.portal, o.copy = h_.copy, o.copied = h_.copied, o.t = h_.t, o.number = p_.number, o.os = kOs;
        o.devices = [this] {
          Json l = Json::List{};
          const bool portal = h_.canPortal && h_.canPortal();
          if (p_.peers) for (const AppPeer &d : p_.peers()) l.push(Json{{"id", d.deviceId}, {"name", d.name}, {"os", d.os}, {"portal", portal}});
          else if (const auto d = p_.peer()) l.push(Json{{"id", "peer"}, {"name", d->name}, {"os", d->os}, {"portal", portal}});
          return l;
        };
        o.dark = [this] {
          const Json &theme = p_.settings()["ui"]["theme"];
          return theme.is("dark") || (!theme.is("light") && p_.system()["dark"].yes());
        };
        o.tell = [this](const char *op, Json m) { p_.window.send(op, m); };
        o.ask = [this](const char *op, Json m, std::function<void(const Json &)> then) { p_.window.call(op, m, std::move(then)); };
        o.pointer = [this](std::function<void(double, double)> fn) {
          p_.window.call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [fn = std::move(fn)](const Json &m) { fn(m["x"].num(), m["y"].num()); });
        };
        o.area = [this](double x, double y) { return area(x, y); };
        o.icon = js::base64(places::read((p_.app / "assets" / "sidebar-icon@2x.png").u8string()));
        return o;
      }()),
      watch_([this] { return p_.settings()["files"]["shelf"].yes(); }, h_.watch) {}

Json AppShelf::area(double x, double y) const {
  const Json *d = nearest(p_.system()["displays"], "bounds", x, y);
  return d ? (*d)["workArea"] : Json{{"x", 0}, {"y", 0}, {"width", 1280}, {"height", 720}};
}

void AppShelf::shaken(const Json &m) {
  if (!watch_.on()) return;
  double x = m["x"].num(), y = m["y"].num();
#ifdef _WIN32 // it says pixels
  if (const Json *d = nearest(p_.system()["displays"], "native", x, y)) {
    const double k = (*d)["scaleFactor"].num(1);
    x = (*d)["bounds"]["x"].num() + (x - (*d)["native"]["x"].num()) / k, y = (*d)["bounds"]["y"].num() + (y - (*d)["native"]["y"].num()) / k;
  }
#endif
  show("shelf", FileShelves::At{std::floor(x + 0.5), std::floor(y + 0.5)});
}

} // namespace td
