// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonephoto.h"
#include "places.h"
#include <algorithm>

namespace td {
namespace {
bool ends(const std::string &file, std::initializer_list<const char *> with) {
  const size_t dot = file.rfind('.');
  if (dot == file.npos) return false;
  std::string e = file.substr(dot + 1);
  for (char &c : e) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return std::any_of(with.begin(), with.end(), [&](const char *w) { return e == w; });
}
} // namespace

// A new one replaces one that still waits, and tells the phone to close the camera it had open.
bool PhonePhoto::begin(bool scan) {
  if (!h_.phone()) return h_.popup("Connect your phone", Json()), false;
  const bool again = waiting();
  scan_ = scan, until_ = clock_.now() + 5 * 60000;
  if (again) h_.send(Json{{"t", "cam.capture"}, {"on", false}});
  if (scan) h_.send(Json{{"t", "cam.capture"}, {"on", true}, {"mode", "scan"}}), h_.popup("Scan the document on your phone", Json()); // older phones take a photo
  else h_.send(Json{{"t", "cam.capture"}, {"on", true}, {"once", true}}), h_.popup("Take the photo on your phone", Json());
  return true;
}
bool PhonePhoto::arrived(const std::vector<std::string> &files) {
  if (!waiting()) return until_ = 0, false;
  const auto f = std::find_if(files.begin(), files.end(), [&](const std::string &p) { return scan_ ? ends(p, {"pdf"}) : ends(p, {"jpg", "jpeg", "png", "webp", "heic", "heif"}); });
  if (f == files.end()) return false;
  until_ = 0;
  if (h_.phone()) h_.send(Json{{"t", "cam.capture"}, {"on", false}}); // its camera closes
  const Json name{{"name", places::base(*f)}};
  if (scan_) return h_.popup("Document scan saved: {name}", name), true;
  h_.copy(*f, [this, name, alive = std::weak_ptr<bool>(alive_)](const std::string &error) {
    if (alive.expired()) return;
    error.empty() ? h_.popup("Photo copied, ready to paste", name) : h_.popup("Photo saved, not copied: {error}", Json{{"error", error}});
  });
  return true;
}
bool PhonePhoto::can(const std::string &os, const Json &info) {
  const auto &l = info["caps"].list();
  return os == "android" || (os == "ios" && std::any_of(l.begin(), l.end(), [](const Json &c) { return c.is("capture"); }));
}

} // namespace td
