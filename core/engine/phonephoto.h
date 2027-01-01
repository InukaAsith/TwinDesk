// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Camera › Take a photo with the phone, and Scan document (shared/phonephoto.js): the phone's own camera opens (cam.capture). A photo comes
// back as a received picture and is copied; a scan as a received PDF, which stays with the received files. No timer: it's looked at when
// files arrive.
#pragma once
#include "json.h"
#include "loop.h"
#include <memory>

namespace td {

class PhonePhoto {
public:
  struct Hooks {
    std::function<void(const Json &)> send;                             // to the phone
    std::function<bool()> phone;                                        // one is there that can: can()
    std::function<void(const std::string &text, const Json &vars)> popup;
    std::function<void(const std::string &file, std::function<void(const std::string &error)>)> copy; // the picture, onto the clipboard
  };
  PhonePhoto(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}

  bool take() { return begin(false); }
  bool scan() { return begin(true); }
  bool arrived(const std::vector<std::string> &files); // of a batch: true when the photo or the scan was in it, which needs no other note
  void ended() { until_ = 0; }                         // cam.capture {on: false} from the phone, or it's gone
  Json view() const { return Json{{"waiting", waiting()}, {"mode", !waiting() ? "" : scan_ ? "scan" : "photo"}}; }
  static bool can(const std::string &os, const Json &info); // any Android phone, and an iPhone whose app says so

private:
  bool begin(bool scan);
  bool waiting() const { return until_ && clock_.now() < until_; }
  Clock &clock_;
  const Hooks h_;
  int64_t until_ = 0;
  bool scan_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
